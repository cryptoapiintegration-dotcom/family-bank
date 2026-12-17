#!/usr/bin/env node
// End-to-end browser UI test for the «Задания» (#tasks) tab on the live Docker Compose stack
// (firmachain + family-api). Runs via headless Chromium CDP (zero external npm dependencies),
// verifies parent & child flows, bonus and USD rewards, reject/resubmit, daily recurrence,
// on-chain balances, signed transaction feed entries, responsive layout (1440x920 & 400x850),
// zero external CDN requests, and captures PNG screenshots.
'use strict';

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:18080').replace(/\/+$/, '');
const OUT_DIR = process.env.OUT_DIR || 'out-screenshots';
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'password123';
const CHILD_PIN = process.env.CHILD_PIN || '2468';
const CDP_PORT = Number(process.env.CDP_PORT || 9224);
const CHROME_BIN = process.env.CHROME_BIN || 'chromium';

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForCDP(port) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) return await r.json();
    } catch (_) {}
    await sleep(250);
  }
  throw new Error(`Chromium CDP did not start on port ${port}`);
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
    this.externalRequests = [];
    this.pageErrors = [];
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method === 'Network.requestWillBeSent') {
        const u = msg.params?.request?.url || '';
        if ((u.startsWith('http://') || u.startsWith('https://')) && !u.startsWith(BASE_URL)) {
          this.externalRequests.push(u);
        }
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const desc = msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || 'JS exception';
        this.pageErrors.push(desc);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evalVal(expression) {
    const r = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails) {
      throw new Error(`Eval error: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
    }
    return r.result ? r.result.value : undefined;
  }
  async waitForSelector(selector, timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const found = await this.evalVal(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
      if (found) return;
      await sleep(150);
    }
    throw new Error(`Timeout waiting for selector: ${selector}`);
  }
  async waitForGone(selector, timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const found = await this.evalVal(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
      if (!found) return;
      await sleep(150);
    }
    throw new Error(`Timeout waiting for selector to disappear: ${selector}`);
  }
  async click(selector) {
    await this.waitForSelector(selector);
    const ok = await this.evalVal(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      el.scrollIntoView({ block: 'center' });
      el.click();
      return true;
    })()`);
    assert(ok, `Failed to click ${selector}`);
  }
  async fill(selector, value) {
    await this.waitForSelector(selector);
    const ok = await this.evalVal(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      el.focus();
      el.value = ${JSON.stringify(String(value))};
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    assert(ok, `Failed to fill ${selector}`);
  }
  async select(selector, value) {
    await this.fill(selector, value);
  }
  async textOf(selector) {
    await this.waitForSelector(selector);
    return await this.evalVal(`document.querySelector(${JSON.stringify(selector)})?.textContent?.trim() || ''`);
  }
  async fetchDashboard() {
    return await this.evalVal(`(async () => {
      const r = await fetch('/api/v1/dashboard', { credentials: 'same-origin' });
      if (!r.ok) throw new Error('dashboard HTTP ' + r.status);
      return await r.json();
    })()`);
  }
  async setViewport(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width <= 500,
    });
    await sleep(250);
  }
  async shot(filename) {
    await sleep(400);
    const dims = await this.evalVal('({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })');
    assert(
      dims.sw <= dims.cw,
      `Horizontal overflow on ${filename}: scrollWidth=${dims.sw} > clientWidth=${dims.cw}`
    );
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    const outPath = path.join(OUT_DIR, filename);
    await writeFile(outPath, Buffer.from(data, 'base64'));
    console.log(`Captured ${outPath} (${dims.cw}px, sw=${dims.sw}px)`);
  }
  async close() {
    if (this.ws) this.ws.close();
  }
}

async function loginAdmin(cdp) {
  await cdp.waitForSelector('[data-testid="auth-tab-login"]');
  await cdp.click('[data-testid="auth-tab-login"]');
  await cdp.waitForSelector('[data-testid="auth-login-input"]');
  await cdp.fill('[data-testid="auth-login-input"]', ADMIN_LOGIN);
  await cdp.fill('[data-testid="auth-password-input"]', ADMIN_PASSWORD);
  await cdp.click('[data-testid="auth-login-submit"]');
  await cdp.waitForSelector('[data-testid="nav-tasks"]');
  await sleep(400);
}

async function loginChild(cdp, childId) {
  await cdp.waitForSelector('[data-testid="auth-tab-kid"]');
  await cdp.click('[data-testid="auth-tab-kid"]');
  await cdp.waitForSelector(`[data-testid="kid-profile-${childId}"]`);
  await cdp.click(`[data-testid="kid-profile-${childId}"]`);
  await cdp.fill('[data-testid="auth-pin-input"]', CHILD_PIN);
  await cdp.click('[data-testid="auth-pin-submit"]');
  await cdp.waitForSelector('[data-testid="nav-tasks"]');
  await sleep(400);
}

async function logout(cdp) {
  await cdp.click('[data-testid="logout-btn"]');
  await cdp.waitForSelector('[data-testid="auth-screen"]');
  await sleep(300);
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });

  const chrome = spawn(
    CHROME_BIN,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      `--remote-debugging-port=${CDP_PORT}`,
      'about:blank',
    ],
    { stdio: 'ignore' }
  );

  let cdp = null;
  try {
    await waitForCDP(CDP_PORT);
    const targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
    cdp = new CDPClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();

    await cdp.send('Page.enable');
    await cdp.send('Network.enable');
    await cdp.send('Runtime.enable');

    await cdp.setViewport(1440, 920);
    await cdp.send('Page.navigate', { url: `${BASE_URL}/` });
    await sleep(600);

    console.log('[1/8] Logging in as admin and minting USD in Treasury...');
    await loginAdmin(cdp);

    const dashInit = await cdp.fetchDashboard();
    const childMember = (dashInit.members || []).find((m) => m.role === 'child');
    assert(childMember, 'Expected at least one child member from e2e setup');
    const childId = childMember.id;
    const adminId = dashInit.user.id;

    // Ensure USD currency is issued in FirmaChain before minting (PR #6 multicurrency flow)
    await cdp.click('[data-testid="nav-treasury"]');
    await cdp.waitForSelector('[data-testid="treasury-currencies-card"]');
    const needCreateUsd = await cdp.evalVal('Boolean(document.querySelector(\'[data-testid="btn-create-currency-uusd"]\'))');
    if (needCreateUsd) {
      await cdp.click('[data-testid="btn-create-currency-uusd"]');
      await cdp.waitForGone('[data-testid="btn-create-currency-uusd"]');
    }
    await cdp.waitForSelector('[data-testid="mint-denom-select"] option[value="uusd"]');
    await cdp.select('[data-testid="mint-denom-select"]', 'uusd');
    await cdp.fill('[data-testid="mint-amount-input"]', '100');
    await cdp.fill('[data-testid="mint-comment-input"]', 'Бюджет USD для заданий');
    await cdp.click('[data-testid="mint-submit-btn"]');
    await sleep(1200);

    console.log('[2/8] Creating open BONUS task and recurring daily USD task...');
    await cdp.click('[data-testid="nav-tasks"]');
    await cdp.waitForSelector('[data-testid="tasks-screen"]');
    await cdp.click('[data-testid="btn-open-create-task"]');
    await cdp.waitForSelector('[data-testid="create-task-modal"]');

    await cdp.fill('[data-testid="task-title-input"]', 'Полить цветы');
    await cdp.fill('[data-testid="task-desc-input"]', 'На кухне и в гостиной');
    await cdp.select('[data-testid="task-assignee-select"]', '');
    await cdp.select('[data-testid="task-reward-denom-select"]', 'ubonus');
    await cdp.fill('[data-testid="task-reward-amount-input"]', '30');
    await cdp.select('[data-testid="task-recurrence-select"]', 'one_time');

    await cdp.shot('tasks-01-create-modal-desktop.png');
    await cdp.setViewport(400, 850);
    await cdp.shot('tasks-02-create-modal-mobile.png');
    await cdp.setViewport(1440, 920);

    await cdp.click('[data-testid="task-create-submit"]');
    await sleep(1200);

    // Create second task: daily USD reward assigned to child with due date
    await cdp.click('[data-testid="btn-open-create-task"]');
    await cdp.waitForSelector('[data-testid="create-task-modal"]');
    await cdp.fill('[data-testid="task-title-input"]', 'Убрать письменный стол');
    await cdp.fill('[data-testid="task-desc-input"]', 'Сложить тетради и учебники');
    await cdp.select('[data-testid="task-assignee-select"]', childId);
    await cdp.select('[data-testid="task-reward-denom-select"]', 'uusd');
    await cdp.fill('[data-testid="task-reward-amount-input"]', '5.00');
    await cdp.select('[data-testid="task-recurrence-select"]', 'daily');
    const tomorrow = new Date(Date.now() + 24 * 3600 * 1000);
    const dueIso = tomorrow.toISOString().slice(0, 16);
    await cdp.fill('[data-testid="task-due-input"]', dueIso);
    await cdp.click('[data-testid="task-create-submit"]');
    await sleep(1200);

    const dashAfterCreate = await cdp.fetchDashboard();
    const bonusTask = (dashAfterCreate.tasks || []).find((t) => t.title === 'Полить цветы');
    const usdTask = (dashAfterCreate.tasks || []).find((t) => t.title === 'Убрать письменный стол');
    assert(bonusTask, 'Bonus task not found after creation');
    assert(usdTask, 'USD task not found after creation');
    assert(bonusTask.reward_denom === 'ubonus' && bonusTask.reward_amount === '30', 'Unexpected bonus task reward');
    assert(usdTask.reward_denom === 'uusd' && usdTask.reward_amount === '500' && usdTask.recurrence === 'daily', 'Unexpected USD task fields');
    const initialUsdDueTs = usdTask.due_ts;
    assert(initialUsdDueTs > 0, 'Expected due_ts on USD task');

    await cdp.shot('tasks-03-parent-list-desktop.png');
    await cdp.setViewport(400, 850);
    await cdp.shot('tasks-04-parent-list-mobile.png');
    await cdp.setViewport(1440, 920);

    console.log('[3/8] Child logs in by PIN, claims bonus task, and submits both tasks with comments...');
    await logout(cdp);
    await loginChild(cdp, childId);
    await cdp.click('[data-testid="nav-tasks"]');
    await cdp.waitForSelector(`[data-testid="task-card-${bonusTask.task_id}"]`);
    await cdp.shot('tasks-05-child-list-desktop.png');
    await cdp.setViewport(400, 850);
    await cdp.shot('tasks-06-child-list-mobile.png');
    await cdp.setViewport(1440, 920);

    // Claim open bonus task
    await cdp.click(`[data-testid="task-claim-btn-${bonusTask.task_id}"]`);
    await sleep(1000);

    // Submit bonus task with custom comment
    await cdp.click(`[data-testid="task-open-submit-btn-${bonusTask.task_id}"]`);
    await cdp.waitForSelector('[data-testid="submit-task-modal"]');
    await cdp.fill('[data-testid="task-submit-note-input"]', 'Все цветы политы!');
    await cdp.click('[data-testid="task-submit-confirm-btn"]');
    await sleep(1000);

    // Submit USD task with custom comment
    await cdp.click(`[data-testid="task-open-submit-btn-${usdTask.task_id}"]`);
    await cdp.waitForSelector('[data-testid="submit-task-modal"]');
    await cdp.fill('[data-testid="task-submit-note-input"]', 'Стол убран, учебники на полке');
    await cdp.click('[data-testid="task-submit-confirm-btn"]');
    await sleep(1000);

    console.log('[4/8] Parent reviews submitted tasks and rejects USD task with comment...');
    await logout(cdp);
    await loginAdmin(cdp);
    await cdp.click('[data-testid="nav-tasks"]');
    await cdp.click('[data-testid="tasks-filter-review"]');
    await cdp.waitForSelector(`[data-testid="task-submission-note-${bonusTask.task_id}"]`);
    const note1 = await cdp.textOf(`[data-testid="task-submission-note-${bonusTask.task_id}"]`);
    const note2 = await cdp.textOf(`[data-testid="task-submission-note-${usdTask.task_id}"]`);
    assert(note1.includes('Все цветы политы!'), `Missing child comment on bonus task: ${note1}`);
    assert(note2.includes('Стол убран, учебники на полке'), `Missing child comment on USD task: ${note2}`);
    await cdp.shot('tasks-07-parent-review-desktop.png');

    // Reject USD task with comment
    await cdp.click(`[data-testid="task-open-reject-btn-${usdTask.task_id}"]`);
    await cdp.waitForSelector('[data-testid="reject-task-modal"]');
    await cdp.fill('[data-testid="task-reject-reason-input"]', 'Убери ещё карандаши в пенал');
    await cdp.click('[data-testid="task-reject-confirm-btn"]');
    await cdp.waitForGone('[data-testid="reject-task-modal"]');

    console.log('[5/8] Child sees reject reason and resubmits...');
    await logout(cdp);
    await loginChild(cdp, childId);
    await cdp.click('[data-testid="nav-tasks"]');
    await cdp.waitForSelector(`[data-testid="task-reject-reason-${usdTask.task_id}"]`);
    const rejText = await cdp.textOf(`[data-testid="task-reject-reason-${usdTask.task_id}"]`);
    assert(rejText.includes('Убери ещё карандаши в пенал'), `Expected reject reason, got: ${rejText}`);
    await cdp.shot('tasks-08-child-rejected-desktop.png');
    await cdp.setViewport(400, 850);
    await cdp.shot('tasks-09-child-rejected-mobile.png');
    await cdp.setViewport(1440, 920);

    await cdp.click(`[data-testid="task-open-submit-btn-${usdTask.task_id}"]`);
    await cdp.waitForSelector('[data-testid="submit-task-modal"]');
    await cdp.fill('[data-testid="task-submit-note-input"]', 'Карандаши в пенале, всё идеально!');
    await cdp.click('[data-testid="task-submit-confirm-btn"]');
    await cdp.waitForGone('[data-testid="submit-task-modal"]');

    console.log('[6/8] Parent approves both bonus and USD tasks and verifies on-chain balances...');
    await logout(cdp);
    await loginAdmin(cdp);
    await cdp.click('[data-testid="nav-tasks"]');
    await cdp.click('[data-testid="tasks-filter-review"]');

    const dashBeforeApprove = await cdp.fetchDashboard();
    const childBefore = dashBeforeApprove.members.find((m) => m.id === childId);
    const adminBefore = dashBeforeApprove.members.find((m) => m.id === adminId);
    const childBonusBefore = Number(childBefore.bonus_balance_ubonus || 0);
    const childUsdBefore = Number((childBefore.balances || {}).uusd || 0);
    const adminUsdBefore = Number((adminBefore.balances || {}).uusd || 0);

    await cdp.click(`[data-testid="task-approve-btn-${bonusTask.task_id}"]`);
    await cdp.waitForGone(`[data-testid="task-approve-btn-${bonusTask.task_id}"]`);
    await cdp.click(`[data-testid="task-approve-btn-${usdTask.task_id}"]`);
    await cdp.waitForGone(`[data-testid="task-approve-btn-${usdTask.task_id}"]`);

    const dashAfterApprove = await cdp.fetchDashboard();
    const childAfter = dashAfterApprove.members.find((m) => m.id === childId);
    const adminAfter = dashAfterApprove.members.find((m) => m.id === adminId);

    assert(
      Number(childAfter.bonus_balance_ubonus || 0) === childBonusBefore + 30,
      `Expected child bonus +30 (${childBonusBefore} -> ${childAfter.bonus_balance_ubonus})`
    );
    assert(
      Number((childAfter.balances || {}).uusd || 0) === childUsdBefore + 500,
      `Expected child USD +500 (${childUsdBefore} -> ${(childAfter.balances || {}).uusd})`
    );
    assert(
      Number((adminAfter.balances || {}).uusd || 0) === adminUsdBefore - 500,
      `Expected admin USD -500 (${adminUsdBefore} -> ${(adminAfter.balances || {}).uusd})`
    );

    const bonusTaskAfter = dashAfterApprove.tasks.find((t) => t.task_id === bonusTask.task_id);
    const usdTaskAfter = dashAfterApprove.tasks.find((t) => t.task_id === usdTask.task_id);
    assert(bonusTaskAfter.status === 'approved' && bonusTaskAfter.completed_count === 1, `Unexpected bonus task after approve: ${JSON.stringify(bonusTaskAfter)}`);
    assert(
      usdTaskAfter.status === 'in_progress' &&
        usdTaskAfter.round === 2 &&
        usdTaskAfter.completed_count === 1 &&
        !usdTaskAfter.submission_note &&
        !usdTaskAfter.reject_reason &&
        usdTaskAfter.due_ts > initialUsdDueTs,
      `Expected daily USD task to reopen with shifted due_ts: ${JSON.stringify(usdTaskAfter)}`
    );

    console.log('[7/8] Verifying signed task_reward entries in #transactions feed...');
    await cdp.click('[data-testid="nav-transactions"]');
    await cdp.waitForSelector('#tx-kind-filter');
    await cdp.select('#tx-kind-filter', 'task_reward');
    await sleep(400);
    const feedText = await cdp.evalVal('document.querySelector(".tx-list")?.textContent || ""');
    assert(feedText.includes('Полить цветы') && feedText.includes('30 ★'), `Expected bonus task reward in feed: ${feedText}`);
    assert(feedText.includes('Убрать письменный стол') && feedText.includes('5.00 $'), `Expected USD task reward in feed: ${feedText}`);
    const txTitles = await cdp.evalVal(`Array.from(document.querySelectorAll('.tx-list .tx-title')).map((el) => el.textContent.trim())`);
    assert(
      txTitles.some((t) => t === 'Награда за задание: Полить цветы'),
      `Expected exact bonus task title without duplicated prefix, got: ${JSON.stringify(txTitles)}`
    );
    assert(
      txTitles.some((t) => t === 'Награда за задание: Убрать письменный стол'),
      `Expected exact USD task title without duplicated prefix, got: ${JSON.stringify(txTitles)}`
    );
    assert(
      !txTitles.some((t) => t.includes('Награда за задание: Награда за задание:')),
      `Duplicated task_reward prefix detected in .tx-title: ${JSON.stringify(txTitles)}`
    );

    const assertTitlesNotClipped = async (label) => {
      const clipped = await cdp.evalVal(`Array.from(document.querySelectorAll('.tx-list .tx-title')).map((el) => ({
        text: el.textContent.trim(),
        sw: el.scrollWidth,
        cw: el.clientWidth,
      })).filter((x) => x.sw > x.cw + 1)`);
      assert(clipped.length === 0, `Truncated .tx-title on ${label}: ${JSON.stringify(clipped)}`);
    };

    await assertTitlesNotClipped('transactions-desktop-1440');
    await cdp.shot('tasks-10-transactions-desktop.png');
    await cdp.setViewport(400, 850);
    await assertTitlesNotClipped('transactions-mobile-400');
    await cdp.shot('tasks-11-transactions-mobile.png');

    console.log('[8/8] Verifying zero external network requests and zero JS errors...');
    assert(cdp.externalRequests.length === 0, `External requests detected: ${cdp.externalRequests.join(', ')}`);
    assert(cdp.pageErrors.length === 0, `Uncaught page errors detected: ${cdp.pageErrors.join(' | ')}`);

    console.log('=== ALL TASKS UI E2E CHECKS PASSED ===');
  } finally {
    if (cdp) {
      await cdp.close().catch(() => {});
    }
    chrome.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
