/**
 * AI Workflow OS — Dashboard Logic
 * Anime Futuristic AI Operating System
 * Agent Roster · System Stats · Workflow Map · IPC Events · Log Stream
 */
(function () {
  'use strict';

  // ==================== AGENT ROSTER (loaded live via IPC) ====================
  // Agents are loaded from the orchestration-runtime registry at init time.
  // Fallback used when running in browser preview mode (no IPC available).
  let AGENT_DEFINITIONS = [];
  const AGENT_FALLBACK = [
    { id: 'commander', displayName: '总指挥', title: '项目总指挥', type: 'commander', level: 99, icon: 'star', avatarColor: '#FF9FD8,#8B7CFF' },
    { id: 'final-reviewer', displayName: '最终审查官', title: '最终审查裁决官', type: 'challenger', level: 60, icon: 'gavel', avatarColor: '#FF9FD8,#FF6363' }
  ];

  // Agent type display config
  const TYPE_CONFIG = {
    commander:  { label: '指挥', class: 'commander',  color: '#8B7CFF' },
    builder:    { label: '构建', class: 'builder',    color: '#6FD8FF' },
    challenger: { label: '审查', class: 'challenger', color: '#FF9FD8' },
    inspector:  { label: '检查', class: 'inspector',  color: '#7FFFD4' }
  };

  // Phase definitions are now derived dynamically from the loaded workflow.
  // This fixes the critical bug where hardcoded phase IDs (phase-1) didn't match
  // real workflow phase IDs (phase1-design) from YAML/JSON files.
  function getPhaseDefinitions() {
    if (currentWorkflow && currentWorkflow.phases) {
      return currentWorkflow.phases.map(p => ({
        id: p.id,
        name: p.name || p.id,
        icon: phaseIconForKey(p.id),
        steps: p.steps ? p.steps.length : (p.stepCount || 1)
      }));
    }
    // Empty state — show placeholder nodes
    return [
      { id: 'phase-1', name: '设计', icon: 'clipboard', steps: 5 },
      { id: 'phase-2', name: '基础设施', icon: 'scaffold', steps: 4 },
      { id: 'phase-3', name: '开发', icon: 'server', steps: 5 },
      { id: 'phase-4', name: '审查', icon: 'search-code', steps: 1 },
      { id: 'phase-5', name: '质量', icon: 'test-tube', steps: 6 },
      { id: 'phase-6', name: '交付', icon: 'gavel', steps: 1 }
    ];
  }

  function phaseIconForKey(id) {
    if (id.includes('design') || id.includes('1')) return 'clipboard';
    if (id.includes('infra') || id.includes('2')) return 'scaffold';
    if (id.includes('dev') || id.includes('3') && !id.includes('3.5')) return 'server';
    if (id.includes('review') || id.includes('3.5')) return 'search-code';
    if (id.includes('quality') || id.includes('4')) return 'test-tube';
    if (id.includes('final') || id.includes('5')) return 'gavel';
    return 'star';
  }

  // ==================== STATE ====================
  let currentWorkflow = null;
  let isRunning = false;
  let runId = null;
  let agentStates = {};     // agentId -> { status, durationMs, tokenUsage, output, error }
  let phaseStates = {};     // phaseId -> { status, completedSteps, totalSteps }
  let logLines = [];
  let startTime = null;
  let elapsedInterval = null;
  let systemStatsInterval = null;

  // ==================== DOM REFERENCES ====================
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  const domApp        = $('#app-root');
  const domHeader     = $('#app-header');
  const domNav        = $('#app-nav');
  const domMain       = $('#app-main');
  const domCrew       = $('#app-crew');
  const domMonitor    = $('#app-monitor');

  // Will be set after render
  let domCrewList, domWorkflowMap, domLogBody, domGreeting, domWelcomeStats;

  // ==================== INITIALIZATION ====================
  function init() {
    renderApp();
    bindNavigation();
    bindActions();
    loadAgentRoster();
    loadRunHistory();
    updateGreeting();
    renderSystemStats();
    startRuntimeStatsPoller();
    wireIPCEvents();

    // Initial fade-in
    requestAnimationFrame(() => {
      domApp.style.opacity = '1';
      domApp.style.transition = 'opacity 300ms ease';
    });
  }

  function renderApp() {
    domApp.style.opacity = '0';

    // ---- Header ----
    domHeader.innerHTML = `
      <div class="header-left">
        <div class="ai-avatar-container animate-float" id="ai-avatar">
          ${aiAssistantSVG()}
        </div>
        <div class="header-greeting">
          <span class="greeting-text" id="dynamic-greeting">早上好，开发者</span>
          <span class="greeting-sub">AI Workflow OS · 你的AI团队已就绪</span>
        </div>
      </div>
      <div class="header-stats" id="header-stats">
        <div class="header-stat">
          <span class="stat-value" id="stat-tasks">28</span>
          <span class="stat-label">今日任务</span>
        </div>
        <div class="header-stat-divider"></div>
        <div class="header-stat">
          <span class="stat-value" id="stat-agents">22</span>
          <span class="stat-label">在线Agent</span>
        </div>
        <div class="header-stat-divider"></div>
        <div class="header-stat">
          <span class="stat-value" id="stat-efficiency">96<span style="font-size:16px">%</span></span>
          <span class="stat-label">系统效率</span>
        </div>
      </div>
      <div class="header-actions">
        <button class="btn btn-ghost btn-icon" title="通知" id="btn-notify">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>
        </button>
        <button class="btn btn-primary" id="btn-new-project">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          新建项目
        </button>
      </div>
    `;

    // ---- Navigation ----
    domNav.innerHTML = `
      <div class="nav-logo">
        <div class="nav-logo-icon">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>
        </div>
        <div class="nav-logo-text">
          AI OS
          <small>Workflow System</small>
        </div>
      </div>
      <div class="nav-section-label">主菜单</div>
      <a class="nav-item active" data-nav="dashboard">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
        工作台
      </a>
      <a class="nav-item" data-nav="projects">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
        项目
        <span class="nav-badge">3</span>
      </a>
      <div class="nav-section-label">系统</div>
      <a class="nav-item" data-nav="workflow">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
        Workflow
      </a>
      <a class="nav-item" data-nav="agents">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
        Agents
        <span class="nav-badge">22</span>
      </a>
      <a class="nav-item" data-nav="memory">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>
        Memory
      </a>
      <a class="nav-item" data-nav="tools">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>
        Tools
      </a>
      <a class="nav-item" data-nav="settings">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
        Settings
      </a>
      <div class="nav-footer">
        <div class="nav-user">
          <div class="nav-user-avatar">Q</div>
          <div class="nav-user-info">
            <span class="nav-user-name">开发者</span>
            <span class="nav-user-role">系统管理员</span>
          </div>
        </div>
      </div>
    `;

    // ---- Main Workspace ----
    domMain.innerHTML = `
      <!-- Welcome Banner -->
      <div class="welcome-banner glass-card animate-fade-in" id="welcome-banner">
        <div class="welcome-greeting" id="welcome-greeting">早上好，开发者 ☀️</div>
        <div class="welcome-subtitle">你的AI团队正在工作中 · 系统运行正常</div>
        <div class="welcome-stats" id="welcome-stats">
          <div class="welcome-stat">
            <div class="welcome-stat-icon tasks">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
            </div>
            <div class="welcome-stat-info">
              <span class="welcome-stat-value" id="ws-tasks">28</span>
              <span class="welcome-stat-label">今日完成任务</span>
            </div>
          </div>
          <div class="welcome-stat">
            <div class="welcome-stat-icon agents">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
            </div>
            <div class="welcome-stat-info">
              <span class="welcome-stat-value" id="ws-agents">12</span>
              <span class="welcome-stat-label">运行中 Agent</span>
            </div>
          </div>
          <div class="welcome-stat">
            <div class="welcome-stat-icon efficiency">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg>
            </div>
            <div class="welcome-stat-info">
              <span class="welcome-stat-value" id="ws-efficiency">96<span style="font-size:16px;font-weight:500">%</span></span>
              <span class="welcome-stat-label">系统效率</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Workflow Mini-Map -->
      <div class="workflow-card glass-card animate-fade-in" id="workflow-card" style="animation-delay:100ms">
        <div class="workflow-card-header">
          <span class="workflow-card-title">⚡ 当前工作流</span>
          <span class="workflow-card-badge" id="workflow-badge">就绪</span>
        </div>
        <div class="workflow-map" id="workflow-map">
          ${renderWorkflowNodes()}
        </div>
        <div style="margin-top:12px;display:flex;gap:8px;justify-content:flex-end">
          <button class="btn btn-secondary btn-sm" id="btn-open-workflow" style="font-size:11px;padding:6px 14px">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
            打开工作流
          </button>
          <button class="btn btn-primary btn-sm" id="btn-run-workflow" style="font-size:11px;padding:6px 14px" disabled>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="5 3 19 12 5 21 5 3"/></svg>
            运行
          </button>
        </div>
      </div>

      <!-- System Health -->
      <div class="health-card glass-card animate-fade-in" id="health-card" style="animation-delay:200ms">
        <div class="health-card-header">📊 系统状态监控</div>
        <div class="health-metrics">
          ${renderHealthMetrics()}
        </div>
      </div>
    `;

    // ---- AI Crew Panel ----
    domCrew.innerHTML = `
      <div class="crew-header">
        <span class="crew-header-title">👥 AI Crew</span>
        <span class="crew-header-count">
          <span class="dot"></span>
          <span id="crew-online-count">22</span> Online
        </span>
      </div>
      <div class="crew-list stagger-children" id="crew-list">
        <!-- Agent cards rendered by loadAgentRoster() -->
      </div>
    `;

    // ---- Runtime Monitor ----
    domMonitor.innerHTML = `
      <div class="monitor-panel glass-card" style="flex:1.5">
        <div class="monitor-panel-header">📋 运行日志</div>
        <div class="monitor-panel-body" id="log-body">
          <div class="monitor-empty">
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
            <p>等待系统事件...</p>
          </div>
        </div>
      </div>
      <div class="monitor-panel glass-card" style="flex:1">
        <div class="monitor-panel-header">🖥 系统资源</div>
        <div class="monitor-panel-body">
          <div class="resource-list" id="resource-list">
            ${renderResourceBars()}
          </div>
        </div>
      </div>
      <div class="monitor-panel glass-card" style="flex:1">
        <div class="monitor-panel-header">📜 执行历史</div>
        <div class="monitor-panel-body">
          <div class="history-list" id="history-list">
            <div class="monitor-empty" style="min-height:80px">
              <p style="font-size:10px">暂无执行记录</p>
            </div>
          </div>
        </div>
      </div>
    `;

    // Cache frequently accessed elements
    domCrewList = $('#crew-list');
    domLogBody = $('#log-body');
    domGreeting = $('#dynamic-greeting');
    domWorkflowMap = $('#workflow-map');
    domWelcomeStats = $('#welcome-stats');
  }

  // ==================== SVG ICONS ====================

  function agentIconSVG(iconName) {
    const icons = {
      star: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
      clipboard: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1" ry="1"/></svg>',
      blueprint: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>',
      shield: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
      palette: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="13.5" cy="6.5" r="1"/><circle cx="17.5" cy="10.5" r="1"/><circle cx="8.5" cy="7.5" r="1"/><circle cx="6.5" cy="12.5" r="1"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.8-.13 2.6-.4C16.8 20.8 18 19 18 16.5c0-1.3-.6-2.3-1.5-3 .6 0 1.3-.1 2-.3C21.3 12.2 22 10.2 22 8 22 4.7 17.5 2 12 2z"/></svg>',
      crosshair: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="22" y1="12" x2="18" y2="12"/><line x1="6" y1="12" x2="2" y2="12"/><line x1="12" y1="6" x2="12" y2="2"/><line x1="12" y1="22" x2="12" y2="18"/></svg>',
      scaffold: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>',
      database: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></svg>',
      container: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>',
      'package-check': '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16.5 9.4L7.55 4.24"/><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>',
      server: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="8" rx="2" ry="2"/><rect x="2" y="14" width="20" height="8" rx="2" ry="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/></svg>',
      layout: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="21" x2="9" y2="9"/></svg>',
      'file-check': '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><polyline points="9 15 11 17 15 13"/></svg>',
      lock: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
      'search-code': '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="8" y1="11" x2="14" y2="11"/></svg>',
      'test-tube': '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><line x1="10" y1="13" x2="14" y2="13"/></svg>',
      'play-circle': '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polygon points="10 8 16 12 10 16 10 8"/></svg>',
      gauge: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z"/><path d="M12 18a6 6 0 0 0 6-6h-6V6"/></svg>',
      eye: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>',
      accessibility: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M8 8h8"/></svg>',
      globe: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>',
      gavel: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 13l-7.5 7.5c-.83.83-2.17.83-3 0 0 0 0 0 0 0a2.12 2.12 0 0 1 0-3L11 10"/><path d="M16 16l6-6"/><path d="M8 8l6-6"/><path d="M9 7l8 8"/><path d="M21 11l-3-3"/></svg>'
    };
    return icons[iconName] || icons.star;
  }

  // ==================== AI ASSISTANT SVG ====================
  function aiAssistantSVG() {
    return `
    <svg viewBox="0 0 52 52" fill="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="hairGrad" cx="50%" cy="30%">
          <stop offset="0%" stop-color="#B8A0FF"/>
          <stop offset="60%" stop-color="#8B7CFF"/>
          <stop offset="100%" stop-color="#6B5FDE"/>
        </radialGradient>
        <radialGradient id="skinGrad" cx="50%" cy="50%">
          <stop offset="0%" stop-color="#FFF0E8"/>
          <stop offset="100%" stop-color="#F5D5C8"/>
        </radialGradient>
        <linearGradient id="suitGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#F8FAFF"/>
          <stop offset="50%" stop-color="#EDE8FF"/>
          <stop offset="100%" stop-color="#E0D8FF"/>
        </linearGradient>
        <filter id="glow">
          <feGaussianBlur stdDeviation="1" result="blur"/>
          <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
        </filter>
      </defs>
      <!-- Hair back -->
      <ellipse cx="26" cy="14" rx="17" ry="14" fill="url(#hairGrad)"/>
      <!-- Hair sides -->
      <path d="M9 18c0 0 2-12 10-14l2 16c-4 0-12-2-12-2z" fill="url(#hairGrad)"/>
      <path d="M43 18c0 0-2-12-10-14l-2 16c4 0 12-2 12-2z" fill="url(#hairGrad)"/>
      <!-- Neck -->
      <rect x="21" y="34" width="10" height="6" rx="2" fill="url(#skinGrad)"/>
      <!-- Face -->
      <ellipse cx="26" cy="18" rx="11" ry="11" fill="url(#skinGrad)"/>
      <!-- Eyes -->
      <ellipse cx="21" cy="17" rx="2.5" ry="3" fill="#1A1530"/>
      <ellipse cx="31" cy="17" rx="2.5" ry="3" fill="#1A1530"/>
      <circle cx="22" cy="16" r="1" fill="white"/>
      <circle cx="32" cy="16" r="1" fill="white"/>
      <!-- Eyebrows -->
      <path d="M17 13c1.5-1 4-1.2 5.5 0" stroke="#6B5FDE" stroke-width="1" stroke-linecap="round" fill="none"/>
      <path d="M35 13c-1.5-1-4-1.2-5.5 0" stroke="#6B5FDE" stroke-width="1" stroke-linecap="round" fill="none"/>
      <!-- Mouth (small smile) -->
      <path d="M23 24c1.5 1.5 4.5 1.5 6 0" stroke="#D09080" stroke-width="0.8" stroke-linecap="round" fill="none"/>
      <!-- Blush -->
      <ellipse cx="18" cy="21" rx="3" ry="1.5" fill="rgba(255,159,216,0.25)"/>
      <ellipse cx="34" cy="21" rx="3" ry="1.5" fill="rgba(255,159,216,0.25)"/>
      <!-- Hair bangs -->
      <path d="M15 18c0-3 2-7 4-9 1-1 3-1.5 7-1.5s6 .5 7 1.5c2 2 4 6 4 9" fill="url(#hairGrad)"/>
      <path d="M15 18c3-2 8-3 11-3s8 1 11 3" fill="url(#hairGrad)" opacity="0.7"/>
      <!-- Tech visor / headset -->
      <path d="M13 16c0-1 3-2 6-2h14c3 0 6 1 6 2" stroke="#6FD8FF" stroke-width="1.5" fill="none" opacity="0.8"/>
      <circle cx="13" cy="16" r="1.5" fill="#6FD8FF" filter="url(#glow)"/>
      <circle cx="39" cy="16" r="1.5" fill="#6FD8FF" filter="url(#glow)"/>
      <!-- Torso / Tech Suit -->
      <path d="M18 40c0-4 2-8 8-8s8 4 8 8v6c0 2-1.5 4-8 4s-8-2-8-4v-6z" fill="url(#suitGrad)" stroke="rgba(139,124,255,0.2)" stroke-width="0.5"/>
      <!-- Suit collar -->
      <path d="M20 32l6 6 6-6" stroke="rgba(139,124,255,0.4)" stroke-width="1" fill="none"/>
      <!-- Suit tech details -->
      <line x1="22" y1="38" x2="30" y2="38" stroke="#8B7CFF" stroke-width="0.5" opacity="0.4"/>
      <circle cx="26" cy="42" r="1.2" fill="#6FD8FF" opacity="0.5"/>
      <!-- Floating particle accents -->
      <circle cx="8" cy="10" r="0.8" fill="#FF9FD8" opacity="0.5">
        <animate attributeName="cy" values="10;8;10" dur="3s" repeatCount="indefinite"/>
        <animate attributeName="opacity" values="0.5;0.2;0.5" dur="3s" repeatCount="indefinite"/>
      </circle>
      <circle cx="44" cy="8" r="0.6" fill="#6FD8FF" opacity="0.4">
        <animate attributeName="cy" values="8;6;8" dur="2.5s" repeatCount="indefinite"/>
        <animate attributeName="opacity" values="0.4;0.15;0.4" dur="2.5s" repeatCount="indefinite"/>
      </circle>
      <circle cx="6" cy="22" r="0.5" fill="#7FFFD4" opacity="0.3">
        <animate attributeName="cy" values="22;20;22" dur="4s" repeatCount="indefinite"/>
      </circle>
    </svg>`;
  }

  // ==================== RENDER: Agent Roster ====================
  async function loadAgentRoster() {
    if (!domCrewList) return;

    // Try loading from live registry via IPC
    if (window.api && window.api.getAgents) {
      try {
        const agents = await window.api.getAgents();
        if (agents && agents.length > 0) {
          AGENT_DEFINITIONS = agents;
          // Update crew online count
          const countEl = document.getElementById('crew-online-count');
          if (countEl) countEl.textContent = agents.length;
          // Update header stats
          updateStat('stat-agents', agents.length);
          updateStat('ws-agents', agents.length);
        }
      } catch (e) {
        console.warn('Failed to load agents via IPC, using fallback:', e.message);
        AGENT_DEFINITIONS = AGENT_FALLBACK;
      }
    } else {
      // Browser preview mode — use fallback
      AGENT_DEFINITIONS = AGENT_FALLBACK;
    }

    renderAgentCards();
  }

  function renderAgentCards() {
    if (!domCrewList) return;

    if (AGENT_DEFINITIONS.length === 0) {
      domCrewList.innerHTML = `
        <div class="crew-empty">
          <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>
          <p>Agent 注册表为空<br>请在 orchestration-runtime/agents/ 目录配置 Agent</p>
        </div>
      `;
      return;
    }

    const html = AGENT_DEFINITIONS.map((agent, i) => {
      const typeCfg = TYPE_CONFIG[agent.type] || TYPE_CONFIG.builder;
      const status = agentStates[agent.id] || { status: 'online' };
      const statusClass = status.status === 'running' ? 'busy' :
                          status.status === 'success' ? 'online' : 'online';
      const displayName = agent.displayName || agent.name || agent.id;
      const title = agent.title || typeCfg.label;

      return `
        <div class="agent-card" data-agent="${agent.id}" style="animation-delay:${i * 15}ms" onclick="window._dashboard.openAgentDetail('${agent.id}')">
          <div class="agent-avatar ${typeCfg.class}">
            ${agentIconSVG(agent.icon || 'star')}
            <div class="agent-avatar-status ${statusClass}"></div>
          </div>
          <div class="agent-info">
            <span class="agent-name">${escHtml(displayName)}</span>
            <span class="agent-role">${escHtml(title)} · ${typeCfg.label}</span>
            <span class="agent-level">Lv.${agent.level || 1}</span>
          </div>
          <div class="agent-progress">
            <div class="agent-progress-bar">
              <div class="agent-progress-fill" style="width:${status.status === 'running' ? 72 : status.status === 'success' ? 100 : 0}%"></div>
            </div>
            <span class="agent-progress-text">${status.status === 'running' ? '72%' : status.status === 'success' ? 'DONE' : 'IDLE'}</span>
          </div>
        </div>
      `;
    }).join('');

    domCrewList.innerHTML = html;
  }

  function updateAgentCard(agentId, status) {
    const card = document.querySelector(`.agent-card[data-agent="${agentId}"]`);
    if (!card) return;

    const statusDot = card.querySelector('.agent-avatar-status');
    const progressFill = card.querySelector('.agent-progress-fill');
    const progressText = card.querySelector('.agent-progress-text');

    if (status.status === 'running') {
      card.classList.add('running');
      card.classList.remove('success');
      if (statusDot) { statusDot.className = 'agent-avatar-status busy'; }
      if (progressFill) { progressFill.style.width = '72%'; }
      if (progressText) { progressText.textContent = '72%'; }
    } else if (status.status === 'success') {
      card.classList.add('success');
      card.classList.remove('running');
      if (statusDot) { statusDot.className = 'agent-avatar-status online'; }
      if (progressFill) { progressFill.style.width = '100%'; progressFill.style.background = 'var(--mint-status)'; }
      if (progressText) { progressText.textContent = 'DONE'; }
      spawnParticles(card);
    } else if (status.status === 'failed') {
      card.classList.remove('running', 'success');
      if (statusDot) { statusDot.className = 'agent-avatar-status idle'; }
      if (progressFill) { progressFill.style.width = '0%'; progressFill.style.background = 'var(--color-error)'; }
      if (progressText) { progressText.textContent = 'ERR'; }
    }
  }

  // ==================== RENDER: Workflow Nodes ====================
  function renderWorkflowNodes() {
    const phases = getPhaseDefinitions();
    return phases.map((phase, i) => {
      const state = phaseStates[phase.id] || { status: 'waiting' };
      const phaseIcon = phase.icon;
      return `
        <div class="workflow-node-wrapper">
          <div class="workflow-node ${state.status}">
            ${phaseIconSVG(phaseIcon, state.status === 'active' ? '#8B7CFF' : state.status === 'done' ? '#1A8A5A' : '#9089AC')}
          </div>
          <span class="workflow-node-label">${phase.name}</span>
        </div>
      `;
    }).join('');
  }

  function phaseIconSVG(icon, color) {
    const icons = {
      clipboard: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="COLOR" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1" ry="1"/></svg>',
      scaffold: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="COLOR" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>',
      server: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="COLOR" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="8" rx="2" ry="2"/><rect x="2" y="14" width="20" height="8" rx="2" ry="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/></svg>',
      'search-code': '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="COLOR" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="8" y1="11" x2="14" y2="11"/></svg>',
      'test-tube': '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="COLOR" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><line x1="10" y1="13" x2="14" y2="13"/></svg>',
      gavel: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="COLOR" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 13l-7.5 7.5c-.83.83-2.17.83-3 0 0 0 0 0 0 0a2.12 2.12 0 0 1 0-3L11 10"/><path d="M16 16l6-6"/><path d="M8 8l6-6"/><path d="M9 7l8 8"/><path d="M21 11l-3-3"/></svg>'
    };
    return (icons[icon] || icons.clipboard).replace(/COLOR/g, color);
  }

  function updateWorkflowPhase(phaseId, status) {
    phaseStates[phaseId] = phaseStates[phaseId] || { status: 'waiting', completedSteps: 0, totalSteps: 0 };
    phaseStates[phaseId].status = status;
    if (domWorkflowMap) {
      domWorkflowMap.innerHTML = renderWorkflowNodes();
    }
  }

  // ==================== RENDER: System Health ====================
  function renderHealthMetrics() {
    const metrics = [
      { label: 'CPU', value: '45%', percent: 45, cls: 'cpu' },
      { label: 'Memory', value: '62%', percent: 62, cls: 'memory' },
      { label: 'Token', value: '3.2K', percent: 78, cls: 'token' },
      { label: 'Agent Load', value: '12/22', percent: 55, cls: 'agent-load' }
    ];
    return metrics.map(m => `
      <div class="health-metric">
        <div class="health-metric-header">
          <span class="health-metric-label">${m.label}</span>
          <span class="health-metric-value">${m.value}</span>
        </div>
        <div class="health-bar">
          <div class="health-bar-fill ${m.cls}" style="width:${m.percent}%"></div>
        </div>
      </div>
    `).join('');
  }

  function renderResourceBars() {
    const resources = [
      { name: 'CPU 使用率', value: '45%', percent: 45, color: 'var(--lavender)' },
      { name: '内存占用',   value: '3.8 GB', percent: 62, color: 'var(--cyber-blue)' },
      { name: 'Token 消耗', value: '3,200', percent: 78, color: 'var(--pink-accent)' },
      { name: '磁盘 I/O',   value: '12 MB/s', percent: 28, color: 'var(--mint-status)' }
    ];
    return resources.map(r => `
      <div class="resource-item">
        <div class="resource-item-header">
          <span class="resource-item-name">${r.name}</span>
          <span class="resource-item-value">${r.value}</span>
        </div>
        <div class="resource-bar">
          <div class="resource-bar-fill" style="width:${r.percent}%;background:${r.color}"></div>
        </div>
      </div>
    `).join('');
  }

  // ==================== GREETING ====================
  function updateGreeting() {
    const hour = new Date().getHours();
    let greeting, emoji;
    if (hour < 12)      { greeting = '早上好'; emoji = '☀️'; }
    else if (hour < 14) { greeting = '中午好'; emoji = '🌤'; }
    else if (hour < 18) { greeting = '下午好'; emoji = '⛅'; }
    else                { greeting = '晚上好'; emoji = '🌙'; }

    const greetEl = $('#welcome-greeting');
    const dynEl = $('#dynamic-greeting');
    if (greetEl) greetEl.innerHTML = `${greeting}，<span class="greeting-accent">开发者</span> ${emoji}`;
    if (dynEl) dynEl.textContent = `${greeting}，开发者`;
  }

  // ==================== SYSTEM STATS SIMULATION ====================
  function renderSystemStats() {
    // Random subtle variations to feel alive
    const tasks = 28 + Math.floor(Math.random() * 3);
    const agents = 12 + Math.floor(Math.random() * 5);
    const efficiency = 94 + Math.floor(Math.random() * 5);
    updateStat('stat-tasks', tasks);
    updateStat('stat-agents', agents);
    updateStat('stat-efficiency', efficiency + '%');
    updateStat('ws-tasks', tasks);
    updateStat('ws-agents', agents);
    updateStat('ws-efficiency', efficiency + '%');
  }

  function startRuntimeStatsPoller() {
    // Poll runtime:stats while running, fall back to no-op
    if (!window.api || !window.api.getRuntimeStats) return;

    systemStatsInterval = setInterval(async () => {
      try {
        const stats = await window.api.getRuntimeStats();
        if (stats && stats.running) {
          // Update header stats with real data
          updateStat('stat-tasks', stats.completedSteps);
          updateStat('ws-tasks', stats.completedSteps);
          updateStat('stat-agents', stats.activeAgents);
          updateStat('ws-agents', stats.activeAgents);
          updateStat('stat-efficiency', stats.efficiency + '%');
          updateStat('ws-efficiency', stats.efficiency + '%');

          // Update health bars with real data
          const tokenBar = document.querySelector('.health-bar-fill.token');
          const agentBar = document.querySelector('.health-bar-fill.agent-load');
          if (tokenBar) tokenBar.style.width = Math.min(stats.totalTokensUsed / 100, 100) + '%';
          if (agentBar) agentBar.style.width = Math.round((stats.completedSteps / Math.max(stats.totalSteps, 1)) * 100) + '%';

          // Update resource panel
          const tokenResource = document.querySelector('.resource-item:nth-child(3) .resource-item-value');
          if (tokenResource) tokenResource.textContent = stats.totalTokensUsed.toLocaleString();
        }
      } catch (_) { /* ignore polling errors */ }
    }, 2000);
  }

  // Legacy no-op — kept for compatibility
  function startSystemStatsSimulation() {
    startRuntimeStatsPoller();
  }

  // Load run history from ExecutionStore
  function loadRunHistory() {
    if (!window.api || !window.api.getRuns) return;
    window.api.getRuns(10).then(runs => {
      if (!runs || runs.length === 0) return;
      renderRunHistory(runs);
    }).catch(() => {});
  }

  function renderRunHistory(runs) {
    const list = document.getElementById('history-list');
    if (!list) return;
    list.innerHTML = runs.slice(0, 10).map(r => `
      <div class="history-item">
        <div class="history-status ${r.status === 'SUCCESS' ? 'success' : r.status === 'FAILED' ? 'failed' : 'running'}"></div>
        <span class="history-name">${escHtml(r.workflow_name || 'Unknown')}</span>
        <span class="history-time">${r.created_at ? new Date(r.created_at).toLocaleString('zh-CN') : ''}</span>
      </div>
    `).join('');
  }

  function updateStat(id, value) {
    const el = document.getElementById(id);
    if (el) {
      // Only update if different to avoid flicker
      const current = el.textContent.replace('%', '');
      if (String(value) !== current) {
        el.textContent = value;
        el.style.transform = 'scale(1.08)';
        setTimeout(() => { el.style.transition = 'transform 200ms ease'; el.style.transform = 'scale(1)'; }, 100);
      }
    }
  }

  // ==================== PARTICLE EFFECTS ====================
  function spawnParticles(element) {
    const rect = element.getBoundingClientRect();
    const burst = document.createElement('div');
    burst.className = 'particle-burst';
    burst.style.left = rect.left + rect.width / 2 + 'px';
    burst.style.top = rect.top + rect.height / 2 + 'px';

    const directions = [
      { x: -20, y: -15 }, { x: 15, y: -20 }, { x: -10, y: 10 },
      { x: 18, y: 8 }, { x: -25, y: 0 }, { x: 22, y: -8 },
      { x: -5, y: -25 }, { x: 8, y: 15 }
    ];

    directions.forEach((dir, i) => {
      const particle = document.createElement('div');
      particle.className = 'particle';
      particle.style.left = '0px';
      particle.style.top = '0px';
      particle.style.setProperty('--dx', dir.x + 'px');
      particle.style.setProperty('--dy', dir.y + 'px');
      particle.style.animation = `particle-up ${400 + i * 50}ms ease-out forwards`;
      particle.style.animationDelay = i * 15 + 'ms';
      burst.appendChild(particle);
    });

    document.body.appendChild(burst);
    setTimeout(() => burst.remove(), 800);
  }

  // ==================== LOG STREAM ====================
  function addLog(type, msg) {
    if (!domLogBody) return;

    // Clear empty state on first log
    const empty = domLogBody.querySelector('.monitor-empty');
    if (empty) empty.remove();

    const ts = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    const cssClass = {
      'step-start': 'log-info',
      'step-done': 'log-success',
      'step-fail': 'log-error',
      'phase': 'log-phase',
      'error': 'log-error',
      'success': 'log-success',
      'info': 'log-info',
      'warn': 'log-warning'
    }[type] || 'log-info';

    const line = document.createElement('div');
    line.className = `log-line ${cssClass}`;
    line.innerHTML = `<span class="log-ts">${ts}</span><span class="log-msg">${escHtml(msg)}</span>`;
    domLogBody.appendChild(line);

    // Keep only last 100 lines
    while (domLogBody.children.length > 100) {
      domLogBody.firstChild.remove();
    }

    // Auto-scroll
    domLogBody.scrollTop = domLogBody.scrollHeight;
  }

  function escHtml(s) {
    const d = document.createElement('div');
    d.textContent = s;
    return d.innerHTML;
  }

  // ==================== NAVIGATION ====================
  function bindNavigation() {
    domNav.addEventListener('click', (e) => {
      const item = e.target.closest('.nav-item');
      if (!item) return;

      $$('.nav-item').forEach(el => el.classList.remove('active'));
      item.classList.add('active');

      // Future: switch views
      const nav = item.dataset.nav;
      if (nav === 'agents') {
        // Scroll crew panel to top
        if (domCrewList) domCrewList.scrollTop = 0;
      }
    });
  }

  // ==================== ACTIONS ====================
  function bindActions() {
    // Open workflow button
    const btnOpen = $('#btn-open-workflow');
    if (btnOpen) {
      btnOpen.addEventListener('click', () => selectWorkflow());
    }

    // Run workflow button
    const btnRun = $('#btn-run-workflow');
    if (btnRun) {
      btnRun.addEventListener('click', () => runWorkflow());
    }

    // Stop button — abort running workflow
    const btnStop = document.getElementById('btn-stop-workflow');
    if (!btnStop) {
      // Inject stop button into header actions if not present
      const headerActions = document.querySelector('.header-actions');
      if (headerActions) {
        const stopBtn = document.createElement('button');
        stopBtn.id = 'btn-stop-workflow';
        stopBtn.className = 'btn btn-danger';
        stopBtn.style.cssText = 'display:none;font-size:11px;padding:6px 14px';
        stopBtn.innerHTML = '⏹ 停止';
        stopBtn.addEventListener('click', () => stopWorkflow());
        headerActions.insertBefore(stopBtn, headerActions.firstChild);
      }
    } else {
      btnStop.addEventListener('click', () => stopWorkflow());
    }

    // New project button
    const btnNew = $('#btn-new-project');
    if (btnNew) {
      btnNew.addEventListener('click', () => {
        addLog('info', '✨ 新建项目功能即将开放');
      });
    }
  }

  async function stopWorkflow() {
    if (!window.api || !window.api.stopWorkflow) {
      addLog('warn', '⚠️ IPC bridge not available');
      return;
    }
    try {
      const result = await window.api.stopWorkflow();
      if (result.stopped) {
        addLog('phase', '⏹ 工作流已停止');
        isRunning = false;
        updateRunState();
      }
    } catch (e) {
      addLog('error', `停止失败: ${e.message}`);
    }
  }

  async function selectWorkflow() {
    if (!window.api || !window.api.selectWorkflow) {
      addLog('warn', '⚠️ IPC bridge not available (browser mode)');
      return;
    }

    try {
      const wf = await window.api.selectWorkflow();
      if (!wf) return;
      if (wf.error) {
        addLog('error', `解析失败: ${wf.error}`);
        return;
      }

      currentWorkflow = wf;
      addLog('success', `已加载: ${wf.name} (${wf.totalPhases}阶段, ${wf.totalSteps}步骤)`);

      // Update workflow badge
      const badge = $('#workflow-badge');
      if (badge) { badge.textContent = wf.name; badge.style.background = 'rgba(127,255,212,0.12)'; badge.style.color = '#1A8A5A'; }

      // Enable run button
      const btnRun = $('#btn-run-workflow');
      if (btnRun) btnRun.disabled = false;

      // Reset phase states
      phaseStates = {};
      wf.phases.forEach((p, i) => {
        const phaseId = `phase-${i + 1}`;
        phaseStates[phaseId] = { status: 'waiting', completedSteps: 0, totalSteps: p.stepCount || p.steps?.length || 1 };
      });
      if (domWorkflowMap) domWorkflowMap.innerHTML = renderWorkflowNodes();

    } catch (err) {
      addLog('error', `操作失败: ${err.message}`);
    }
  }

  async function runWorkflow() {
    if (!currentWorkflow) return;
    if (!window.api || !window.api.runWorkflow) {
      addLog('warn', '⚠️ IPC bridge not available (browser mode)');
      simulateRun();
      return;
    }

    isRunning = true;
    startTime = Date.now();
    agentStates = {};
    logLines = [];
    updateRunState();

    // Clear log
    if (domLogBody) domLogBody.innerHTML = '';

    addLog('phase', `▶ 开始执行: ${currentWorkflow.name}`);

    const inputs = {
      userRequest: 'Build a full-stack application per the workflow specification.',
      workspaceDir: '.',
      techPreference: 'React + Node.js'
    };

    try {
      const result = await window.api.runWorkflow(currentWorkflow.path, inputs);
      if (result.error) {
        addLog('error', `执行失败: ${result.error}`);
        isRunning = false;
        updateRunState();
        return;
      }
      addLog('success', `✅ 工作流完成: ${result.status}`);
      isRunning = false;
      updateRunState();

      // Update badge
      const badge = $('#workflow-badge');
      if (badge) { badge.textContent = '完成'; badge.style.background = 'rgba(127,255,212,0.12)'; badge.style.color = '#1A8A5A'; }

    } catch (err) {
      addLog('error', `执行异常: ${err.message}`);
      isRunning = false;
      updateRunState();
    }
  }

  // Simulated run for browser preview (when IPC not available)
  function simulateRun() {
    isRunning = true;
    startTime = Date.now();
    agentStates = {};
    logLines = [];
    updateRunState();

    if (domLogBody) domLogBody.innerHTML = '';
    addLog('phase', '▶ [模拟] 开始执行工作流');

    const simPhases = [
      { phase: 'phase-1', name: '需求与设计', agents: ['commander', 'requirements-analyst', 'system-architect', 'security-architect', 'ui-ux-designer'], delay: 500 },
      { phase: 'phase-2', name: '基础设施', agents: ['scaffold-engineer', 'database-engineer', 'devops-engineer', 'supply-chain-security-officer'], delay: 1200 },
      { phase: 'phase-3', name: '核心开发', agents: ['backend-engineer', 'frontend-engineer', 'api-contract-guardian', 'security-engineer'], delay: 2000 },
      { phase: 'phase-4', name: '质量保证', agents: ['unit-test-engineer', 'e2e-engineer', 'performance-engineer', 'ui-ux-reviewer', 'accessibility-engineer', 'i18n-engineer'], delay: 2800 },
      { phase: 'phase-5', name: '最终审核', agents: ['final-reviewer'], delay: 3500 }
    ];

    simPhases.forEach((simPhase) => {
      setTimeout(() => {
        updateWorkflowPhase(simPhase.phase, 'active');
        addLog('phase', `▸ 进入阶段: ${simPhase.name}`);

        simPhase.agents.forEach((agentId, ai) => {
          setTimeout(() => {
            agentStates[agentId] = { status: 'running', phaseId: simPhase.phase, startTime: Date.now() };
            updateAgentCard(agentId, { status: 'running' });
            const agent = AGENT_DEFINITIONS.find(a => a.id === agentId);
            addLog('step-start', `${agent ? agent.name : agentId} 开始执行`);

            setTimeout(() => {
              agentStates[agentId] = { status: 'success', durationMs: 800 + Math.random() * 2000 };
              updateAgentCard(agentId, { status: 'success' });
              addLog('step-done', `${agent ? agent.name : agentId} 完成 (${Math.floor(agentStates[agentId].durationMs)}ms)`);

              // Check if all agents in phase done
              const allDone = simPhase.agents.every(a => agentStates[a] && agentStates[a].status === 'success');
              if (allDone) {
                updateWorkflowPhase(simPhase.phase, 'done');
                addLog('success', `✅ 阶段完成: ${simPhase.name}`);
              }
            }, 800 + Math.random() * 1500);
          }, ai * 400);
        });
      }, simPhase.delay);
    });

    // Final completion
    setTimeout(() => {
      isRunning = false;
      updateRunState();
      addLog('success', '✅ [模拟] 全部工作流完成');
      const badge = $('#workflow-badge');
      if (badge) { badge.textContent = '完成'; badge.style.background = 'rgba(127,255,212,0.12)'; badge.style.color = '#1A8A5A'; }
    }, 5000);
  }

  function updateRunState() {
    const btnRun = $('#btn-run-workflow');
    const btnOpen = $('#btn-open-workflow');
    const btnStop = document.getElementById('btn-stop-workflow');
    if (btnRun) btnRun.disabled = isRunning || !currentWorkflow;
    if (btnOpen) btnOpen.disabled = isRunning;
    // Toggle stop button visibility
    if (btnStop) btnStop.style.display = isRunning ? '' : 'none';
  }

  // ==================== IPC EVENT WIRING ====================
  function wireIPCEvents() {
    if (!window.api || !window.api.on) {
      addLog('info', 'ℹ️ IPC bridge unavailable — running in preview mode');
      return;
    }

    window.api.on('step:started', (data) => {
      agentStates[data.agentId] = {
        status: 'running',
        phaseId: data.phaseId,
        stepId: data.stepId,
        startTime: Date.now()
      };
      updateAgentCard(data.agentId, { status: 'running' });
      const agent = AGENT_DEFINITIONS.find(a => a.id === data.agentId);
      addLog('step-start', `${agent ? agent.name : data.agentId} 开始执行`);
    });

    window.api.on('step:completed', (data) => {
      agentStates[data.agentId] = {
        status: 'success',
        durationMs: data.durationMs,
        tokenUsage: data.tokenUsage,
        output: data.output,
        phaseId: data.phaseId
      };
      updateAgentCard(data.agentId, { status: 'success' });

      // Update phase progress
      if (data.phaseId && phaseStates[data.phaseId]) {
        phaseStates[data.phaseId].completedSteps++;
        if (phaseStates[data.phaseId].completedSteps >= phaseStates[data.phaseId].totalSteps) {
          phaseStates[data.phaseId].status = 'done';
        }
      }

      const agent = AGENT_DEFINITIONS.find(a => a.id === data.agentId);
      addLog('step-done', `${agent ? agent.name : data.agentId} 完成 (${data.durationMs}ms, ${data.tokenUsage?.total || 0} tokens)`);

      if (domWorkflowMap) domWorkflowMap.innerHTML = renderWorkflowNodes();
    });

    window.api.on('step:failed', (data) => {
      agentStates[data.agentId] = { status: 'failed', error: data.error, phaseId: data.phaseId };
      updateAgentCard(data.agentId, { status: 'failed' });
      const agent = AGENT_DEFINITIONS.find(a => a.id === data.agentId);
      addLog('step-fail', `${agent ? agent.name : data.agentId} 失败: ${data.error}`);
    });

    window.api.on('phase:started', (data) => {
      updateWorkflowPhase(data.phaseId, 'active');
      addLog('phase', `▸ ${data.phaseName || data.phaseId} 阶段开始`);
    });

    window.api.on('phase:completed', (data) => {
      updateWorkflowPhase(data.phaseId, 'done');
      addLog('success', `✅ ${data.phaseName || data.phaseId} 阶段完成`);
    });

    window.api.on('phase:failed', (data) => {
      updateWorkflowPhase(data.phaseId, 'failed');
      addLog('error', `❌ ${data.phaseId} 阶段失败: ${data.error}`);
    });

    window.api.on('workflow:completed', (data) => {
      isRunning = false;
      updateRunState();
      addLog('success', `✅ 工作流完成: ${data.status}`);
    });

    window.api.on('workflow:failed', (data) => {
      isRunning = false;
      updateRunState();
      addLog('error', `❌ 工作流失败: ${data.error}`);
    });
  }

  // ==================== AGENT DETAIL PANEL ====================
  async function openAgentDetail(agentId) {
    // Try loading full details via IPC
    let agent = null;
    if (window.api && window.api.getAgentDetail) {
      try {
        agent = await window.api.getAgentDetail(agentId);
      } catch (e) { /* fall through to local lookup */ }
    }
    if (!agent) {
      agent = AGENT_DEFINITIONS.find(a => a.id === agentId);
    }
    if (!agent) return;

    const typeCfg = TYPE_CONFIG[agent.type] || TYPE_CONFIG.builder;
    const displayName = agent.displayName || agent.name || agent.id;

    // Remove existing detail panel
    const existing = document.getElementById('agent-detail-overlay');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = 'agent-detail-overlay';
    overlay.className = 'agent-detail-overlay';
    overlay.innerHTML = `
      <div class="agent-detail-panel glass-strong">
        <button class="agent-detail-close btn btn-ghost btn-icon" title="关闭">✕</button>
        <div class="agent-detail-header">
          <div class="agent-avatar ${typeCfg.class}" style="width:64px;height:64px;font-size:28px">
            ${agentIconSVG(agent.icon || 'star')}
          </div>
          <div class="agent-detail-title">
            <h3>${escHtml(displayName)}</h3>
            <span class="agent-detail-role">${escHtml(agent.title || typeCfg.label)} · ${typeCfg.label}型</span>
            <span class="agent-level">Lv.${agent.level || 1} · Phase: ${escHtml(agent.phase || 'N/A')}</span>
          </div>
        </div>
        <div class="agent-detail-body">
          <div class="agent-detail-section">
            <h4>模型配置</h4>
            <div class="agent-detail-grid">
              <div><span class="label">Model</span><span class="value">${escHtml(agent.model || 'default')}</span></div>
              <div><span class="label">Temperature</span><span class="value">${agent.temperature || '0.3'}</span></div>
              <div><span class="label">Max Tokens</span><span class="value">${agent.maxTokens || '8192'}</span></div>
              <div><span class="label">Provider</span><span class="value">${escHtml(agent.preferredProvider || 'anthropic-sdk')}</span></div>
            </div>
          </div>
          ${agent.keyDeliverables && agent.keyDeliverables.length > 0 ? `
          <div class="agent-detail-section">
            <h4>关键交付物</h4>
            <div class="agent-detail-tags">
              ${agent.keyDeliverables.map(d => `<span class="agent-detail-tag">${escHtml(d)}</span>`).join('')}
            </div>
          </div>
          ` : ''}
          ${agent.qualityGates && agent.qualityGates.length > 0 ? `
          <div class="agent-detail-section">
            <h4>质量标准</h4>
            <div class="agent-detail-tags">
              ${agent.qualityGates.map(g => `<span class="agent-detail-tag quality">${escHtml(g.metric)} ${g.operator} ${g.value}</span>`).join('')}
            </div>
          </div>
          ` : ''}
          ${agent.systemPromptExcerpt ? `
          <div class="agent-detail-section">
            <h4>System Prompt 预览</h4>
            <pre class="agent-detail-prompt">${escHtml(agent.systemPromptExcerpt)}...</pre>
          </div>
          ` : ''}
        </div>
      </div>
    `;

    // Close on overlay click or close button
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || e.target.closest('.agent-detail-close')) {
        overlay.remove();
      }
    });

    // Close on Escape
    const onKey = (e) => { if (e.key === 'Escape') { overlay.remove(); document.removeEventListener('keydown', onKey); } };
    document.addEventListener('keydown', onKey);

    document.body.appendChild(overlay);
    addLog('info', `👤 查看Agent详情: ${displayName}`);
  }

  // Expose for onclick handlers
  window._dashboard = { openAgentDetail };

  // ==================== CLEANUP ====================
  function cleanup() {
    if (systemStatsInterval) clearInterval(systemStatsInterval);
    if (elapsedInterval) clearInterval(elapsedInterval);
  }

  window.addEventListener('beforeunload', cleanup);

  // ==================== BOOT ====================
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
