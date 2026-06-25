/**
 * AI Workflow Runtime — Electron Main Process
 * Bridges the orchestration-runtime with the renderer via IPC.
 */
const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

// ---- OS metrics tracking ----
let prevCpuTimes = null;       // { idle, total } from previous sample
let lastSystemMemory = 0;      // Last known system memory used (bytes)
let lastProcessMemory = 0;     // Last known Electron RSS (bytes)
let lastKnownTokens = 0;       // Persist token count across runs

// Lazy-loaded runtime modules
let WorkflowEngine, AgentRegistry, DryRunProvider, WorkflowParser, ExecutionStore;
let AnthropicProvider, OpenAIProvider, ClaudeCodeProvider;

let RuntimeModules = null; // Cached require('orchestration-runtime') result

function loadRuntime() {
    if (RuntimeModules) return RuntimeModules;
    const rt = require('orchestration-runtime');
    WorkflowEngine = rt.WorkflowEngine;
    AgentRegistry = rt.AgentRegistry;
    DryRunProvider = rt.DryRunProvider;
    WorkflowParser = rt.WorkflowParser;
    ExecutionStore = rt.ExecutionStore;
    AnthropicProvider = rt.AnthropicProvider;
    OpenAIProvider = rt.OpenAIProvider;
    // ClaudeCodeProvider is loaded on-demand (Step 4)
    try { ClaudeCodeProvider = rt.ClaudeCodeProvider; } catch (_) { /* not yet implemented */ }
    RuntimeModules = rt;
    return rt;
}

let mainWindow = null;
let activeEngine = null;    // Currently running WorkflowEngine
let activeRunId = null;     // Currently active run ID

/**
 * Safely send a message to the renderer process.
 * No-ops if the window is not yet created or has been destroyed.
 */
function sendToRenderer(channel, data) {
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(channel, data);
    }
}

// Provider configuration (defaults to dry-run, overridden via IPC or env)
let providerConfig = {
    type: 'dry-run',        // 'dry-run' | 'anthropic' | 'openai' | 'claude-code'
    apiKey: null,
    baseURL: null,
    model: null,
    workDir: null           // for claude-code provider
};

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1600,
        height: 1000,
        minWidth: 1200,
        minHeight: 780,
        frame: true,
        titleBarStyle: 'default',
        title: 'AI Workflow Runtime',
        backgroundColor: '#F8FAFF',
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: false,
            enableRemoteModule: false,
            preload: path.join(__dirname, 'preload.js')
        }
    });

    mainWindow.loadFile('index.html');
    Menu.setApplicationMenu(null);

    mainWindow.on('closed', () => {
        mainWindow = null;
        if (activeEngine && activeEngine._abortController) {
            activeEngine._abortController.abort();
        }
    });
}

// ---- OS metrics helper (Phase 6: real system resources) ----
function sampleOSMetrics() {
    const cpus = os.cpus();
    let totalIdle = 0, totalTick = 0;
    for (const cpu of cpus) {
        for (const type in cpu.times) {
            totalTick += cpu.times[type];
        }
        totalIdle += cpu.times.idle;
    }

    let cpuPercent = 0;
    if (prevCpuTimes) {
        const idleDelta = totalIdle - prevCpuTimes.idle;
        const tickDelta = totalTick - prevCpuTimes.total;
        cpuPercent = tickDelta > 0 ? Math.round((1 - idleDelta / tickDelta) * 100) : 0;
    }
    prevCpuTimes = { idle: totalIdle, total: totalTick };

    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    lastSystemMemory = usedMem;

    const procMem = process.memoryUsage().rss;
    lastProcessMemory = procMem;

    return {
        cpuPercent: cpuPercent,
        memoryUsedGB: parseFloat((usedMem / (1024 * 1024 * 1024)).toFixed(2)),
        memoryTotalGB: parseFloat((totalMem / (1024 * 1024 * 1024)).toFixed(1)),
        processMemoryMB: Math.round(procMem / (1024 * 1024)),
        tokenUsed: lastKnownTokens,
        diskIOMBs: 0
    };
}

// Token accumulation helper — called from emit() closure
function updateLastKnownTokens(tokens) {
    if (tokens > 0) lastKnownTokens = tokens;
}

// ==================== IPC Handlers ====================

// Select workflow file (YAML or JSON)
ipcMain.handle('dialog:selectWorkflow', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Select Workflow File',
        filters: [
            { name: 'Workflow Files', extensions: ['yaml', 'yml', 'json'] },
            { name: 'All Files', extensions: ['*'] }
        ],
        properties: ['openFile']
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const filePath = result.filePaths[0];
    // Parse and return workflow summary
    try {
        loadRuntime();
        const def = WorkflowParser.parse(filePath);
        return {
            path: filePath,
            name: def.name,
            phases: def.phases.map(p => ({
                id: p.id,
                name: p.name || p.id,
                stepCount: p.steps.length,
                gateAgent: p.gateAgent || null
            })),
            totalSteps: def.phases.reduce((s, p) => s + p.steps.length, 0),
            totalPhases: def.phases.length
        };
    } catch (e) {
        return { path: filePath, error: e.message };
    }
});

// Validate workflow
ipcMain.handle('workflow:validate', async (_event, filePath) => {
    try {
        loadRuntime();
        const def = WorkflowParser.parse(filePath);
        return { valid: true, name: def.name, phases: def.phases.length };
    } catch (e) {
        return { valid: false, error: e.message };
    }
});

// Run workflow
ipcMain.handle('workflow:run', async (event, filePath, inputs) => {
    try {
        loadRuntime();

        // Load agents
        const agentsDir = path.join(
            path.dirname(require.resolve('orchestration-runtime')),
            'agents'
        );
        let registry = null;
        if (fs.existsSync(agentsDir)) {
            registry = new AgentRegistry(agentsDir);
            registry.loadAllSync();
        }

        // Create provider based on configuration
        let provider;
        switch (providerConfig.type) {
            case 'anthropic':
                if (!AnthropicProvider || !AnthropicProvider.isAvailable()) {
                    return { error: 'AnthropicProvider is not available. Install @anthropic-ai/sdk.' };
                }
                provider = new AnthropicProvider({
                    apiKey: providerConfig.apiKey || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_API_KEY,
                    baseURL: providerConfig.baseURL || process.env.ANTHROPIC_BASE_URL
                });
                break;
            case 'openai':
                if (!OpenAIProvider || !OpenAIProvider.isAvailable()) {
                    return { error: 'OpenAIProvider is not available. Install openai SDK.' };
                }
                provider = new OpenAIProvider({
                    apiKey: providerConfig.apiKey || process.env.OPENAI_API_KEY,
                    baseURL: providerConfig.baseURL || process.env.OPENAI_BASE_URL
                });
                break;
            case 'claude-code':
                if (!ClaudeCodeProvider) {
                    return { error: 'ClaudeCodeProvider is not yet implemented.' };
                }
                provider = new ClaudeCodeProvider({
                    workDir: providerConfig.workDir || process.cwd(),
                    timeoutMs: 120000
                });
                break;
            case 'dry-run':
            default:
                provider = new DryRunProvider();
                break;
        }
        const workDir = path.join(app.getPath('userData'), 'storage');

        activeEngine = new WorkflowEngine({
            registry,
            provider,
            workDir,
            logger: null
        });

        // Wire engine events to renderer
        activeEngine._eventSink = (type, data) => {
            if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('workflow:event', { type, ...data });
            }
        };

        // --- Parse workflow definition once (B3 fix) ---
        // Resolves duplicate-parsing bug: definition was parsed here AND inside engine.execute().
        // We parse once here, set all counters from the single parse, avoiding race conditions.
        let totalSteps = 1;
        try {
            const def = WorkflowParser.parse(filePath);
            let stepCount = 0;
            for (const phase of def.phases) stepCount += phase.steps.length;
            totalSteps = stepCount;
            activeEngine._definition = def;
        } catch (_) {
            // If parse fails here (shouldn't — it passed validation), engine.execute() will handle it
            totalSteps = 1;
        }

        // --- Metrics tracking (B1 fix: _agentCount now tracked) ---
        let totalTokensUsed = 0;
        let completedCount = 0;
        let failedCount = 0;
        let startedCount = 0;         // Incremented on step:started

        // --- Runtime state tracking (Phase 6: unified state protocol) ---
        const logBuffer = [];          // { timestampMs, type, message } — last 50 entries
        const recentOutputs = [];      // { agentId, agentName, type, title, summary, timestampMs } — last 10
        const agentStatusMap = {};     // agentId -> { status, currentTask, progress, phaseId, startTimeMs }
        const phaseStatusMap = {};     // phaseId -> { status, completedSteps }
        let agentCountTotal = 0;

        // Seed phase status from definition
        if (activeEngine._definition) {
            for (const p of activeEngine._definition.phases) {
                phaseStatusMap[p.id] = { status: 'waiting', completedSteps: 0 };
            }
            // Count total agents from all phases
            for (const p of activeEngine._definition.phases) {
                agentCountTotal += p.steps.length;
            }
        }

        function pushLog(type, message) {
            logBuffer.push({ timestampMs: Date.now(), type, message });
            if (logBuffer.length > 50) logBuffer.shift();
        }

        function pushRuntimeState() {
            if (!mainWindow || mainWindow.isDestroyed()) return;
            const state = {
                projectName: activeEngine._definition ? activeEngine._definition.name : 'Idle',
                isRunning: true,
                runId: activeRunId,
                elapsedMs: Date.now() - activeEngine._startTime,
                phases: buildPhasesState(),
                phaseOrder: activeEngine._definition ? activeEngine._definition.phases.map(p => p.id) : [],
                activeAgents: buildActiveAgents(),
                agentCounts: {
                    total: agentCountTotal || 22,
                    active: Object.values(agentStatusMap).filter(a => a.status === 'running').length,
                    idle: (agentCountTotal || 22) - Object.values(agentStatusMap).filter(a => a.status === 'running').length
                },
                recentOutputs: recentOutputs.slice(-10),
                logStream: logBuffer.slice(-50),
                systemResources: (function () {
                    if (totalTokensUsed > 0) lastKnownTokens = totalTokensUsed;
                    var m = sampleOSMetrics();
                    m.tokenUsed = lastKnownTokens;
                    return m;
                })(),
                runHistory: []
            };
            mainWindow.webContents.send('runtime:state', state);
        }

        function buildPhasesState() {
            const phases = {};
            if (activeEngine._definition) {
                for (const p of activeEngine._definition.phases) {
                    const ps = phaseStatusMap[p.id] || { status: 'waiting', completedSteps: 0 };
                    phases[p.id] = {
                        status: ps.status,
                        name: p.name || p.id,
                        completedSteps: ps.completedSteps,
                        totalSteps: p.steps.length
                    };
                }
            }
            return phases;
        }

        function buildActiveAgents() {
            // Return only agents that are currently running or recently completed/failed
            const active = [];
            for (const [agentId, status] of Object.entries(agentStatusMap)) {
                if (status.status === 'running' || status.status === 'success' || status.status === 'failed') {
                    // Try to find agent metadata from definition
                    let agentMeta = { displayName: agentId, title: '', type: 'builder', level: 1, icon: 'star' };
                    if (registry) {
                        const regAgent = registry.get(agentId);
                        if (regAgent) {
                            agentMeta = {
                                displayName: regAgent.displayName || regAgent.name || agentId,
                                title: regAgent.title || regAgent.type || '',
                                type: regAgent.type || 'builder',
                                level: regAgent.level || 1,
                                icon: regAgent.icon || 'star'
                            };
                        }
                    }
                    active.push({
                        id: agentId,
                        displayName: agentMeta.displayName,
                        title: agentMeta.title,
                        type: agentMeta.type,
                        level: agentMeta.level,
                        icon: agentMeta.icon,
                        status: status.status,
                        currentTask: status.currentTask || '',
                        progress: status.progress || 0,
                        phaseId: status.phaseId || ''
                    });
                }
            }
            return active;
        }

        // Seed all counters on engine before any emits fire
        activeEngine._totalTokens = 0;
        activeEngine._completedCount = 0;
        activeEngine._failedCount = 0;
        activeEngine._agentCount = 0;
        activeEngine._totalSteps = totalSteps;
        activeEngine._startTime = Date.now();

        const emit = (type, data) => {
            // Sync counters to engine before emitting (Q2 fix: single source of truth)
            activeEngine._totalTokens = totalTokensUsed;
            activeEngine._completedCount = completedCount;
            activeEngine._failedCount = failedCount;
            activeEngine._agentCount = Math.max(0, startedCount - (completedCount + failedCount));
            activeEngine._totalSteps = totalSteps;
            // Emit legacy event to renderer
            if (activeEngine._eventSink) {
                activeEngine._eventSink(type, data);
            }
            // Push unified runtime state (Phase 6)
            pushRuntimeState();
        };

        // Wrap _executeStep to emit events
        const origExecuteStep = activeEngine._executeStep.bind(activeEngine);
        activeEngine._executeStep = async function (stepDef, phaseDef, runId, context, executor) {
            startedCount++;
            agentStatusMap[stepDef.agent] = {
                status: 'running',
                currentTask: stepDef.id || stepDef.agent,
                progress: 0,
                phaseId: phaseDef.id,
                startTimeMs: Date.now()
            };
            pushLog('step-start', `${stepDef.agent} 开始执行 (${phaseDef.name || phaseDef.id})`);
            emit('step:started', {
                runId,
                phaseId: phaseDef.id,
                stepId: stepDef.id,
                agentId: stepDef.agent
            });
            try {
                const result = await origExecuteStep(stepDef, phaseDef, runId, context, executor);
                completedCount++;
                agentStatusMap[stepDef.agent] = {
                    status: 'success',
                    currentTask: stepDef.id || stepDef.agent,
                    progress: 100,
                    phaseId: phaseDef.id,
                    startTimeMs: agentStatusMap[stepDef.agent] ? agentStatusMap[stepDef.agent].startTimeMs : Date.now()
                };
                if (phaseStatusMap[phaseDef.id]) {
                    phaseStatusMap[phaseDef.id].completedSteps++;
                    phaseStatusMap[phaseDef.id].status = 'active';
                }
                if (result.tokenUsage) {
                    totalTokensUsed += (result.tokenUsage.inputTokens || 0) + (result.tokenUsage.outputTokens || 0);
                }
                if (result.output) {
                    recentOutputs.push({
                        agentId: stepDef.agent,
                        agentName: stepDef.agent,
                        type: 'json',
                        title: (stepDef.id || stepDef.agent) + ' 输出',
                        summary: typeof result.output === 'string' ? result.output.substring(0, 120) : JSON.stringify(result.output).substring(0, 120),
                        timestampMs: Date.now()
                    });
                    if (recentOutputs.length > 20) recentOutputs.shift();
                }
                pushLog('step-done', `${stepDef.agent} 完成 (${result.durationMs}ms, ${result.tokenUsage ? result.tokenUsage.inputTokens + result.tokenUsage.outputTokens : 0} tokens)`);
                emit('step:completed', {
                    runId,
                    phaseId: phaseDef.id,
                    stepId: stepDef.id,
                    agentId: stepDef.agent,
                    durationMs: result.durationMs,
                    tokenUsage: result.tokenUsage,
                    output: result.output
                });
                return result;
            } catch (err) {
                failedCount++;
                agentStatusMap[stepDef.agent] = {
                    status: 'failed',
                    currentTask: stepDef.id || stepDef.agent,
                    progress: 0,
                    phaseId: phaseDef.id,
                    startTimeMs: agentStatusMap[stepDef.agent] ? agentStatusMap[stepDef.agent].startTimeMs : Date.now()
                };
                pushLog('step-fail', `${stepDef.agent} 失败: ${err.message}`);
                emit('step:failed', {
                    runId,
                    phaseId: phaseDef.id,
                    stepId: stepDef.id,
                    agentId: stepDef.agent,
                    error: err.message
                });
                throw err;
            }
        };

        // Wrap _executePhase to emit events
        const origExecutePhase = activeEngine._executePhase.bind(activeEngine);
        activeEngine._executePhase = async function (phaseDef, runId, context, executor) {
            if (phaseStatusMap[phaseDef.id]) phaseStatusMap[phaseDef.id].status = 'active';
            pushLog('phase', `进入阶段: ${phaseDef.name || phaseDef.id}`);
            emit('phase:started', {
                runId,
                phaseId: phaseDef.id,
                phaseName: phaseDef.name || phaseDef.id,
                stepCount: phaseDef.steps.length
            });
            try {
                const result = await origExecutePhase(phaseDef, runId, context, executor);
                if (phaseStatusMap[phaseDef.id]) phaseStatusMap[phaseDef.id].status = 'done';
                pushLog('phase', `阶段完成: ${phaseDef.name || phaseDef.id}`);
                emit('phase:completed', {
                    runId,
                    phaseId: phaseDef.id,
                    phaseName: phaseDef.name || phaseDef.id
                });
                return result;
            } catch (err) {
                if (phaseStatusMap[phaseDef.id]) phaseStatusMap[phaseDef.id].status = 'failed';
                pushLog('error', `阶段失败: ${phaseDef.name || phaseDef.id} — ${err.message}`);
                emit('phase:failed', {
                    runId,
                    phaseId: phaseDef.id,
                    error: err.message
                });
                throw err;
            }
        };

        // Run — set activeRunId before execute so pushRuntimeState() can read it
        activeRunId = 'run_' + Date.now();
        const result = await activeEngine.execute(filePath, inputs);
        pushLog('success', `工作流完成: ${result.status}`);
        emit('workflow:completed', {
            runId: result.runId,
            status: result.status,
            summary: result.summary
        });

        return {
            runId: result.runId,
            status: result.status,
            summary: result.summary
        };

    } catch (e) {
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('workflow:event', {
                type: 'workflow:failed',
                error: e.message
            });
        }
        return { error: e.message };
    }
});

// Stop workflow
ipcMain.handle('workflow:stop', async () => {
    if (activeEngine && activeEngine._abortController) {
        activeEngine._abortController.abort();
        return { stopped: true };
    }
    return { stopped: false, reason: 'No active workflow' };
});

// List agents
ipcMain.handle('agents:list', async () => {
    try {
        loadRuntime();
        const agentsDir = path.join(
            path.dirname(require.resolve('orchestration-runtime')),
            'agents'
        );
        if (!fs.existsSync(agentsDir)) return [];
        const registry = new AgentRegistry(agentsDir);
        registry.loadAllSync();
        return registry.list().map(a => ({
            id: a.id,
            name: a.name,
            roleNumber: a.roleNumber,
            phase: a.phase,
            type: a.type,
            displayName: a.displayName || a.name,
            title: a.title || a.type,
            level: a.level || 1,
            icon: a.icon || 'star',
            avatarColor: a.avatarColor || '#6FD8FF,#8B7CFF',
            model: a.model,
            keyDeliverables: a.keyDeliverables || [],
            qualityGates: a.qualityGates || []
        }));
    } catch (e) {
        return [];
    }
});

// Get one agent with full details
ipcMain.handle('agents:getOne', async (_event, agentId) => {
    try {
        loadRuntime();
        const agentsDir = path.join(
            path.dirname(require.resolve('orchestration-runtime')),
            'agents'
        );
        if (!fs.existsSync(agentsDir)) return null;
        const registry = new AgentRegistry(agentsDir);
        registry.loadAllSync();
        const agent = registry.get(agentId);
        if (!agent) return null;
        return {
            id: agent.id,
            name: agent.name,
            roleNumber: agent.roleNumber,
            phase: agent.phase,
            type: agent.type,
            displayName: agent.displayName || agent.name,
            title: agent.title || agent.type,
            level: agent.level || 1,
            icon: agent.icon || 'star',
            avatarColor: agent.avatarColor || '#6FD8FF,#8B7CFF',
            model: agent.model,
            temperature: agent.temperature,
            maxTokens: agent.maxTokens,
            systemPromptExcerpt: agent.systemPrompt ? agent.systemPrompt.substring(0, 500) : '',
            inputSchema: agent.inputSchema,
            outputSchema: agent.outputSchema,
            tools: agent.tools || [],
            keyDeliverables: agent.keyDeliverables || [],
            qualityGates: agent.qualityGates || []
        };
    } catch (e) {
        return null;
    }
});

// Runtime metrics (live stats during execution)
ipcMain.handle('runtime:stats', async () => {
    try {
        if (!activeEngine || !activeRunId) {
            return { running: false };
        }
        // Derive stats from active engine state
        // _agentCount is already computed as started - completed - failed (see emit function)
        const activeAgentCount = activeEngine._agentCount || 0;
        const completedCount = activeEngine._completedCount || 0;
        const totalSteps = activeEngine._totalSteps || 0;
        const totalTokens = activeEngine._totalTokens || 0;
        const startTs = activeEngine._startTime || Date.now();

        return {
            running: true,
            runId: activeRunId,
            totalSteps,
            completedSteps: completedCount,
            failedSteps: activeEngine._failedCount || 0,
            activeAgents: activeAgentCount,
            totalTokensUsed: totalTokens,
            elapsedMs: Date.now() - startTs,
            efficiency: totalSteps > 0 ? Math.round((completedCount / totalSteps) * 100) : 0
        };
    } catch (e) {
        return { running: false, error: e.message };
    }
});

// Runtime state — on-demand query for current unified state (Phase 6)
ipcMain.handle('runtime:state', async () => {
    try {
        if (!activeEngine || !activeRunId) {
            // Idle state — still return real OS metrics
            var idleMetrics = sampleOSMetrics();
            idleMetrics.tokenUsed = lastKnownTokens;
            return {
                projectName: 'Runtime Engine',
                isRunning: false,
                runId: null,
                elapsedMs: 0,
                phases: {},
                phaseOrder: [],
                activeAgents: [],
                agentCounts: { total: 22, active: 0, idle: 22 },
                recentOutputs: [],
                logStream: [],
                systemResources: idleMetrics,
                runHistory: [],
                totalSteps: 0,
                completedSteps: 0,
                failedSteps: 0,
                activeAgentsCount: 0,
                totalTokensUsed: lastKnownTokens,
                efficiency: 0
            };
        }
        // Return a snapshot from engine counters
        const totalSteps = activeEngine._totalSteps || 1;
        const completedCount = activeEngine._completedCount || 0;
        const startTs = activeEngine._startTime || Date.now();
        const totalTokens = activeEngine._totalTokens || 0;
        const agentCount = activeEngine._agentCount || 0;
        return {
            projectName: activeEngine._definition ? activeEngine._definition.name : 'Idle',
            isRunning: true,
            runId: activeRunId,
            elapsedMs: Date.now() - startTs,
            phases: {},
            phaseOrder: activeEngine._definition ? activeEngine._definition.phases.map(p => p.id) : [],
            activeAgents: [],
            agentCounts: { total: 22, active: agentCount, idle: 22 - agentCount },
            recentOutputs: [],
            logStream: [],
            systemResources: (function () {
                var m = sampleOSMetrics();
                m.tokenUsed = lastKnownTokens;
                return m;
            })(),
            runHistory: [],
            totalSteps,
            completedSteps: completedCount,
            failedSteps: activeEngine._failedCount || 0,
            activeAgentsCount: agentCount,
            totalTokensUsed: totalTokens,
            efficiency: totalSteps > 0 ? Math.round((completedCount / totalSteps) * 100) : 0
        };
    } catch (e) {
        return { projectName: 'Error', isRunning: false, error: e.message };
    }
});

// Task creation — decomposes user prompt into a workflow via PlannerAgent (V1.1)
ipcMain.handle('task:create', async (_event, prompt) => {
    if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
        return { success: false, error: '任务描述不能为空' };
    }

    try {
        // Lazy-load runtime modules (reuse existing if already loaded)
        const rt = loadRuntime();

        // Load agent registry
        const agentsDir = path.join(__dirname, '..', 'orchestration-runtime', 'agents');
        const registry = new rt.AgentRegistry(agentsDir);
        await registry.loadAll();

        // Create provider based on current config
        let provider;
        if (providerConfig.type === 'anthropic' || !providerConfig.type) {
            provider = new rt.AnthropicProvider({
                apiKey: providerConfig.apiKey || undefined,
                baseURL: providerConfig.baseURL || undefined
            });
        } else if (providerConfig.type === 'openai') {
            provider = new rt.OpenAIProvider({
                apiKey: providerConfig.apiKey || undefined
            });
        } else {
            provider = new rt.DryRunProvider();
        }

        // Output directory for generated workflows
        const workflowsDir = path.join(__dirname, 'workflows', 'generated');

        // Phase 1: Decompose
        const planner = new rt.PlannerAgent({
            provider,
            registry,
            logger: new rt.Logger({ level: 'INFO' })
        });

        sendToRenderer('runtime:log', {
            level: 'info',
            message: `Planning: analyzing "${prompt.trim().substring(0, 80)}${prompt.length > 80 ? '...' : ''}"`
        });

        const planResult = await planner.decompose(prompt.trim(), {
            workspaceDir: providerConfig.workDir || process.cwd(),
            techPreference: providerConfig.model || ''
        });

        const decomposition = planResult.decomposition;

        // Phase 2: Generate workflow
        const generator = new rt.WorkflowGenerator({
            registry,
            logger: new rt.Logger({ level: 'INFO' })
        });

        const genResult = generator.generate(decomposition, workflowsDir);

        // Build response for renderer
        return {
            success: true,
            taskId: 'task_' + Date.now(),
            workflowPath: genResult.filePath,
            workflow: genResult.workflow,
            summary: {
                projectName: decomposition.projectName,
                projectType: decomposition.projectType,
                complexity: decomposition.complexity,
                phaseCount: genResult.summary.phaseCount,
                stepCount: genResult.summary.stepCount,
                gateCount: genResult.summary.gateCount,
                skippedAgents: genResult.summary.skippedAgents,
                estimatedTokens: genResult.summary.estimatedTokens,
                estimatedDurationMinutes: genResult.summary.estimatedDurationMinutes,
                risks: genResult.summary.risks
            },
            warnings: genResult.warnings,
            tokensUsed: planResult.tokenUsage.inputTokens + planResult.tokenUsage.outputTokens,
            durationMs: planResult.durationMs
        };

    } catch (err) {
        console.error('task:create failed:', err.message);
        return {
            success: false,
            error: `工作流生成失败: ${err.message}`,
            taskId: 'task_' + Date.now()
        };
    }
});

// Workflow browser — list all available workflows (built-in + generated)
ipcMain.handle('workflows:list', async () => {
    try {
        const results = [];
        const seen = new Set();

        // Directories to scan for workflows
        const searchDirs = [
            path.join(__dirname, 'workflows'),
            path.join(__dirname, 'workflows', 'generated'),
            path.join(__dirname, '..', 'orchestration-runtime', 'workflows')
        ];

        for (const dir of searchDirs) {
            if (!fs.existsSync(dir)) continue;
            try {
                const files = fs.readdirSync(dir).filter(f =>
                    f.endsWith('.json') || f.endsWith('.yaml') || f.endsWith('.yml')
                );
                for (const file of files) {
                    const fullPath = path.join(dir, file);
                    if (seen.has(fullPath)) continue;
                    seen.add(fullPath);

                    try {
                        const rt = loadRuntime();
                        const parsed = rt.WorkflowParser.parse(fullPath);
                        // Determine source: 'built-in' or 'generated' or 'runtime'
                        let source = 'runtime';
                        if (dir.includes('generated')) source = 'generated';
                        else if (dir.includes('ai-workflow-os')) source = 'built-in';

                        results.push({
                            name: parsed.name || file,
                            description: parsed.description || '',
                            version: parsed.version || '1.0',
                            phaseCount: parsed.phases ? parsed.phases.length : 0,
                            stepCount: parsed.phases
                                ? parsed.phases.reduce((sum, p) => sum + (p.steps ? p.steps.length : 0), 0)
                                : 0,
                            gateCount: parsed.phases
                                ? parsed.phases.filter(p => p.gateAgent).length
                                : 0,
                            filePath: fullPath,
                            fileName: file,
                            source: source,
                            sizeKB: Math.round((fs.statSync(fullPath).size || 0) / 1024 * 10) / 10
                        });
                    } catch (parseErr) {
                        // Skip unparseable files but include as "invalid" entries
                        results.push({
                            name: file,
                            description: '⚠️ 解析失败: ' + parseErr.message,
                            phaseCount: 0,
                            stepCount: 0,
                            gateCount: 0,
                            filePath: fullPath,
                            fileName: file,
                            source: 'invalid',
                            error: parseErr.message
                        });
                    }
                }
            } catch (dirErr) {
                console.warn('workflows:list — error scanning', dir, dirErr.message);
            }
        }

        // Sort: generated first (newest), then built-in, then runtime
        results.sort((a, b) => {
            if (a.source === 'generated' && b.source !== 'generated') return -1;
            if (b.source === 'generated' && a.source !== 'generated') return 1;
            return a.name.localeCompare(b.name);
        });

        return { success: true, workflows: results, total: results.length };
    } catch (err) {
        console.error('workflows:list failed:', err.message);
        return { success: false, error: err.message, workflows: [] };
    }
});

// Workflow browser — load a specific workflow's full detail
ipcMain.handle('workflows:load', async (_event, filePath) => {
    try {
        if (!filePath || !fs.existsSync(filePath)) {
            return { success: false, error: '文件不存在: ' + filePath };
        }
        const rt = loadRuntime();
        const parsed = rt.WorkflowParser.parse(filePath);
        return {
            success: true,
            workflow: {
                name: parsed.name,
                description: parsed.description || '',
                version: parsed.version || '1.0',
                settings: parsed.settings || {},
                phases: (parsed.phases || []).map(p => ({
                    id: p.id,
                    name: p.name || p.id,
                    gateAgent: p.gateAgent || null,
                    stepCount: p.steps ? p.steps.length : 0,
                    stepIds: p.steps ? p.steps.map(s => s.id) : [],
                    agents: p.steps ? p.steps.map(s => ({ id: s.agent, stepId: s.id, dependsOn: s.dependsOn || [] })) : []
                })),
                totalPhases: parsed.phases ? parsed.phases.length : 0,
                totalSteps: parsed.phases
                    ? parsed.phases.reduce((sum, p) => sum + (p.steps ? p.steps.length : 0), 0)
                    : 0
            }
        };
    } catch (err) {
        return { success: false, error: err.message };
    }
});

// Configure provider
ipcMain.handle('provider:configure', async (_event, config) => {
    try {
        if (!config || typeof config !== 'object') {
            return { success: false, error: 'Invalid config: must be an object' };
        }
        const validTypes = ['dry-run', 'anthropic', 'openai', 'claude-code'];
        if (config.type && !validTypes.includes(config.type)) {
            return { success: false, error: `Invalid provider type "${config.type}". Valid: ${validTypes.join(', ')}` };
        }
        providerConfig = {
            type: config.type || providerConfig.type,
            apiKey: config.apiKey !== undefined ? config.apiKey : providerConfig.apiKey,
            baseURL: config.baseURL !== undefined ? config.baseURL : providerConfig.baseURL,
            model: config.model !== undefined ? config.model : providerConfig.model,
            workDir: config.workDir !== undefined ? config.workDir : providerConfig.workDir
        };
        console.log('[provider:configure]', providerConfig.type, providerConfig.model || 'default');
        return { success: true, config: { type: providerConfig.type, model: providerConfig.model } };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

// Get current provider config (no secrets exposed)
ipcMain.handle('provider:status', async () => ({
    type: providerConfig.type,
    model: providerConfig.model || 'default',
    configured: providerConfig.type !== 'dry-run'
}));

// List runs
ipcMain.handle('runs:list', async (_event, limit = 20) => {
    try {
        const storePath = path.join(app.getPath('userData'), 'storage', 'orchestration.db');
        if (!fs.existsSync(storePath)) return [];
        const store = new ExecutionStore(storePath);
        const runs = store.listRuns(limit);
        store.close();
        return runs;
    } catch (e) {
        return [];
    }
});

// Get run status
ipcMain.handle('runs:status', async (_event, runId) => {
    try {
        const storePath = path.join(app.getPath('userData'), 'storage', 'orchestration.db');
        if (!fs.existsSync(storePath)) return null;
        const store = new ExecutionStore(storePath);
        const result = store.getRunFullStatus(runId);
        store.close();
        return result;
    } catch (e) {
        return null;
    }
});

// ==================== App Lifecycle ====================

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
    if (activeEngine && activeEngine._abortController) {
        activeEngine._abortController.abort();
    }
    if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
    if (mainWindow === null) createWindow();
});
