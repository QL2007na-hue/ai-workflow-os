/**
 * AI Workflow OS — Cockpit Dashboard Logic
 * Handles pipeline visualization, agent status, output display, and log streaming.
 */

// ==================== STATE ====================
let currentWorkflow = null;   // { path, name, phases, totalSteps, totalPhases }
let isRunning = false;
let runId = null;
let agentStates = {};         // agentId → { status, durationMs, tokenUsage, output }
let phaseStates = {};         // phaseId → { status, completedSteps, totalSteps }
let logLines = [];
let elapsedInterval = null;
let startTime = null;

// ==================== DOM REFS ====================
const $ = (id) => document.getElementById(id);
const btnSelect = $('btn-select');
const btnValidate = $('btn-validate');
const btnRun = $('btn-run');
const btnStop = $('btn-stop');
const statusIndicator = $('status-indicator');
const workflowInfo = $('workflow-info');
const pipelineContainer = $('pipeline-container');
const agentsContainer = $('agents-container');
const outputContainer = $('output-container');
const outputAgentName = $('output-agent-name');
const logContainer = $('log-container');

// ==================== ACTIONS ====================

async function selectWorkflow() {
    if (isRunning) return;
    const wf = await window.api.selectWorkflow();
    if (!wf) return;

    if (wf.error) {
        addLog('error', `Failed to load: ${wf.error}`);
        return;
    }

    currentWorkflow = wf;
    renderPipeline(wf);
    btnValidate.disabled = false;
    btnRun.disabled = false;
    $('wf-name').textContent = '📄 ' + wf.name;
    $('wf-phases-count').textContent = wf.totalPhases + ' phases';
    $('wf-steps-count').textContent = wf.totalSteps + ' steps';
    workflowInfo.classList.remove('hidden');
    addLog('info', `Loaded: ${wf.name} (${wf.totalPhases} phases, ${wf.totalSteps} steps)`);
}

async function validateWorkflow() {
    if (!currentWorkflow || isRunning) return;
    const result = await window.api.validateWorkflow(currentWorkflow.path);
    if (result.valid) {
        addLog('success', `✓ Validation passed: ${result.name} (${result.phases} phases)`);
    } else {
        addLog('error', `✗ Validation failed: ${result.error}`);
    }
}

async function runWorkflow() {
    if (!currentWorkflow || isRunning) return;

    isRunning = true;
    startTime = Date.now();
    updateRunState();

    // Reset state
    agentStates = {};
    phaseStates = {};
    logLines = [];
    logContainer.innerHTML = '';
    outputContainer.innerHTML = '<div class="empty-state">Waiting for output...</div>';

    // Initialize phase states
    for (const phase of currentWorkflow.phases) {
        phaseStates[phase.id] = { status: 'waiting', completedSteps: 0, totalSteps: phase.stepCount };
    }
    renderPipeline(currentWorkflow);
    renderAgents();

    // Start elapsed timer
    elapsedInterval = setInterval(updateElapsed, 500);

    addLog('phase', 'Workflow execution started (dry-run mode)');

    // Execute
    const result = await window.api.runWorkflow(currentWorkflow.path, {
        userRequest: 'Build a full-stack application per the workflow specification.',
        workspaceDir: '.',
        techPreference: 'React + Node.js'
    });

    clearInterval(elapsedInterval);

    if (result.error) {
        addLog('error', `Workflow failed: ${result.error}`);
        setStatus('failed');
    } else {
        runId = result.runId;
        addLog('success', `Workflow complete: ${result.status} (${result.summary.phasesExecuted} phases, ${result.summary.stepsExecuted} steps, ${(result.summary.durationMs/1000).toFixed(1)}s)`);
        setStatus('success');
    }

    updateElapsed();
    isRunning = false;
    updateRunState();
}

async function stopWorkflow() {
    if (!isRunning) return;
    const result = await window.api.stopWorkflow();
    if (result.stopped) {
        addLog('warn', 'Workflow stopped by user');
        setStatus('idle');
        isRunning = false;
        updateRunState();
    }
}

// ==================== REAL-TIME EVENTS ====================

window.api.on('step:started', (data) => {
    agentStates[data.agentId] = {
        status: 'running',
        durationMs: 0,
        tokenUsage: null,
        output: null,
        phaseId: data.phaseId,
        stepId: data.stepId
    };
    addLog('step-start', `Step "${data.stepId}" started (agent: ${data.agentId})`);
    renderAgents();
});

window.api.on('step:completed', (data) => {
    agentStates[data.agentId] = {
        status: 'success',
        durationMs: data.durationMs,
        tokenUsage: data.tokenUsage,
        output: data.output,
        phaseId: data.phaseId,
        stepId: data.stepId
    };
    // Update phase progress
    if (phaseStates[data.phaseId]) {
        phaseStates[data.phaseId].completedSteps++;
        if (phaseStates[data.phaseId].completedSteps >= phaseStates[data.phaseId].totalSteps) {
            phaseStates[data.phaseId].status = 'done';
        }
    }
    addLog('step-done', `Step "${data.stepId}": SUCCESS (${(data.durationMs/1000).toFixed(1)}s, ${data.tokenUsage ? data.tokenUsage.inputTokens + '+' + data.tokenUsage.outputTokens + ' tokens' : 'N/A'})`);
    // Show output
    renderOutput(data.agentId, data.output);
    renderAgents();
    renderPipeline(currentWorkflow);
});

window.api.on('step:failed', (data) => {
    agentStates[data.agentId] = {
        status: 'failed',
        durationMs: 0,
        error: data.error,
        phaseId: data.phaseId,
        stepId: data.stepId
    };
    if (phaseStates[data.phaseId]) {
        phaseStates[data.phaseId].status = 'failed';
    }
    addLog('step-fail', `Step "${data.stepId}": FAILED — ${data.error}`);
    renderAgents();
    renderPipeline(currentWorkflow);
});

window.api.on('phase:started', (data) => {
    if (phaseStates[data.phaseId]) {
        phaseStates[data.phaseId].status = 'active';
    }
    addLog('phase', `Phase "${data.phaseName}" started (${data.stepCount} steps)`);
    renderPipeline(currentWorkflow);
});

window.api.on('phase:completed', (data) => {
    if (phaseStates[data.phaseId]) {
        phaseStates[data.phaseId].status = 'done';
    }
    addLog('phase', `Phase "${data.phaseName}" completed`);
    renderPipeline(currentWorkflow);
});

window.api.on('phase:failed', (data) => {
    if (phaseStates[data.phaseId]) {
        phaseStates[data.phaseId].status = 'failed';
    }
    addLog('error', `Phase "${data.phaseId}" failed: ${data.error}`);
    renderPipeline(currentWorkflow);
});

// ==================== RENDERERS ====================

function renderPipeline(wf) {
    if (!wf || !wf.phases) {
        pipelineContainer.innerHTML = '<div class="empty-state">Select a workflow file to begin</div>';
        return;
    }

    let html = '<div class="pipeline">';
    for (let i = 0; i < wf.phases.length; i++) {
        const phase = wf.phases[i];
        const state = phaseStates[phase.id] || { status: 'waiting', completedSteps: 0, totalSteps: phase.stepCount };

        let icon, statusClass;
        switch (state.status) {
            case 'done': icon = '✅'; statusClass = 'done'; break;
            case 'active': icon = '🔄'; statusClass = 'active'; break;
            case 'failed': icon = '❌'; statusClass = 'failed'; break;
            default: icon = '⬜'; statusClass = 'waiting'; break;
        }

        html += `<div class="pipeline-phase ${statusClass}">`;
        html += `<div class="phase-status-icon ${statusClass}">${icon}</div>`;
        html += `<div class="phase-name" title="${phase.name || phase.id}">${phase.name || phase.id}</div>`;
        html += `<div class="phase-progress">${state.completedSteps}/${state.totalSteps}</div>`;
        html += '</div>';

        if (i < wf.phases.length - 1) {
            const connClass = state.status === 'done' ? 'done' : '';
            html += `<div class="pipeline-connector ${connClass}"></div>`;
        }
    }
    html += '</div>';
    pipelineContainer.innerHTML = html;
}

function renderAgents() {
    const agents = Object.entries(agentStates);
    if (agents.length === 0) {
        agentsContainer.innerHTML = '<div class="empty-state">Waiting for execution...</div>';
        return;
    }

    let html = '<div class="agents-grid">';
    for (const [agentId, state] of agents) {
        const statusClass = state.status;
        let progress = 0;
        if (state.status === 'success') progress = 100;
        else if (state.status === 'running') progress = 70; // Indeterminate-ish

        html += `<div class="agent-card ${statusClass}">`;
        html += `<div class="agent-card-header">`;
        html += `<span class="agent-card-name">${agentId}</span>`;
        html += `<span class="agent-card-status ${statusClass}">${state.status.toUpperCase()}</span>`;
        html += '</div>';
        html += `<div class="agent-card-bar"><div class="agent-card-bar-fill ${state.status === 'success' ? 'done' : ''}" style="width:${progress}%"></div></div>`;
        html += `<div class="agent-card-meta">`;
        const dur = state.durationMs ? (state.durationMs / 1000).toFixed(1) + 's' : state.status === 'running' ? '...' : '-';
        html += `<span>${dur}</span>`;
        if (state.tokenUsage) {
            html += `<span>${state.tokenUsage.inputTokens}+${state.tokenUsage.outputTokens}t</span>`;
        } else if (state.error) {
            html += `<span style="color:var(--danger)">${state.error.substring(0, 30)}</span>`;
        }
        html += '</div>';
        html += '</div>';
    }
    html += '</div>';
    agentsContainer.innerHTML = html;
}

function renderOutput(agentId, output) {
    outputAgentName.textContent = `— ${agentId}`;
    if (!output) {
        outputContainer.innerHTML = '<div class="empty-state">No output</div>';
        return;
    }
    outputContainer.innerHTML = syntaxHighlight(JSON.stringify(output, null, 2));
}

function syntaxHighlight(json) {
    return json.replace(/("(\\u[\da-fA-F]{4}|\\[^u]|[^"\\])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?)/g, (match) => {
        let cls = 'json-number';
        if (/^"/.test(match)) {
            if (/:$/.test(match)) {
                cls = 'json-key';
                match = match.slice(0, -1) + '</span>:';
                return '<span class="' + cls + '">' + match;
            }
            cls = 'json-string';
        } else if (/true|false/.test(match)) {
            cls = 'json-boolean';
        } else if (/null/.test(match)) {
            cls = 'json-null';
        }
        return '<span class="' + cls + '">' + match + '</span>';
    });
}

function addLog(type, msg) {
    const ts = new Date().toTimeString().substring(0, 8);
    const cssClass = {
        'step-start': 'step-started',
        'step-done': 'step-completed',
        'step-fail': 'step-failed',
        'phase': 'phase-started',
        'error': 'step-failed',
        'success': 'step-completed',
        'info': '',
        'warn': 'step-failed'
    }[type] || '';

    const line = document.createElement('div');
    line.className = 'log-line ' + cssClass;
    line.innerHTML = `<span class="ts">${ts}</span><span class="msg">${escHtml(msg)}</span>`;
    logContainer.appendChild(line);
    logContainer.scrollTop = logContainer.scrollHeight;
}

function escHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function setStatus(status) {
    statusIndicator.className = 'status ' + status;
    statusIndicator.textContent = {
        idle: '● Idle',
        running: '◉ Running',
        success: '● Complete',
        failed: '● Failed'
    }[status] || '● ' + status;
}

function updateRunState() {
    btnSelect.disabled = isRunning;
    btnValidate.disabled = !currentWorkflow || isRunning;
    btnRun.disabled = !currentWorkflow || isRunning;
    btnStop.disabled = !isRunning;
    if (isRunning) {
        setStatus('running');
    }
}

function updateElapsed() {
    if (startTime) {
        const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
        $('wf-duration').textContent = elapsed + 's';
    }
}
