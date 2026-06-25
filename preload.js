/**
 * Preload script — exposes a secure API to the renderer via contextBridge.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
    // === Workflow Actions ===
    selectWorkflow: () => ipcRenderer.invoke('dialog:selectWorkflow'),
    validateWorkflow: (filePath) => ipcRenderer.invoke('workflow:validate', filePath),
    runWorkflow: (filePath, inputs) => ipcRenderer.invoke('workflow:run', filePath, inputs),
    stopWorkflow: () => ipcRenderer.invoke('workflow:stop'),

    // === Provider ===
    configureProvider: (config) => ipcRenderer.invoke('provider:configure', config),
    getProviderStatus: () => ipcRenderer.invoke('provider:status'),

    // === Workflow Browser (V1.1) ===
    listWorkflows: () => ipcRenderer.invoke('workflows:list'),
    loadWorkflow: (filePath) => ipcRenderer.invoke('workflows:load', filePath),

    // === Queries ===
    getAgents: () => ipcRenderer.invoke('agents:list'),
    getAgentDetail: (agentId) => ipcRenderer.invoke('agents:getOne', agentId),
    getRuns: (limit) => ipcRenderer.invoke('runs:list', limit || 20),
    getRunStatus: (runId) => ipcRenderer.invoke('runs:status', runId),

    // === Runtime Metrics ===
    getRuntimeStats: () => ipcRenderer.invoke('runtime:stats'),
    getRuntimeState: () => ipcRenderer.invoke('runtime:state'),

    // === Unified Runtime State (Phase 6) ===
    onState: (callback) => {
        const handler = (_event, state) => callback(state);
        ipcRenderer.on('runtime:state', handler);
        return () => ipcRenderer.removeListener('runtime:state', handler);
    },

    // === Task Creation (Phase 6) ===
    createTask: (prompt) => ipcRenderer.invoke('task:create', prompt),

    // === Real-time Events ===
    on: (channel, callback) => {
        const handler = (_event, data) => {
            if (data.type === channel) callback(data);
        };
        ipcRenderer.on('workflow:event', handler);
        // Return unsubscribe function
        return () => ipcRenderer.removeListener('workflow:event', handler);
    },

    // === App Info ===
    getVersion: () => '1.0.0'
});
