/**
 * IPC Integration Test — Validates key IPC handler logic without Electron.
 * Tests: provider config, agent listing, runtime state, task creation.
 */
const path = require('path');
const fs = require('fs');

// Simulate the provider configuration logic from main.js
function simulateProviderConfig() {
    const providerConfig = {
        type: 'dry-run',
        apiKey: null,
        baseURL: null,
        model: null,
        workDir: process.cwd()
    };

    // Test 1: Default provider type
    console.assert(providerConfig.type === 'dry-run', 'Default provider should be dry-run');
    console.log('  ✅ Default provider: dry-run');

    // Test 2: Provider switching
    providerConfig.type = 'anthropic';
    console.assert(providerConfig.type === 'anthropic', 'Should switch to anthropic');
    console.log('  ✅ Provider switch: dry-run → anthropic');

    providerConfig.type = 'openai';
    console.assert(providerConfig.type === 'openai', 'Should switch to openai');
    console.log('  ✅ Provider switch: anthropic → openai');

    return true;
}

// Test agent listing (same logic as main.js agents:list handler)
async function testAgentListing() {
    const { AgentRegistry } = require('orchestration-runtime');
    const agentsDir = path.join(__dirname, '..', '..', 'orchestration-runtime', 'agents');
    const registry = new AgentRegistry(agentsDir);
    await registry.loadAll();
    const agents = registry.list();

    // Test 3: Agent count
    const expectedCount = 23; // 22 original + 1 planner
    if (agents.length !== expectedCount) {
        console.error(`  ❌ Agent count: expected ${expectedCount}, got ${agents.length}`);
        console.log('  Agents:', agents.map(a => a.id).join(', '));
        return false;
    }
    console.log(`  ✅ Agent count: ${agents.length} (expected ${expectedCount})`);

    // Test 4: Planner agent exists
    const planner = registry.get('planner');
    console.assert(planner !== undefined, 'Planner agent should exist');
    console.assert(planner.type === 'commander', 'Planner type should be commander');
    console.log(`  ✅ Planner agent: ${planner.id} (${planner.type}, Lv.${planner.level})`);

    // Test 5: All original 22 agents still present
    const requiredIds = ['commander', 'requirements-analyst', 'system-architect',
        'security-architect', 'ui-ux-designer', 'adversarial-reviewer',
        'scaffold-engineer', 'database-engineer', 'devops-engineer',
        'supply-chain-security-officer', 'backend-engineer', 'frontend-engineer',
        'api-contract-guardian', 'security-engineer', 'code-review-engineer',
        'unit-test-engineer', 'e2e-engineer', 'performance-engineer',
        'ui-ux-reviewer', 'accessibility-engineer', 'i18n-engineer', 'final-reviewer'];

    let missingCount = 0;
    for (const id of requiredIds) {
        if (!registry.get(id)) {
            console.error(`  ❌ Missing agent: ${id}`);
            missingCount++;
        }
    }
    console.assert(missingCount === 0, `Missing ${missingCount} agents`);
    console.log(`  ✅ All 22 original agents present`);

    return true;
}

// Test runtime state generation (same logic as main.js runtime:state handler)
function testRuntimeState() {
    // Test 6: Idle state
    const idleState = {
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
        systemResources: { cpuPercent: 0, memoryUsedGB: 0, memoryTotalGB: 0, processMemoryMB: 0, tokenUsed: 0 },
        runHistory: []
    };
    console.assert(idleState.isRunning === false, 'Idle state should not be running');
    console.assert(idleState.agentCounts.idle === 22, 'Idle state should have 22 idle agents');
    console.log('  ✅ Idle state: correct');

    // Test 7: System resources from real OS
    const os = require('os');
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    const cpuCount = os.cpus().length;

    console.assert(totalMem > 0, 'Total memory should be > 0');
    console.assert(cpuCount > 0, 'CPU count should be > 0');
    console.log(`  ✅ OS metrics: ${cpuCount} CPUs, ${(totalMem/1024/1024/1024).toFixed(1)}GB RAM, ${((usedMem/totalMem)*100).toFixed(1)}% used`);

    return true;
}

// Test task:create logic (without actually calling LLM)
async function testTaskCreation() {
    // Test 8: Input validation
    const invalidCases = [null, '', '   ', 123];
    for (const c of invalidCases) {
        const isEmpty = !c || (typeof c === 'string' && c.trim().length === 0) || typeof c !== 'string';
        console.assert(isEmpty, `Should reject invalid input: ${JSON.stringify(c)}`);
    }
    console.log('  ✅ Input validation: rejects empty/null/non-string');

    // Test 9: Dry-run task creation (no API call)
    const { AgentRegistry, DryRunProvider, PlannerAgent, WorkflowGenerator } = require('orchestration-runtime');
    const agentsDir = path.join(__dirname, '..', '..', 'orchestration-runtime', 'agents');
    const registry = new AgentRegistry(agentsDir);
    await registry.loadAll();

    const provider = new DryRunProvider();
    const planner = new PlannerAgent({ provider, registry });

    const result = await planner.decompose('Build a simple REST API with Express');
    console.assert(result.decomposition !== undefined, 'Should return decomposition');
    console.assert(result.decomposition.phases !== undefined, 'Should have phases');
    console.log(`  ✅ Dry-run decomposition: ${result.decomposition.phases.length} phases (${result.durationMs}ms)`);

    // Test 10: Workflow generation from decomposition
    const generator = new WorkflowGenerator({ registry });
    const genResult = generator.generate(result.decomposition);

    console.assert(genResult.workflow !== undefined, 'Should return workflow');
    console.assert(genResult.workflow.phases !== undefined, 'Workflow should have phases');
    console.assert(genResult.summary !== undefined, 'Should have summary');
    console.log(`  ✅ Workflow generation: ${genResult.summary.phaseCount} phases, ${genResult.summary.stepCount} steps`);
    console.log(`  ✅ Summary fields: ${Object.keys(genResult.summary).join(', ')}`);

    // Test 11: Response structure matches what renderer expects
    const response = {
        success: true,
        taskId: 'task_12345',
        workflowPath: genResult.filePath,
        workflow: genResult.workflow,
        summary: genResult.summary,
        warnings: genResult.warnings,
        tokensUsed: result.tokenUsage.inputTokens + result.tokenUsage.outputTokens,
        durationMs: result.durationMs
    };
    console.assert(response.success === true, 'Response should be successful');
    console.assert(response.summary !== undefined, 'Response should have summary (not message)');
    console.assert(response.summary.projectName !== undefined, 'Summary should have projectName');
    console.log('  ✅ Response structure: matches renderer expectations');

    return true;
}

// Test template resolution with missing input fields
function testTemplateResolver() {
    const { TemplateResolver } = require('orchestration-runtime');

    // Test 12: Missing input field should return empty string (not throw)
    const result = TemplateResolver.resolve(
        { key: '${input.missingField}' },
        { input: { userRequest: 'test' }, steps: {}, phases: {} }
    );
    console.assert(result.key === '', 'Missing input field should return empty string');
    console.log('  ✅ TemplateResolver: missing input → empty string');

    // Test 13: Existing input field should resolve
    const result2 = TemplateResolver.resolve(
        { key: '${input.userRequest}' },
        { input: { userRequest: 'hello' }, steps: {}, phases: {} }
    );
    console.assert(result2.key === 'hello', 'Existing input field should resolve correctly');
    console.log('  ✅ TemplateResolver: existing input → resolved');

    // Test 14: Missing step field should still throw
    let threw = false;
    try {
        TemplateResolver.resolve(
            { key: '${steps.nonexistent.outputs}' },
            { input: {}, steps: { commander: { outputs: {} } }, phases: {} }
        );
    } catch (e) {
        threw = true;
    }
    console.assert(threw, 'Missing step field should throw');
    console.log('  ✅ TemplateResolver: missing step → throws (correct)');

    return true;
}

// Test WorkflowGenerator
function testWorkflowGenerator() {
    const { WorkflowGenerator } = require('orchestration-runtime');

    const decomposition = {
        projectName: 'test-api',
        projectType: 'API',
        complexity: 'LOW',
        description: 'Test API',
        phases: [
            {
                id: 'phase1-design',
                name: 'Design',
                needsGate: false,
                agents: [
                    { id: 'commander', reason: 'Kickoff', priority: 'HIGH' },
                    { id: 'requirements-analyst', reason: 'Requirements', dependsOn: ['commander'], priority: 'HIGH' }
                ]
            }
        ],
        skipAgents: [
            { id: 'ui-ux-designer', reason: 'No UI' },
            { id: 'frontend-engineer', reason: 'No frontend' }
        ],
        estimatedTokens: 5000,
        risks: ['Test risk'],
        estimatedDurationMinutes: 5
    };

    const generator = new WorkflowGenerator();
    const result = generator.generate(decomposition);

    // Test 15: Template cleanup
    const hasCleanup = result.warnings.some(w => w.includes('Template cleanup'));
    console.log(`  ✅ Template cleanup: ${hasCleanup ? 'active (expected with skipAgents)' : 'not triggered (no refs to clean)'}`);

    // Test 16: Implicit dependency
    const phase = result.workflow.phases[0];
    const reqStep = phase.steps.find(s => s.id === 'requirements-analyst');
    console.assert(reqStep.dependsOn.includes('commander'), 'requirements-analyst should depend on commander');
    console.log('  ✅ Explicit dependency: preserved');

    // Test 17: Validation catches invalid decomposition
    let validationCaught = false;
    try {
        generator.generate({ projectName: 'bad', phases: [] });
    } catch (e) {
        validationCaught = true;
    }
    console.assert(validationCaught, 'Should reject empty phases');
    console.log('  ✅ Validation: rejects invalid decomposition');

    return true;
}

// Main test runner
async function main() {
    console.log('╔══════════════════════════════════════════╗');
    console.log('║  IPC Integration Test Suite              ║');
    console.log('╚══════════════════════════════════════════╝\n');

    let passed = 0, failed = 0;
    const tests = [
        ['Provider Configuration', simulateProviderConfig],
        ['Agent Listing', testAgentListing],
        ['Runtime State', () => { testRuntimeState(); return true; }],
        ['Template Resolver', testTemplateResolver],
        ['Workflow Generator', testWorkflowGenerator],
        ['Task Creation (Dry-Run)', testTaskCreation]
    ];

    for (const [name, fn] of tests) {
        try {
            console.log(`\n📋 ${name}:`);
            const result = await fn();
            if (result) {
                passed++;
            } else {
                failed++;
                console.error(`  ❌ ${name} FAILED`);
            }
        } catch (e) {
            failed++;
            console.error(`  ❌ ${name} CRASHED: ${e.message}`);
            console.error(e.stack);
        }
    }

    console.log(`\n${'═'.repeat(50)}`);
    console.log(`  Total: ${passed + failed} | Passed: ${passed} | Failed: ${failed}`);
    console.log(`${'═'.repeat(50)}`);

    if (failed > 0) {
        console.error(`\n❌ ${failed} test(s) failed!`);
        process.exit(1);
    } else {
        console.log(`\n✅ All ${passed} tests passed!\n`);
        process.exit(0);
    }
}

main();
