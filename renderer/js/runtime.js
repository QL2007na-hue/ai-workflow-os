/**
 * AI Workflow Runtime — Execution Engine UI
 * Anime Futuristic AI Operating System
 * Agent Runtime · Live Stats · Workflow Map · IPC Events · Log Stream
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
    bindTaskInput();
    loadAgentRoster();
    loadWorkflowBrowser();
    loadRunHistory();
    updateGreeting();
    renderSystemStats();
    startRuntimeStatsPoller();
    wireIPCEvents();
    wireRuntimeState();

    // Workflow browser refresh button
    setTimeout(function () {
      var refreshBtn = document.getElementById('btn-refresh-workflows');
      if (refreshBtn) refreshBtn.addEventListener('click', loadWorkflowBrowser);
      // Run selected workflow button
      var runBtn = document.getElementById('btn-run-selected');
      if (runBtn) {
        runBtn.addEventListener('click', function () {
          if (currentWorkflowPath) runSelectedWorkflow();
          else addLog('warn', '⚠️ 请先在下方工作流库中选择一个工作流');
        });
      }
    }, 200);

    // Set default view
    domApp.classList.add('view-cockpit');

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
          <span class="greeting-sub">Runtime Engine · 你的AI团队已就绪</span>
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
          Runtime
          <small>Execution Engine</small>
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

    // ---- Main Workspace (Cockpit View — default homepage) ----
    domMain.innerHTML = renderCockpitMainHTML();

    // ---- AI Crew Panel ----
    domCrew.innerHTML = renderCrewPanelHTML();

    // ---- Runtime Monitor (Recent Outputs Strip in cockpit) ----
    domMonitor.innerHTML = renderMonitorPanelHTML();

    // Cache frequently accessed elements
    domCrewList = $('#crew-list');
    domLogBody = $('#log-body');
    domGreeting = $('#dynamic-greeting');
    domWorkflowMap = $('#workflow-map');
    domWelcomeStats = $('#welcome-stats');
  }

  // ==================== SVG ICONS ====================

  // agentIconSVG moved to renderer/js/icons.js — use window._icons.agentIconSVG()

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
            ${window._icons.agentIconSVG(agent.icon || 'star')}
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
            ${window._icons.phaseIconSVG(phaseIcon, state.status === 'active' ? '#8B7CFF' : state.status === 'done' ? '#1A8A5A' : '#9089AC')}
          </div>
          <span class="workflow-node-label">${phase.name}</span>
        </div>
      `;
    }).join('');
  }

  // phaseIconSVG moved to renderer/js/icons.js — use window._icons.phaseIconSVG()

  function updateWorkflowPhase(phaseId, status) {
    phaseStates[phaseId] = phaseStates[phaseId] || { status: 'waiting', completedSteps: 0, totalSteps: 0 };
    phaseStates[phaseId].status = status;
    if (domWorkflowMap) {
      domWorkflowMap.innerHTML = renderWorkflowNodes();
    }
  }

  // ==================== RENDER: System Health ====================
  function renderHealthMetrics() {
    // P1-2 fix: initial placeholders, updated by updateHealthMetrics() from runtime stats
    const metrics = [
      { label: 'CPU', value: '--', percent: 0, cls: 'cpu' },
      { label: 'Memory', value: '--', percent: 0, cls: 'memory' },
      { label: 'Token', value: '--', percent: 0, cls: 'token' },
      { label: 'Agent Load', value: '--', percent: 0, cls: 'agent-load' }
    ];
    return metrics.map(m => `
      <div class="health-metric">
        <div class="health-metric-header">
          <span class="health-metric-label">${m.label}</span>
          <span class="health-metric-value" id="health-val-${m.cls}">${m.value}</span>
        </div>
        <div class="health-bar">
          <div class="health-bar-fill ${m.cls}" id="health-bar-${m.cls}" style="width:${m.percent}%"></div>
        </div>
      </div>
    `).join('');
  }

  function updateHealthMetrics(stats) {
    // Update health bars from runtime stats (P1-2 fix)
    // stats: { totalSteps, completedSteps, failedSteps, activeAgents, totalTokensUsed, elapsedMs, efficiency }
    if (!stats) return;

    const totalSteps = stats.totalSteps || 1;
    const progressPct = Math.round((stats.completedSteps / Math.max(totalSteps, 1)) * 100);
    const agentLoadPct = Math.round((stats.activeAgents / Math.max(AGENT_DEFINITIONS.length, 1)) * 100);
    const tokenPct = Math.min(Math.round((stats.totalTokensUsed || 0) / 50), 100); // 5000 tokens = 100%

    setHealthMetric('cpu', Math.round((stats.elapsedMs || 0) / 1000) + 's', Math.min(progressPct, 100));
    setHealthMetric('memory', (stats.completedSteps || 0) + '/' + totalSteps, progressPct);
    setHealthMetric('token', (stats.totalTokensUsed || 0).toLocaleString(), tokenPct);
    setHealthMetric('agent-load', (stats.activeAgents || 0) + '/' + AGENT_DEFINITIONS.length, agentLoadPct);
  }

  function setHealthMetric(cls, value, percent) {
    const valEl = document.getElementById('health-val-' + cls);
    const barEl = document.getElementById('health-bar-' + cls);
    if (valEl) valEl.textContent = value;
    if (barEl) barEl.style.width = Math.max(0, Math.min(percent, 100)) + '%';
  }

  function renderResourceBars() {
    // P1-2 fix: initial placeholders, updated by updateResourceBars() from runtime stats
    const resources = [
      { name: 'CPU 使用率', value: '--', percent: 0, color: 'var(--lavender)', id: 'cpu' },
      { name: '内存占用',   value: '--', percent: 0, color: 'var(--cyber-blue)', id: 'memory' },
      { name: 'Token 消耗', value: '--', percent: 0, color: 'var(--pink-accent)', id: 'token' },
      { name: '进程内存',   value: '--', percent: 0, color: 'var(--mint-status)', id: 'disk' }
    ];
    return resources.map(r => `
      <div class="resource-item">
        <div class="resource-item-header">
          <span class="resource-item-name">${r.name}</span>
          <span class="resource-item-value" id="res-val-${r.id}">${r.value}</span>
        </div>
        <div class="resource-bar">
          <div class="resource-bar-fill" id="res-bar-${r.id}" style="width:${r.percent}%;background:${r.color}"></div>
        </div>
      </div>
    `).join('');
  }

  function updateResourceBars(stats) {
    if (!stats) return;
    const totalSteps = stats.totalSteps || 1;
    const progressPct = Math.round((stats.completedSteps / Math.max(totalSteps, 1)) * 100);
    setResourceMetric('cpu', progressPct + '%', progressPct);
    setResourceMetric('memory', (stats.activeAgents || 0) + ' agents', Math.round((stats.activeAgents / Math.max(AGENT_DEFINITIONS.length, 1)) * 100));
    setResourceMetric('token', (stats.totalTokensUsed || 0).toLocaleString(), Math.min(Math.round((stats.totalTokensUsed || 0) / 50), 100));
    setResourceMetric('disk', stats.elapsedMs ? Math.round(stats.elapsedMs / 1000) + 's' : '--', Math.min(progressPct, 100));
  }

  function setResourceMetric(id, value, percent) {
    const valEl = document.getElementById('res-val-' + id);
    const barEl = document.getElementById('res-bar-' + id);
    if (valEl) valEl.textContent = value;
    if (barEl) barEl.style.width = Math.max(0, Math.min(percent, 100)) + '%';
  }

  // ==================== VIEW SYSTEM (Phase 6) ====================

  function renderCockpitMainHTML() {
    return `
      <div class="task-input-bar glass-card animate-fade-in" id="task-input-bar">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--lavender)" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input type="text" id="task-prompt-input" placeholder="告诉AI你想完成什么… (例如: 帮我创建一个全栈SaaS应用)" autocomplete="off">
        <button class="btn btn-primary btn-generate" id="btn-generate-workflow" disabled>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
          生成工作流
        </button>
      </div>
      <div class="workflow-browser glass-card animate-fade-in" id="workflow-browser" style="animation-delay:40ms">
        <div class="workflow-browser-header">
          <span class="workflow-browser-title">📂 工作流库</span>
          <div class="workflow-browser-actions">
            <span class="workflow-browser-count" id="workflow-browser-count">0个工作流</span>
            <button class="btn btn-sm btn-ghost" id="btn-refresh-workflows" title="刷新工作流列表">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
            </button>
          </div>
        </div>
        <div class="workflow-browser-list" id="workflow-browser-list">
          <div class="monitor-empty">
            <p>正在加载工作流列表...</p>
          </div>
        </div>
      </div>
      <div class="cockpit-cards-row">
        <div class="phase-progress-card glass-card animate-fade-in" id="phase-progress-card" style="animation-delay:80ms;flex:1">
          <div class="phase-progress-card-header">📋 阶段进度 <span class="current-workflow-badge" id="current-workflow-name" style="display:none"></span></div>
          <div class="phase-progress-items" id="phase-progress-items">
            <div class="monitor-empty" style="min-height:60px">
              <p style="font-size:10px">选择工作流以查看阶段进度</p>
            </div>
          </div>
          <div class="workflow-actions-row" id="workflow-actions-row" style="display:none;margin-top:8px">
            <button class="btn btn-primary btn-sm" id="btn-run-selected">▶ 运行此工作流</button>
            <button class="btn btn-ghost btn-sm" id="btn-stop-selected" style="display:none">⏹ 停止</button>
          </div>
        </div>
        <div class="active-agents-card glass-card animate-fade-in" id="active-agents-card" style="animation-delay:160ms;flex:1">
          <div class="active-agents-card-header">
            ⚡ 活跃 Agent
            <span class="count-badge" id="active-agents-count">0/22</span>
          </div>
          <div class="active-agents-list" id="active-agents-list">
            <div class="active-agents-empty">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>
              <span>暂无活跃Agent<br>打开工作流并运行以激活AI团队</span>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderCrewPanelHTML() {
    return `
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
  }

  function renderMonitorPanelHTML() {
    return `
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
  }

  // ==================== MONITOR VIEW (Batch 3: Full Runtime Monitor) ====================

  function renderMonitorViewHTML() {
    return `
      <div class="monitor-view-layout">
        <!-- Runtime Status Card (top) -->
        <div class="monitor-status-card glass-card" id="monitor-status-card">
          <div class="monitor-status-header">
            <div class="monitor-status-title">
              <span class="monitor-status-icon">⚡</span>
              <span id="monitor-project-name">Runtime Engine Idle</span>
            </div>
            <span class="monitor-status-badge badge-idle" id="monitor-status-badge">IDLE</span>
          </div>
          <div class="monitor-status-body" id="monitor-status-body">
            <div class="monitor-status-grid">
              <div class="monitor-status-item">
                <span class="monitor-status-label">当前阶段</span>
                <span class="monitor-status-value" id="monitor-current-phase">--</span>
              </div>
              <div class="monitor-status-item">
                <span class="monitor-status-label">当前 Agent</span>
                <span class="monitor-status-value" id="monitor-current-agent">--</span>
              </div>
              <div class="monitor-status-item">
                <span class="monitor-status-label">已用时间</span>
                <span class="monitor-status-value" id="monitor-elapsed">00:00</span>
              </div>
              <div class="monitor-status-item">
                <span class="monitor-status-label">Token 消耗</span>
                <span class="monitor-status-value" id="monitor-tokens">0</span>
              </div>
              <div class="monitor-status-item">
                <span class="monitor-status-label">错误数</span>
                <span class="monitor-status-value" id="monitor-errors">0</span>
              </div>
              <div class="monitor-status-item">
                <span class="monitor-status-label">完成步骤</span>
                <span class="monitor-status-value" id="monitor-steps">0/0</span>
              </div>
            </div>
            <div class="monitor-progress-wrap">
              <div class="monitor-progress-bar">
                <div class="monitor-progress-fill" id="monitor-progress-fill" style="width:0%"></div>
              </div>
              <span class="monitor-progress-text" id="monitor-progress-text">0%</span>
            </div>
          </div>
        </div>

        <!-- Bottom row: Event Stream + System Resources -->
        <div class="monitor-bottom-row">
          <!-- Event Stream (left, larger) -->
          <div class="monitor-event-card glass-card" id="monitor-event-card">
            <div class="monitor-event-header">
              <span>📋 事件流</span>
              <span class="monitor-event-count" id="monitor-event-count">0 条</span>
            </div>
            <div class="monitor-event-body" id="event-stream">
              <div class="monitor-empty">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
                <p>等待 Runtime 事件...</p>
              </div>
            </div>
          </div>

          <!-- System Resources + History (right, smaller) -->
          <div class="monitor-side-col">
            <!-- System Resources -->
            <div class="monitor-resources-card glass-card" id="monitor-resources-card">
              <div class="monitor-event-header">🖥 系统资源</div>
              <div class="sys-resource-mini" id="sys-resource-mini">
                ${renderResourceMiniBars()}
              </div>
            </div>
            <!-- Run History -->
            <div class="monitor-history-card glass-card" id="monitor-history-card">
              <div class="monitor-event-header">📜 执行历史</div>
              <div class="history-list" id="history-list">
                <div class="monitor-empty" style="min-height:60px">
                  <p style="font-size:10px">暂无执行记录</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderResourceMiniBars() {
    return ['cpu','memory','token','disk'].map(function (id) {
      var labels = { cpu: 'CPU', memory: '系统内存', token: 'Token', disk: '进程内存' };
      return '<div class="sys-res-row">' +
        '<span class="sys-res-label">' + labels[id] + '</span>' +
        '<span class="sys-res-value" id="monitor-res-' + id + '">--</span>' +
      '</div>';
    }).join('');
  }

  function updateMonitorView(state) {
    if (!state) return;

    // Status card
    var projectEl = document.getElementById('monitor-project-name');
    var badgeEl = document.getElementById('monitor-status-badge');
    if (projectEl) projectEl.textContent = state.projectName || 'Runtime Engine Idle';
    if (badgeEl) {
      badgeEl.textContent = state.isRunning ? 'RUNNING' : 'IDLE';
      badgeEl.className = 'monitor-status-badge ' + (state.isRunning ? 'badge-running' : 'badge-idle');
    }

    // Status body — only show meaningful data when running
    var bodyEl = document.getElementById('monitor-status-body');
    if (bodyEl && !state.isRunning) {
      bodyEl.querySelector('.monitor-status-grid').innerHTML =
        '<div class="monitor-status-item"><span class="monitor-status-label">状态</span><span class="monitor-status-value">就绪</span></div>' +
        '<div class="monitor-status-item"><span class="monitor-status-label">Agent 总数</span><span class="monitor-status-value">' + (state.agentCounts ? state.agentCounts.total : 22) + '</span></div>' +
        '<div class="monitor-status-item"><span class="monitor-status-label">最近运行</span><span class="monitor-status-value">--</span></div>';
    }

    // Update fields
    setMonitorField('monitor-current-phase', state.isRunning ? getActivePhaseName(state) : '--');
    setMonitorField('monitor-current-agent', state.isRunning ? getActiveAgentName(state) : '--');
    setMonitorField('monitor-elapsed', state.isRunning ? formatElapsed(state.elapsedMs || 0) : '00:00');
    setMonitorField('monitor-tokens', (state.systemResources && state.systemResources.tokenUsed) ? state.systemResources.tokenUsed.toLocaleString() : '0');
    setMonitorField('monitor-errors', state.failedSteps || 0);
    setMonitorField('monitor-steps', (state.completedSteps || 0) + '/' + (state.totalSteps || 0));

    // Progress bar
    var progressFill = document.getElementById('monitor-progress-fill');
    var progressText = document.getElementById('monitor-progress-text');
    var pct = state.efficiency || 0;
    if (progressFill) progressFill.style.width = pct + '%';
    if (progressText) progressText.textContent = pct + '%';

    // Event stream
    updateMonitorEventStream(state.logStream || []);

    // System resources
    if (state.systemResources) {
      setMonitorRes('cpu', (state.systemResources.cpuPercent || 0) + '%');
      setMonitorRes('memory', (state.systemResources.memoryUsedGB || 0).toFixed(1) + ' / ' + (state.systemResources.memoryTotalGB || 16) + ' GB');
      setMonitorRes('token', (state.systemResources.tokenUsed || 0).toLocaleString());
      setMonitorRes('disk', (state.systemResources.processMemoryMB || Math.round(lastProcessMemoryMB || 0)) + ' MB');
    }
  }

  function setMonitorField(id, value) {
    var el = document.getElementById(id);
    if (el && el.textContent !== String(value)) el.textContent = value;
  }

  function setMonitorRes(id, value) {
    var el = document.getElementById('monitor-res-' + id);
    if (el) el.textContent = value;
  }

  function getActivePhaseName(state) {
    if (!state.phaseOrder) return '--';
    for (var i = 0; i < state.phaseOrder.length; i++) {
      var p = state.phases[state.phaseOrder[i]];
      if (p && p.status === 'active') return p.name;
    }
    return state.phaseOrder.length > 0 ? (state.phases[state.phaseOrder[0]] ? state.phases[state.phaseOrder[0]].name : '--') : '--';
  }

  function getActiveAgentName(state) {
    if (!state.activeAgents || state.activeAgents.length === 0) return '--';
    var running = state.activeAgents.filter(function (a) { return a.status === 'running'; });
    if (running.length > 0) return running[0].displayName;
    return state.activeAgents[0].displayName + ' (' + state.activeAgents.length + ' active)';
  }

  function formatElapsed(ms) {
    var s = Math.floor(ms / 1000);
    var m = Math.floor(s / 60);
    var h = Math.floor(m / 60);
    if (h > 0) return h + 'h ' + (m % 60).toString().padStart(2, '0') + 'm';
    return m.toString().padStart(2, '0') + ':' + (s % 60).toString().padStart(2, '0');
  }

  function updateMonitorEventStream(logStream) {
    var stream = document.getElementById('event-stream');
    if (!stream) return;
    var countEl = document.getElementById('monitor-event-count');
    if (countEl) countEl.textContent = logStream.length + ' 条';

    if (logStream.length === 0) {
      stream.innerHTML = '<div class="monitor-empty"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg><p>等待 Runtime 事件...</p></div>';
      return;
    }
    stream.innerHTML = logStream.slice(-50).reverse().map(function (entry) {
      var ts = entry.timestampMs ? new Date(entry.timestampMs).toLocaleTimeString('zh-CN', { hour12: false }) : '';
      var cls = entry.type === 'step-done' || entry.type === 'success' ? 'log-success' :
                entry.type === 'step-fail' || entry.type === 'error' ? 'log-error' :
                entry.type === 'phase' ? 'log-phase' : 'log-info';
      return '<div class="log-line ' + cls + '"><span class="log-ts">' + ts + '</span><span class="log-msg">' + escHtml(entry.message) + '</span></div>';
    }).join('');
    stream.scrollTop = 0;
  }

  function updateCockpitView(state) {
    if (!state) return;
    // Update phase progress list
    const phaseItems = document.getElementById('phase-progress-items');
    if (phaseItems && state.phaseOrder && state.phaseOrder.length > 0) {
      phaseItems.innerHTML = state.phaseOrder.map(phaseId => {
        const p = state.phases[phaseId] || { status: 'waiting', name: phaseId, completedSteps: 0, totalSteps: 1 };
        const pct = Math.round((p.completedSteps / Math.max(p.totalSteps, 1)) * 100);
        const statusClass = p.status === 'active' ? 'active' : p.status === 'done' ? 'done' : '';
        return '<div class="phase-progress-item">' +
          '<div class="phase-progress-icon ' + statusClass + '">' +
            window._icons.phaseIconSVG(phaseIconForKey(phaseId), statusClass === 'done' ? '#1A8A5A' : statusClass === 'active' ? '#8B7CFF' : '#9089AC') +
          '</div>' +
          '<div class="phase-progress-info">' +
            '<span class="phase-progress-name">' + escHtml(p.name) + '</span>' +
            '<span class="phase-progress-stats">' + p.completedSteps + '/' + p.totalSteps + ' 步骤</span>' +
            '<div class="phase-progress-bar-wrap"><div class="phase-progress-bar-fill ' + statusClass + '" style="width:' + pct + '%"></div></div>' +
          '</div>' +
        '</div>';
      }).join('');
    }

    // Update active agents list
    const agentsList = document.getElementById('active-agents-list');
    const agentsCount = document.getElementById('active-agents-count');
    if (agentsCount && state.agentCounts) {
      agentsCount.textContent = (state.activeAgents ? state.activeAgents.length : 0) + '/' + (state.agentCounts.total || 22);
    }
    if (agentsList && state.activeAgents) {
      if (state.activeAgents.length === 0) {
        agentsList.innerHTML = '<div class="active-agents-empty">' +
          '<svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>' +
          '<span>暂无活跃Agent<br>' + (state.isRunning ? '等待Agent启动...' : '打开工作流并运行以激活AI团队') + '</span></div>';
      } else {
        agentsList.innerHTML = state.activeAgents.map(function(a) {
          var typeCfg = TYPE_CONFIG[a.type] || TYPE_CONFIG.builder;
          var statusClass = a.status === 'running' ? 'working' : a.status === 'success' ? 'success' : 'failed';
          var statusText = a.status === 'running' ? '执行中' : a.status === 'success' ? '完成' : '失败';
          return '<div class="active-agent-mini-card">' +
            '<div class="agent-mini-avatar ' + typeCfg.class + '">' + window._icons.agentIconSVG(a.icon || 'star') + '</div>' +
            '<div class="agent-mini-info">' +
              '<span class="agent-mini-name">' + escHtml(a.displayName) + '</span>' +
              '<span class="agent-mini-task">' + escHtml(a.currentTask || typeCfg.label) + '</span>' +
            '</div>' +
            '<span class="agent-mini-status ' + statusClass + '">' + statusText + '</span>' +
          '</div>';
        }).join('');
      }
    }

    // Update recent outputs
    updateRecentOutputsStrip(state.recentOutputs || []);
  }

  function updateRecentOutputsStrip(outputs) {
    var monitorBody = document.querySelector('#app-monitor .monitor-panel:first-child .monitor-panel-body');
    if (!monitorBody) return;
    if (outputs.length === 0) {
      monitorBody.innerHTML = '<div class="recent-outputs-empty">暂无产出</div>';
      return;
    }
    monitorBody.innerHTML = '<div class="recent-outputs-strip">' +
      outputs.slice(-8).map(function(o) {
        return '<div class="recent-output-card">' +
          '<span class="recent-output-type ' + (o.type || 'json') + '">' + (o.type || 'JSON') + '</span>' +
          '<span class="recent-output-title">' + escHtml(o.title || '输出') + '</span>' +
          '<span class="recent-output-agent">' + escHtml(o.agentName || o.agentId) + '</span>' +
          '<span class="recent-output-time">' + (o.timestampMs ? new Date(o.timestampMs).toLocaleTimeString('zh-CN', {hour12: false}) : '') + '</span>' +
        '</div>';
      }).join('') +
    '</div>';
  }

  function switchView(viewName) {
    // #app-monitor is PERSISTENT — never cleared by view switching.
    // Only #app-main content changes per view.
    domApp.classList.remove('view-cockpit', 'view-agents', 'view-monitor');
    stopMonitorOSRefresh();

    switch (viewName) {
      case 'dashboard':
        domApp.classList.add('view-cockpit');
        domMain.innerHTML = renderCockpitMainHTML();
        bindTaskInput();
        if (window.__runtimeState) updateCockpitView(window.__runtimeState);
        break;
      case 'agents':
        domApp.classList.add('view-agents');
        renderAgentsLobby();
        break;
      case 'workflow':
        // Monitor view renders into #app-main, bottom strip stays untouched
        domApp.classList.add('view-monitor');
        domMain.innerHTML = renderMonitorViewHTML();
        domLogBody = document.querySelector('#event-stream');
        loadRunHistory();
        if (window.__runtimeState) {
          updateMonitorView(window.__runtimeState);
        } else {
          fetchAndApplyState();
        }
        startMonitorOSRefresh();
        break;
      case 'projects':
      case 'memory':
      case 'tools':
      case 'settings':
        domApp.classList.add('view-cockpit');
        domMain.innerHTML = renderPlaceholderView(viewName);
        break;
      default:
        domApp.classList.add('view-cockpit');
        domMain.innerHTML = renderCockpitMainHTML();
        bindTaskInput();
        break;
    }
  }

  function renderPlaceholderView(viewName) {
    var labels = { projects: '项目', memory: 'Memory', tools: 'Tools', settings: 'Settings' };
    var icons = { projects: '📁', memory: '🧠', tools: '🔧', settings: '⚙️' };
    var descs = {
      projects: '项目管理功能将在后续版本中开放。<br>你可以在这里管理多个AI工作流项目。',
      memory: 'Memory 持久化存储浏览功能将在后续版本中开放。<br>你可以在这里查看Agent的历史记忆和知识库。',
      tools: 'MCP 工具配置面板将在后续版本中开放。<br>你可以在这里管理Agent可用的外部工具。',
      settings: '系统设置面板将在后续版本中开放。<br>Provider配置、API Key、模型选择等。'
    };
    var label = labels[viewName] || viewName;
    var icon = icons[viewName] || '📄';
    var desc = descs[viewName] || '此功能正在开发中，敬请期待。';
    return '<div class="agents-lobby glass-card" style="display:flex;align-items:center;justify-content:center;flex:1">' +
      '<div class="monitor-empty" style="padding:48px">' +
        '<div style="font-size:48px;margin-bottom:12px">' + icon + '</div>' +
        '<h3 style="color:var(--text-primary);margin-bottom:8px;font-size:var(--fs-lg)">' + label + '</h3>' +
        '<p style="max-width:320px;line-height:1.6">' + desc + '</p>' +
      '</div>' +
    '</div>';
  }

  var PHASE_GROUPS = [
    { id: 'Cross-Phase',    name: '总指挥',            icon: 'star' },
    { id: 'Phase1-Design',  name: 'Phase 1 · 需求与设计', icon: 'clipboard' },
    { id: 'Phase2-Infra',   name: 'Phase 2 · 基础设施',  icon: 'scaffold' },
    { id: 'Phase3-Dev',     name: 'Phase 3 · 核心开发',  icon: 'server' },
    { id: 'Phase3.5-Review',name: 'Phase 3.5 · 代码审查',icon: 'search-code' },
    { id: 'Phase4-QA',      name: 'Phase 4 · 质量保证',  icon: 'test-tube' },
    { id: 'Phase5-Delivery',name: 'Phase 5 · 交付',      icon: 'gavel' }
  ];

  var lobbyFilter = { search: '', type: null };
  var monitorRefreshTimer = null;

  function fetchAndApplyState() {
    if (!window.api || !window.api.getRuntimeState) {
      // Fallback for preview mode
      window.__runtimeState = window.__runtimeState || {
        projectName: 'Runtime Engine', isRunning: false,
        systemResources: { cpuPercent: 0, memoryUsedGB: 0, processMemoryMB: 0, tokenUsed: 0 },
        agentCounts: { total: 22, active: 0, idle: 22 },
        phases: {}, phaseOrder: [], activeAgents: [], recentOutputs: [], logStream: [], runHistory: []
      };
      updateMonitorView(window.__runtimeState);
      return;
    }
    window.api.getRuntimeState().then(function (state) {
      if (state) {
        window.__runtimeState = state;
        updateMonitorView(state);
      }
    }).catch(function () {
      // Last resort fallback
      if (!window.__runtimeState) {
        window.__runtimeState = {
          projectName: 'Runtime Engine', isRunning: false,
          systemResources: { cpuPercent: 0, memoryUsedGB: 0, processMemoryMB: 0, tokenUsed: 0 },
          agentCounts: { total: 22 }, phases: {}, phaseOrder: [], activeAgents: [], recentOutputs: [], logStream: [], runHistory: []
        };
        updateMonitorView(window.__runtimeState);
      }
    });
  }

  function startMonitorOSRefresh() {
    stopMonitorOSRefresh();
    monitorRefreshTimer = setInterval(function () {
      if (!domApp.classList.contains('view-monitor')) {
        stopMonitorOSRefresh();
        return;
      }
      if (!window.api || !window.api.getRuntimeState) return;
      window.api.getRuntimeState().then(function (state) {
        if (state && state.systemResources && domApp.classList.contains('view-monitor')) {
          setMonitorRes('cpu', (state.systemResources.cpuPercent || 0) + '%');
          setMonitorRes('memory', (state.systemResources.memoryUsedGB || 0).toFixed(1) + ' / ' + (state.systemResources.memoryTotalGB || 16) + ' GB');
          setMonitorRes('token', (state.systemResources.tokenUsed || 0).toLocaleString());
          setMonitorRes('disk', (state.systemResources.processMemoryMB || 0) + ' MB');
        }
      }).catch(function () {});
    }, 3000);
  }

  function stopMonitorOSRefresh() {
    if (monitorRefreshTimer) { clearInterval(monitorRefreshTimer); monitorRefreshTimer = null; }
  }

  function renderAgentsLobby() {
    if (AGENT_DEFINITIONS.length === 0) {
      domMain.innerHTML = '<div class="agents-lobby glass-card"><div class="agents-lobby-header">👥 AI Crew 角色大厅</div><div class="monitor-empty"><p>Agent 注册表为空</p></div></div>';
      return;
    }

    // Filter agents
    var filtered = AGENT_DEFINITIONS;
    if (lobbyFilter.search) {
      var q = lobbyFilter.search.toLowerCase();
      filtered = filtered.filter(function (a) {
        return (a.displayName || a.name || a.id).toLowerCase().includes(q) ||
               (a.title || '').toLowerCase().includes(q) ||
               (a.type || '').toLowerCase().includes(q);
      });
    }
    if (lobbyFilter.type) {
      filtered = filtered.filter(function (a) { return a.type === lobbyFilter.type; });
    }

    // Sort by level descending within each phase
    filtered.sort(function (a, b) { return (b.level || 1) - (a.level || 1); });

    // Group by phase
    var grouped = {};
    filtered.forEach(function (a) {
      var phase = a.phase || 'Unknown';
      if (!grouped[phase]) grouped[phase] = [];
      grouped[phase].push(a);
    });

    var allTypes = ['commander', 'builder', 'challenger', 'inspector'];
    var typeNames = { commander: '指挥', builder: '构建', challenger: '审查', inspector: '检查' };

    var html = '<div class="agents-lobby glass-card" id="agents-lobby">' +
      '<div class="lobby-toolbar">' +
        '<div class="lobby-search">' +
          '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>' +
          '<input type="text" id="lobby-search-input" placeholder="搜索 Agent 名称、类型…" value="' + escHtml(lobbyFilter.search) + '">' +
          (lobbyFilter.search ? '<button class="btn btn-ghost btn-icon lobby-search-clear" style="width:24px;height:24px;font-size:12px">✕</button>' : '') +
        '</div>' +
        '<div class="lobby-filter-chips">' +
          '<span class="lobby-chip' + (lobbyFilter.type === null ? ' active' : '') + '" data-type="">全部</span>';
    allTypes.forEach(function (t) {
      html += '<span class="lobby-chip' + (lobbyFilter.type === t ? ' active' : '') + '" data-type="' + t + '">' + (typeNames[t] || t) + '</span>';
    });
    html += '</div>' +
        '<span class="lobby-count">' + filtered.length + ' / ' + AGENT_DEFINITIONS.length + ' 位</span>' +
      '</div>';

    // Render phase groups in order
    if (filtered.length === 0) {
      html += '<div class="monitor-empty" style="padding:40px"><svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg><p>没有匹配的 Agent</p></div>';
    } else {
      PHASE_GROUPS.forEach(function (pg) {
        var agents = grouped[pg.id];
        if (!agents || agents.length === 0) return;
        var completed = agents.filter(function (a) { return agentStates[a.id] && agentStates[a.id].status === 'success'; }).length;
        html += '<div class="lobby-phase-group">' +
          '<div class="lobby-phase-header">' +
            '<span class="lobby-phase-icon">' + window._icons.phaseIconSVG(pg.icon, '#8B7CFF') + '</span>' +
            '<span class="lobby-phase-name">' + pg.name + '</span>' +
            '<span class="lobby-phase-stats">' + agents.length + ' Agent' + (completed > 0 ? ' · ' + completed + ' 完成' : '') + '</span>' +
          '</div>' +
          '<div class="lobby-phase-cards">';
        agents.forEach(function (agent, j) {
          var typeCfg = TYPE_CONFIG[agent.type] || TYPE_CONFIG.builder;
          var displayName = agent.displayName || agent.name || agent.id;
          var st = agentStates[agent.id];
          var statusClass = st && st.status === 'running' ? 'busy' : st && st.status === 'success' ? 'online' : 'online';
          var progressW = st && st.status === 'success' ? 100 : 0;
          var progressLabel = st && st.status === 'running' ? 'ACTIVE' : st && st.status === 'success' ? 'DONE' : 'IDLE';
          html += '<div class="agent-card lobby-agent-card" data-agent="' + agent.id + '" style="animation-delay:' + (j * 30) + 'ms" onclick="window._dashboard.openAgentDetail(\'' + agent.id + '\')">' +
            '<div class="agent-avatar ' + typeCfg.class + '">' +
              window._icons.agentIconSVG(agent.icon || 'star') +
              '<div class="agent-avatar-status ' + statusClass + '"></div>' +
            '</div>' +
            '<div class="agent-info">' +
              '<span class="agent-name">' + escHtml(displayName) + '</span>' +
              '<span class="agent-role">' + escHtml(agent.title || typeCfg.label) + ' · ' + typeCfg.label + '型</span>' +
              '<span class="agent-level">Lv.' + (agent.level || 1) + '</span>' +
            '</div>' +
            '<div class="agent-progress">' +
              '<div class="agent-progress-bar"><div class="agent-progress-fill" style="width:' + progressW + '%"></div></div>' +
              '<span class="agent-progress-text">' + progressLabel + '</span>' +
            '</div>' +
          '</div>';
        });
        html += '</div></div>';
      });
    }

    html += '</div>';
    domMain.innerHTML = html;

    // Bind search
    var searchInput = document.getElementById('lobby-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', function () {
        lobbyFilter.search = this.value;
        renderAgentsLobby();
      });
      searchInput.focus();
    }

    // Bind clear button
    var clearBtn = document.querySelector('.lobby-search-clear');
    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        lobbyFilter.search = '';
        renderAgentsLobby();
      });
    }

    // Bind type chips
    var chips = document.querySelectorAll('.lobby-chip');
    chips.forEach(function (chip) {
      chip.addEventListener('click', function () {
        lobbyFilter.type = this.dataset.type || null;
        renderAgentsLobby();
      });
    });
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
    // Static defaults — overwritten by startRuntimeStatsPoller() when engine is running.
    // P1-1 fix: removed Math.random() fake data that conflicted with real metrics.
    updateStat('stat-tasks', '--');
    updateStat('stat-agents', '--');
    updateStat('stat-efficiency', '--');
    updateStat('ws-tasks', '--');
    updateStat('ws-agents', '--');
    updateStat('ws-efficiency', '--');
  }

  function startRuntimeStatsPoller() {
    // Always poll runtime state — updates resource bars even when idle.
    // Uses getRuntimeState (returns real OS metrics) rather than getRuntimeStats (execution-only).
    if (!window.api || !window.api.getRuntimeState) return;

    systemStatsInterval = setInterval(async () => {
      try {
        const state = await window.api.getRuntimeState();
        if (!state) return;

        // Always update bottom strip resource bars with real OS data
        updateBottomResourceBars(state.systemResources);

        if (state.isRunning) {
          // Running: update header stats and health metrics
          updateStat('stat-tasks', state.completedSteps || '--');
          updateStat('stat-agents', (state.activeAgents && state.activeAgents.length) || '--');
          if (state.efficiency !== undefined) updateStat('stat-efficiency', state.efficiency + '%');
          updateHealthMetrics(state);
        }
      } catch (_) { /* ignore polling errors */ }
    }, 3000);
  }

  function updateBottomResourceBars(sys) {
    if (!sys) return;
    setResourceMetric('cpu', (sys.cpuPercent || 0) + '%', sys.cpuPercent || 0);
    setResourceMetric('memory', (sys.memoryUsedGB || 0).toFixed(1) + ' / ' + (sys.memoryTotalGB || 16) + ' GB', Math.round(((sys.memoryUsedGB || 0) / Math.max(sys.memoryTotalGB || 16, 1)) * 100));
    setResourceMetric('token', (sys.tokenUsed || 0).toLocaleString(), Math.min(Math.round((sys.tokenUsed || 0) / 50), 100));
    setResourceMetric('disk', (sys.processMemoryMB || 0) + ' MB', Math.min(Math.round((sys.processMemoryMB || 0) / 5), 100));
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
    }).catch((err) => { console.warn('[Runtime] Failed to load run history:', err.message); });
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

      const nav = item.dataset.nav;
      switchView(nav);
    });
  }

  // ==================== ACTIONS ====================
  function bindActions() {
    // New project / Open workflow button (header)
    const btnNew = $('#btn-new-project');
    if (btnNew) {
      btnNew.addEventListener('click', () => {
        // Try to open workflow selection first
        if (window.api && window.api.selectWorkflow) {
          selectWorkflow();
        } else {
          addLog('info', '✨ 新建项目功能即将开放');
        }
      });
    }

    // Stop button — abort running workflow (injected when needed)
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

      // Reset phase states — use real phase IDs from workflow (P0-1 fix)
      phaseStates = {};
      wf.phases.forEach((p) => {
        phaseStates[p.id] = { status: 'waiting', completedSteps: 0, totalSteps: p.stepCount || p.steps?.length || 1 };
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

    // P0-2 fix: Dynamically distribute AGENT_DEFINITIONS across phases
    // instead of hardcoding agent IDs that may not exist in the roster.
    const simPhaseDefs = [
      { phase: 'phase-1', name: '需求与设计', count: 5 },
      { phase: 'phase-2', name: '基础设施',   count: 4 },
      { phase: 'phase-3', name: '核心开发',   count: 4 },
      { phase: 'phase-4', name: '质量保证',   count: 6 },
      { phase: 'phase-5', name: '最终审核',   count: 1 }
    ];
    const agents = AGENT_DEFINITIONS.length > 0 ? [...AGENT_DEFINITIONS] : AGENT_FALLBACK;
    let agentCursor = 0;
    const simPhases = simPhaseDefs.map(def => {
      const phaseAgents = [];
      for (let j = 0; j < def.count && agentCursor < agents.length; j++) {
        phaseAgents.push(agents[agentCursor].id);
        agentCursor++;
      }
      // If we ran out of agents, cycle back
      if (phaseAgents.length === 0 && agents.length > 0) {
        phaseAgents.push(agents[agentCursor % agents.length].id);
        agentCursor++;
      }
      return { phase: def.phase, name: def.name, agents: phaseAgents, delay: 500 + simPhaseDefs.indexOf(def) * 800 };
    });

    simPhases.forEach((simPhase) => {
      setTimeout(() => {
        updateWorkflowPhase(simPhase.phase, 'active');
        addLog('phase', `▸ 进入阶段: ${simPhase.name}`);

        simPhase.agents.forEach((agentId, ai) => {
          setTimeout(() => {
            agentStates[agentId] = { status: 'running', phaseId: simPhase.phase, startTime: Date.now() };
            updateAgentCard(agentId, { status: 'running' });
            const agent = AGENT_DEFINITIONS.find(a => a.id === agentId);
            const agentLabel = (agent && (agent.displayName || agent.name)) || agentId;
            addLog('step-start', `${agentLabel} 开始执行`);

            setTimeout(() => {
              agentStates[agentId] = { status: 'success', durationMs: 800 + Math.random() * 2000 };
              updateAgentCard(agentId, { status: 'success' });
              addLog('step-done', `${agentLabel} 完成 (${Math.floor(agentStates[agentId].durationMs)}ms)`);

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
      const agentLabel = (agent && (agent.displayName || agent.name)) || data.agentId;
      addLog('step-start', `${agentLabel} 开始执行`);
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

      const agent2 = AGENT_DEFINITIONS.find(a => a.id === data.agentId);
      const agentLabel2 = (agent2 && (agent2.displayName || agent2.name)) || data.agentId;
      addLog('step-done', `${agentLabel2} 完成 (${data.durationMs}ms, ${data.tokenUsage?.total || 0} tokens)`);

      if (domWorkflowMap) domWorkflowMap.innerHTML = renderWorkflowNodes();
    });

    window.api.on('step:failed', (data) => {
      agentStates[data.agentId] = { status: 'failed', error: data.error, phaseId: data.phaseId };
      updateAgentCard(data.agentId, { status: 'failed' });
      const agent3 = AGENT_DEFINITIONS.find(a => a.id === data.agentId);
      const agentLabel3 = (agent3 && (agent3.displayName || agent3.name)) || data.agentId;
      addLog('step-fail', `${agentLabel3} 失败: ${data.error}`);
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

  // ==================== RUNTIME STATE WIRING (Phase 6) ====================
  function wireRuntimeState() {
    if (!window.api || !window.api.onState) {
      // Preview mode: no real-time state, use simulated defaults
      window.__runtimeState = {
        projectName: 'Demo Project',
        isRunning: false,
        runId: null,
        elapsedMs: 0,
        phases: {},
        phaseOrder: [],
        activeAgents: [],
        agentCounts: { total: 22, active: 0, idle: 22 },
        recentOutputs: [],
        logStream: [],
        systemResources: { cpuPercent: 0, memoryUsedGB: 0, tokenUsed: 0, diskIOMBs: 0 },
        runHistory: []
      };
      return;
    }

    // Register real-time push listener
    window.api.onState(function (state) {
      window.__runtimeState = state;
      applyRuntimeState(state);
    });

    // Fetch initial state snapshot (includes real OS metrics on idle)
    fetchInitialState();
  }

  function fetchInitialState() {
    if (!window.api || !window.api.getRuntimeState) return;
    window.api.getRuntimeState().then(function (state) {
      if (state && !window.__runtimeState) {
        window.__runtimeState = state;
        applyRuntimeState(state);
      }
    }).catch(function (err) {
      console.warn('[Runtime] Failed to fetch initial state:', err.message);
      // Set minimal fallback so views can render
      window.__runtimeState = {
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
        systemResources: { cpuPercent: 0, memoryUsedGB: 0, processMemoryMB: 0, tokenUsed: 0 },
        runHistory: []
      };
    });
  }

  function applyRuntimeState(state) {
    if (!state) return;
    if (domApp.classList.contains('view-cockpit')) {
      updateCockpitView(state);
    }
    if (domApp.classList.contains('view-monitor')) {
      updateMonitorView(state);
    }
    // Sync header stats
    if (state.isRunning) {
      updateStat('stat-tasks', state.completedSteps || '--');
      updateStat('stat-agents', (state.activeAgents && state.activeAgents.length) || '--');
      if (state.efficiency !== undefined) updateStat('stat-efficiency', state.efficiency + '%');
    }
    // Update isRunning for UI state
    isRunning = state.isRunning;
    if (state.runId) runId = state.runId;
  }

  function bindTaskInput() {
    var input = document.getElementById('task-prompt-input');
    var btn = document.getElementById('btn-generate-workflow');
    if (!input || !btn) return;

    input.addEventListener('input', function () {
      btn.disabled = input.value.trim().length === 0;
    });

    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && input.value.trim().length > 0) {
        submitTaskPrompt(input.value.trim());
      }
    });

    btn.addEventListener('click', function () {
      if (input.value.trim().length > 0) {
        submitTaskPrompt(input.value.trim());
      }
    });
  }

  function submitTaskPrompt(prompt) {
    var input = document.getElementById('task-prompt-input');
    var btn = document.getElementById('btn-generate-workflow');
    if (input) input.disabled = true;
    if (btn) { btn.disabled = true; btn.textContent = '生成中...'; }

    if (window.api && window.api.createTask) {
      addLog('info', '🤖 正在分析需求: ' + prompt.substring(0, 60) + '…');
      window.api.createTask(prompt).then(function (result) {
        if (input) input.disabled = false;
        if (btn) { btn.disabled = false; btn.textContent = '生成工作流'; }

        if (result.success) {
          var summary = result.summary;
          var msg = '✅ 工作流已生成! ' +
            summary.projectName + ' (' + summary.projectType + ', ' + summary.complexity + ') — ' +
            summary.phaseCount + '阶段/' + summary.stepCount + 'Agent';
          addLog('success', msg);
          if (summary.skippedAgents && summary.skippedAgents.length > 0) {
            addLog('info', '  ⏭️ 跳过: ' + summary.skippedAgents.join(', '));
          }
          if (result.warnings && result.warnings.length > 0) {
            addLog('warn', '  ⚠️ ' + result.warnings.length + ' 个警告 (详情见控制台)');
          }
          if (result.workflowPath) {
            addLog('info', '  📁 保存至: ' + result.workflowPath);
            // Store workflow info for potential navigation
            window.__lastGeneratedWorkflow = {
              path: result.workflowPath,
              name: summary.projectName,
              phaseCount: summary.phaseCount,
              stepCount: summary.stepCount
            };
          }
          // Clear input after successful generation
          if (input) input.value = '';
          // Auto-refresh workflow browser
          setTimeout(function () { loadWorkflowBrowser(); }, 500);
        } else {
          addLog('error', '❌ 工作流生成失败: ' + (result.error || '未知错误'));
        }
      }).catch(function (err) {
        if (input) input.disabled = false;
        if (btn) { btn.disabled = false; btn.textContent = '生成工作流'; }
        addLog('error', '❌ 任务创建异常: ' + err.message);
      });
    } else {
      addLog('info', '📝 [预览模式] 任务已记录: ' + prompt.substring(0, 60) + '…');
    }
  }

  // ==================== WORKFLOW BROWSER (V1.1) ====================
  var currentWorkflowPath = null;

  function loadWorkflowBrowser() {
    if (!window.api || !window.api.listWorkflows) {
      var list = document.getElementById('workflow-browser-list');
      if (list) list.innerHTML = '<div class="monitor-empty"><p>⚠️ 工作流浏览仅在桌面应用中可用</p></div>';
      return;
    }

    var list = document.getElementById('workflow-browser-list');
    if (list) list.innerHTML = '<div class="monitor-empty"><p>正在加载工作流...</p></div>';

    window.api.listWorkflows().then(function (result) {
      if (!result.success || !result.workflows) {
        if (list) list.innerHTML = '<div class="monitor-empty"><p>⚠️ 加载失败: ' + (result.error || '未知错误') + '</p></div>';
        return;
      }

      var countEl = document.getElementById('workflow-browser-count');
      if (countEl) countEl.textContent = result.total + ' 个工作流';

      if (result.workflows.length === 0) {
        if (list) list.innerHTML = '<div class="monitor-empty"><p>暂无工作流。在输入框中描述需求，点击"生成工作流"来创建第一个。</p></div>';
        return;
      }

      var html = '';
      for (var i = 0; i < result.workflows.length; i++) {
        var wf = result.workflows[i];
        var sourceLabel = '';
        var sourceClass = '';
        if (wf.source === 'generated') { sourceLabel = '🤖 已生成'; sourceClass = 'badge-generated'; }
        else if (wf.source === 'built-in') { sourceLabel = '📦 内置'; sourceClass = 'badge-builtin'; }
        else if (wf.source === 'runtime') { sourceLabel = '⚙️ 引擎'; sourceClass = 'badge-runtime'; }
        else { sourceLabel = '⚠️ 无效'; sourceClass = 'badge-invalid'; }

        var isSelected = (currentWorkflowPath === wf.filePath);
        var selectedClass = isSelected ? ' workflow-card-selected' : '';

        html += '<div class="workflow-card glass-card' + selectedClass + '" data-path="' + wf.filePath.replace(/"/g, '&quot;') + '" onclick="window.__selectWorkflow(\'' + wf.filePath.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + '\')" title="' + (wf.description || wf.name) + '">';
        html += '  <div class="workflow-card-header">';
        html += '    <span class="workflow-card-name">' + escapeHtml(wf.name) + '</span>';
        html += '    <span class="workflow-card-badge ' + sourceClass + '">' + sourceLabel + '</span>';
        html += '  </div>';
        html += '  <div class="workflow-card-meta">';
        html += '    <span>' + wf.phaseCount + '阶段</span>';
        html += '    <span>' + wf.stepCount + 'Agent</span>';
        if (wf.gateCount > 0) html += '    <span>' + wf.gateCount + '门禁</span>';
        html += '    <span>' + wf.sizeKB + 'KB</span>';
        html += '  </div>';
        if (wf.error) {
          html += '  <div class="workflow-card-error">⚠️ ' + escapeHtml(wf.error) + '</div>';
        }
        html += '</div>';
      }
      if (list) list.innerHTML = html;
    }).catch(function (err) {
      if (list) list.innerHTML = '<div class="monitor-empty"><p>⚠️ 加载异常: ' + err.message + '</p></div>';
    });
  }

  window.__selectWorkflow = function (filePath) {
    currentWorkflowPath = filePath;
    // Update card selection
    var cards = document.querySelectorAll('.workflow-card');
    for (var i = 0; i < cards.length; i++) {
      var cardPath = cards[i].getAttribute('data-path');
      if (cardPath === filePath) {
        cards[i].classList.add('workflow-card-selected');
      } else {
        cards[i].classList.remove('workflow-card-selected');
      }
    }

    // Load workflow details
    if (window.api && window.api.loadWorkflow) {
      window.api.loadWorkflow(filePath).then(function (result) {
        if (result.success && result.workflow) {
          var wf = result.workflow;
          // Update phase progress
          var phaseItems = document.getElementById('phase-progress-items');
          if (phaseItems) {
            var phaseHtml = '';
            for (var i = 0; i < wf.phases.length; i++) {
              var p = wf.phases[i];
              var gateIcon = p.gateAgent ? ' 🛡️' : '';
              phaseHtml += '<div class="phase-item">';
              phaseHtml += '  <span class="phase-dot"></span>';
              phaseHtml += '  <span class="phase-name">' + escapeHtml(p.name || p.id) + '</span>';
              phaseHtml += '  <span class="phase-count">' + p.stepCount + ' Agent' + gateIcon + '</span>';
              phaseHtml += '</div>';
            }
            phaseItems.innerHTML = phaseHtml;
          }
          // Update badge
          var badge = document.getElementById('current-workflow-name');
          if (badge) {
            badge.textContent = '▸ ' + wf.name;
            badge.style.display = 'inline';
          }
          // Show action buttons
          var actionsRow = document.getElementById('workflow-actions-row');
          if (actionsRow) actionsRow.style.display = 'flex';
          // Update main header
          var header = document.querySelector('.welcome-workflow-name');
          if (header) header.textContent = wf.name;
          addLog('info', '📂 已加载工作流: ' + wf.name + ' (' + wf.totalPhases + '阶段/' + wf.totalSteps + 'Agent)');
        } else {
          addLog('error', '❌ 加载工作流失败: ' + (result.error || '未知错误'));
        }
      }).catch(function (err) {
        addLog('error', '❌ 加载工作流异常: ' + err.message);
      });
    }
  };

  function escapeHtml(str) {
    if (!str) return '';
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function runSelectedWorkflow() {
    if (!currentWorkflowPath) {
      addLog('warn', '⚠️ 请先在下方工作流库中选择一个工作流');
      return;
    }
    if (!window.api || !window.api.runWorkflow) {
      addLog('info', '📝 [预览模式] 模拟运行: ' + currentWorkflowPath);
      return;
    }
    addLog('info', '🚀 正在启动工作流: ' + currentWorkflowPath);
    window.api.runWorkflow(currentWorkflowPath, { userRequest: 'Execute the workflow as defined' }).then(function (result) {
      if (result && result.runId) {
        addLog('success', '✅ 工作流已启动: ' + result.runId);
      }
    }).catch(function (err) {
      addLog('error', '❌ 运行失败: ' + err.message);
    });
  }

  // ==================== AGENT DETAIL PANEL ====================
  async function openAgentDetail(agentId) {
    // Try loading full details via IPC
    let agent = null;
    if (window.api && window.api.getAgentDetail) {
      try {
        agent = await window.api.getAgentDetail(agentId);
      } catch (e) {
        console.warn('[Runtime] Failed to load agent detail via IPC, falling back to local:', e.message);
        /* fall through to local lookup */
      }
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
            ${window._icons.agentIconSVG(agent.icon || 'star')}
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
    stopMonitorOSRefresh();
  }

  window.addEventListener('beforeunload', cleanup);

  // ==================== BOOT ====================
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
