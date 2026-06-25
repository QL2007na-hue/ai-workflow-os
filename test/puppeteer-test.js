/**
 * Puppeteer integration test for AI Workflow Runtime preview.html
 */
const puppeteer = require('puppeteer');
const http = require('http');
const fs = require('fs');
const path = require('path');

const previewPath = path.join(__dirname, '..', 'preview.html');
const screenshotPath = path.join(__dirname, '..', 'test-screenshot.png');

if (!fs.existsSync(previewPath)) {
  console.error('FATAL: preview.html not found at', previewPath);
  process.exit(1);
}

const content = fs.readFileSync(previewPath, 'utf-8');

// Simple HTTP server
const server = http.createServer((req, res) => {
  if (req.url === '/' || req.url === '/preview.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(content);
  } else if (req.url === '/favicon.ico') {
    res.writeHead(204); // No Content — suppress 404 noise
    res.end();
  } else {
    res.writeHead(404);
    res.end('Not Found');
  }
});

server.listen(0, '127.0.0.1', async () => {
  const port = server.address().port;
  const url = `http://127.0.0.1:${port}/`;
  console.log(`[TEST] Server started at ${url}`);

  const errors = [];
  const logs = [];
  let score = 0;
  let total = 0;

  function check(label, condition, detail = '') {
    total++;
    if (condition) { score++; console.log(`  ✅ ${label}${detail ? ' — ' + detail : ''}`); }
    else { console.log(`  ❌ ${label}${detail ? ' — ' + detail : ''}`); }
  }

  let browser;
  try {
    browser = await puppeteer.launch({
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });

    const page = await browser.newPage();
    await page.setViewport({ width: 1600, height: 1000 });

    // Capture console
    page.on('console', msg => {
      logs.push(`[${msg.type()}] ${msg.text()}`);
      if (msg.type() === 'error') errors.push(`CONSOLE: ${msg.text()}`);
    });
    page.on('pageerror', err => {
      errors.push(`PAGE: ${err.message}`);
    });

    console.log('\n[TEST] Loading page...');
    await page.goto(url, { waitUntil: 'networkidle2', timeout: 15000 });
    await new Promise(r => setTimeout(r, 2000));

    // ============ TEST 1: NO JS ERRORS ============
    console.log('\n📋 TEST 1: JavaScript Errors');
    if (errors.length === 0) {
      console.log('  ✅ No JavaScript errors');
      score++;
    } else {
      errors.forEach(e => console.log(`  ❌ ${e}`));
    }
    total++;

    // ============ TEST 2: DOM STRUCTURE ============
    console.log('\n📋 TEST 2: DOM Structure');
    const selectors = [
      ['#app-header', 'Header area'],
      ['#app-nav', 'Navigation'],
      ['#app-main', 'Main workspace'],
      ['#app-crew', 'AI Crew panel'],
      ['#app-monitor', 'Monitor area'],
      ['.welcome-banner', 'Welcome banner'],
      ['.welcome-greeting', 'Greeting text'],
      ['.welcome-stats', 'Stats cards'],
      ['.workflow-card', 'Workflow card'],
      ['.workflow-map', 'Workflow map'],
      ['.health-card', 'Health card'],
      ['.health-metrics', 'Health metrics'],
      ['.crew-header', 'Crew header'],
      ['.crew-list', 'Crew list'],
    ];

    for (const [sel, label] of selectors) {
      const el = await page.$(sel);
      check(label, el !== null, sel);
    }

    // ============ TEST 3: AGENT CARDS ============
    console.log('\n📋 TEST 3: Agent Cards');
    const agentCards = await page.$$('.agent-card');
    const cardCount = agentCards.length;
    check(`Agent cards render (found ${cardCount})`, cardCount > 0, cardCount >= 22 ? '22 agents' : `${cardCount}/22`);

    // Check first card structure
    if (cardCount > 0) {
      const hasAvatar = await page.$('.agent-card .agent-avatar') !== null;
      const hasName = await page.$('.agent-card .agent-name') !== null;
      const hasLevel = await page.$('.agent-card .agent-level') !== null;
      const hasStatus = await page.$('.agent-card .agent-avatar-status') !== null;
      const hasProgress = await page.$('.agent-card .agent-progress') !== null;
      check('Card has avatar', hasAvatar);
      check('Card has name', hasName);
      check('Card has level', hasLevel);
      check('Card has status dot', hasStatus);
      check('Card has progress bar', hasProgress);
    }

    // ============ TEST 4: WORKFLOW MAP ============
    console.log('\n📋 TEST 4: Workflow Map');
    const nodes = await page.$$('.workflow-node');
    const nodeCount = nodes.length;
    check(`Workflow nodes render (found ${nodeCount})`, nodeCount > 0);

    const labels = await page.$$('.workflow-node-label');
    check(`Workflow labels render (found ${labels.length})`, labels.length > 0);

    // ============ TEST 5: HEALTH BARS ============
    console.log('\n📋 TEST 5: System Health');
    const healthBars = await page.$$('.health-bar-fill');
    check(`Health bars render (found ${healthBars.length})`, healthBars.length === 4, `${healthBars.length}/4`);

    // ============ TEST 6: SIMULATE RUN ============
    console.log('\n📋 TEST 6: Simulate Button');
    const buttons = await page.$$('button');
    const simBtn = buttons.length > 0 ? buttons[buttons.length - 1] : null;
    check('Buttons exist', buttons.length > 0);

    if (simBtn) {
      const btnText = await page.evaluate(el => el.textContent, simBtn);
      console.log(`  Button text: "${btnText}"`);

      await simBtn.click();
      console.log('  Clicked simulate button, waiting 4s...');
      await new Promise(r => setTimeout(r, 4000));

      // Check log has content after click
      const logText = await page.$eval('#log-body', el => el.textContent).catch(() => '');
      const hasLogOutput = logText.length > 30;
      check(`Log output after simulate (${logText.length} chars)`, hasLogOutput, logText.substring(0, 120));

      // Check if any agent card shows "running" state
      const runningCards = await page.$$('.agent-card.running');
      check(`Agent cards show running state`, runningCards.length > 0);
    }

    // ============ TEST 7: STATUS DOTS ============
    console.log('\n📋 TEST 7: Agent Status Dots');
    const busyDots = await page.$$('.agent-avatar-status.busy');
    const onlineDots = await page.$$('.agent-avatar-status');
    check(`Status dots exist (${onlineDots.length})`, onlineDots.length > 0);

    // ============ TEST 8: CSS GLASS EFFECTS ============
    console.log('\n📋 TEST 8: CSS Properties');
    const headerBg = await page.$eval('#app-header', el => {
      const style = window.getComputedStyle(el);
      return {
        bg: style.background,
        blur: style.backdropFilter,
        radius: style.borderRadius
      };
    });
    check('Glass background applied', headerBg.bg.includes('rgba') || headerBg.bg.includes('255'));
    check('Backdrop blur applied', headerBg.blur.includes('blur'), headerBg.blur.substring(0, 30));
    check('Border radius applied', headerBg.radius !== '0px', headerBg.radius);

    // ============ TEST 9: AGENT DETAIL PANEL ============
    console.log('\n📋 TEST 9: Agent Detail Panel');
    // Debug: check card state before click
    const firstCardInfo = await page.$eval('.agent-card', el => ({
      id: el.id,
      hasOnclick: el.hasAttribute('onclick'),
      onclickVal: el.getAttribute('onclick'),
      visible: el.offsetParent !== null
    })).catch(() => null);
    console.log(`  Debug: first card — id=${firstCardInfo?.id}, onclick=${firstCardInfo?.onclickVal}, visible=${firstCardInfo?.visible}`);

    // Check if showAgentDetail is defined
    const fnExists = await page.evaluate(() => typeof showAgentDetail === 'function');
    console.log(`  Debug: showAgentDetail function exists = ${fnExists}`);

    // Click first agent card using evaluate for reliability
    await page.evaluate(() => {
      const card = document.querySelector('.agent-card');
      if (card && card.onclick) card.onclick();
      else if (card) card.click();
    });
    await new Promise(r => setTimeout(r, 1000));

    const detailOverlay = await page.$('#agent-detail-overlay');
    check('Detail panel opens on click', detailOverlay !== null);

    if (detailOverlay) {
      const detailText = await page.evaluate(() => {
        const overlay = document.getElementById('agent-detail-overlay');
        return overlay ? overlay.textContent.substring(0, 200) : '';
      });
      check('Detail panel has content', detailText.length > 10, detailText.substring(0, 80));

      // Close with Escape
      await page.keyboard.press('Escape');
      await new Promise(r => setTimeout(r, 500));
      const panelAfterClose = await page.$('#agent-detail-overlay');
      check('Detail panel closes with Escape', panelAfterClose === null);
    }

    // ============ TEST 10: HEADER STATS ============
    console.log('\n📋 TEST 10: Header Stats');
    const statTasks = await page.$eval('#stat-tasks', el => el.textContent).catch(() => '');
    const statAgents = await page.$eval('#stat-agents', el => el.textContent).catch(() => '');
    const statEfficiency = await page.$eval('#stat-efficiency', el => el.textContent).catch(() => '');
    check('Tasks stat populated', statTasks.length > 0, statTasks);
    check('Agents stat populated', statAgents.length > 0, statAgents);
    check('Efficiency stat populated', statEfficiency.includes('%'), statEfficiency);

    // ============ TEST 11: MONITOR RESOURCES ============
    console.log('\n📋 TEST 11: Resource Monitor');
    const resourceItems = await page.$$('.resource-item');
    check(`Resource items render (${resourceItems.length})`, resourceItems.length >= 4, `${resourceItems.length}/4`);

    // ============ TEST 12: NAVIGATION ============
    console.log('\n📋 TEST 12: Navigation');
    const navItems = await page.$$('.nav-item');
    check(`Nav items render (${navItems.length})`, navItems.length >= 6, `${navItems.length} items`);
    const activeNav = await page.$('.nav-item.active');
    check('Active nav item highlighted', activeNav !== null);

    // ============ SCREENSHOT ============
    await page.screenshot({ path: screenshotPath, fullPage: false });
    console.log(`\n📸 Screenshot saved: ${screenshotPath}`);

    // ============ RESULT ============
    console.log(`\n${'='.repeat(50)}`);
    console.log(`SCORE: ${score}/${total} (${Math.round(score/total*100)}%)`);
    console.log(`${'='.repeat(50)}`);

  } catch (err) {
    console.error('\n💥 TEST CRASH:', err.message);
    console.error(err.stack);
  } finally {
    if (browser) await browser.close();
    server.close();
    process.exit(0);
  }
});
