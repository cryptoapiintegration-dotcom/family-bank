#!/usr/bin/env node
// Full browser E2E autotest for unified payment URL scheme, offline QR generation,
// photo-upload QR decoding (LAN HTTP fallback), direct /pay?... routing through #auth,
// on-chain MsgSend confirmation, negative checks, 0 external requests, and PNG screenshots.
'use strict';

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:18080').replace(/\/+$/, '');
const OUT_DIR = process.env.OUT_DIR || 'out-screenshots';
const RECEIVER_LOGIN = process.env.RECEIVER_LOGIN || 'maria';
const RECEIVER_PASSWORD = process.env.RECEIVER_PASSWORD || 'password123';
const SENDER_LOGIN = process.env.SENDER_LOGIN || 'admin';
const SENDER_PASSWORD = process.env.SENDER_PASSWORD || 'password123';
const CDP_PORT = Number(process.env.CDP_PORT || 9224);
const CHROME_BIN = process.env.CHROME_BIN || process.env.CHROMIUM_PATH || 'chromium';

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

async function waitForCDP(port) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) return await r.json();
    } catch (_) {}
    await sleep(200);
  }
  throw new Error(`Chromium CDP did not start on port ${port}`);
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
    this.externalRequests = [];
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
  async evalJS(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Browser JS exception: ${res.exceptionDetails.text || JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result ? res.result.value : undefined;
  }
  async waitForSelector(selector, timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const ok = await this.evalJS(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
      if (ok) return;
      await sleep(150);
    }
    throw new Error(`Timeout waiting for selector: ${selector}`);
  }
  async waitUntilGone(selector, timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const ok = await this.evalJS(`!document.querySelector(${JSON.stringify(selector)})`);
      if (ok) return;
      await sleep(150);
    }
    throw new Error(`Timeout waiting for selector to disappear: ${selector}`);
  }
  async setViewport(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width <= 500,
    });
    await sleep(200);
  }
  async shot(filename) {
    await sleep(300);
    const dims = await this.evalJS(`({sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth})`);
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

async function apiLogin(login, password) {
  const r = await fetch(`${BASE_URL}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login, password }),
  });
  assert(r.ok, `API login failed for ${login}: HTTP ${r.status}`);
  return r.json();
}

async function apiDashboard(token) {
  const r = await fetch(`${BASE_URL}/api/v1/dashboard`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert(r.ok, `API dashboard failed: HTTP ${r.status}`);
  return r.json();
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  const generatedQrPngPath = path.join(os.tmpdir(), 'family-bank-qr-e2e-generated.png');

  // Record initial balances via API
  const senderAuth = await apiLogin(SENDER_LOGIN, SENDER_PASSWORD);
  const initialDash = await apiDashboard(senderAuth.token);
  const initialSender = initialDash.members.find((m) => m.login === SENDER_LOGIN);
  const initialReceiver = initialDash.members.find((m) => m.login === RECEIVER_LOGIN);
  assert(initialSender && initialReceiver, `Expected users ${SENDER_LOGIN} and ${RECEIVER_LOGIN} in dashboard`);
  const senderBefore = Number(initialSender.rub_balance_urub);
  const receiverBefore = Number(initialReceiver.rub_balance_urub);
  console.log(`Initial balances: ${SENDER_LOGIN}=${senderBefore} urub, ${RECEIVER_LOGIN}=${receiverBefore} urub`);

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
    await cdp.send('DOM.enable');

    // =========================================================================
    // 1. Session A (maria): Generate QR ("Получить по QR") + download PNG
    // =========================================================================
    await cdp.setViewport(1440, 920);
    await cdp.send('Page.navigate', { url: `${BASE_URL}/` });
    await cdp.waitForSelector('[data-testid="auth-login-input"]');

    await cdp.evalJS(`(() => {
      const l = document.querySelector('[data-testid="auth-login-input"]');
      const p = document.querySelector('[data-testid="auth-password-input"]');
      l.value = ${JSON.stringify(RECEIVER_LOGIN)};
      p.value = ${JSON.stringify(RECEIVER_PASSWORD)};
      document.querySelector('[data-testid="auth-login-submit"]').click();
    })()`);
    await cdp.waitForSelector('[data-testid="qa-qr-receive"]');

    await cdp.evalJS(`document.querySelector('[data-testid="qa-qr-receive"]').click()`);
    await cdp.waitForSelector('[data-testid="qr-receive-modal"]');

    const amountStr = '250.50';
    const memoStr = 'За домашние продукты';
    await cdp.evalJS(`(() => {
      const sel = document.querySelector('[data-testid="qr-receive-currency"]');
      sel.value = 'RUB';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await sleep(150);
    await cdp.evalJS(`(() => {
      const amt = document.querySelector('[data-testid="qr-receive-amount"]');
      amt.value = ${JSON.stringify(amountStr)};
      amt.dispatchEvent(new Event('input', { bubbles: true }));
      const memo = document.querySelector('[data-testid="qr-receive-memo"]');
      memo.value = ${JSON.stringify(memoStr)};
      memo.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(250);

    const qrState = await cdp.evalJS(`(() => ({
      hasSvg: Boolean(document.querySelector('[data-testid="qr-receive-code"] svg')),
      url: (document.querySelector('[data-testid="qr-receive-url"]')?.textContent || '').trim(),
    }))()`);
    assert(qrState.hasSvg, 'QR SVG was not rendered in qr-receive-code');
    assert(qrState.url.includes('/pay?v=1&to=FB'), `Unexpected payment URL: ${qrState.url}`);
    assert(qrState.url.includes('currency=RUB') && qrState.url.includes('amount=250.50'), `Missing params in URL: ${qrState.url}`);
    console.log(`Session A generated payment URL: ${qrState.url}`);

    await cdp.shot('qr-01-receive-desktop.png');
    await cdp.setViewport(400, 850);
    await cdp.shot('qr-02-receive-mobile.png');
    await cdp.setViewport(1440, 920);

    // Verify switching qr-receive-modal to 0x (EIP-55) mode generates valid checksummed 0x URL
    await cdp.evalJS(`document.querySelector('[data-testid="qr-mode-hex"]').click()`);
    await sleep(250);
    const qrHexState = await cdp.evalJS(`(() => ({
      hasSvg: Boolean(document.querySelector('[data-testid="qr-receive-code"] svg')),
      url: (document.querySelector('[data-testid="qr-receive-url"]')?.textContent || '').trim(),
      reqText: (document.getElementById('qr-receive-requisite-line')?.textContent || '').trim(),
    }))()`);
    assert(qrHexState.hasSvg, 'QR SVG was not rendered in 0x (EIP-55) mode');
    assert(
      qrHexState.url.includes(`/pay?v=1&to=${initialReceiver.wallet_addr_hex}`),
      `Expected exact EIP-55 0x URL in qr-mode-hex, got: ${qrHexState.url}`
    );
    assert(qrHexState.reqText.includes(initialReceiver.wallet_addr), 'Expected Bech32 correlation in qr-mode-hex requisite line');
    console.log(`Session A 0x (EIP-55) QR mode verified: ${qrHexState.url}`);

    // Switch back to IBAN mode for PNG download & upload test
    await cdp.evalJS(`document.querySelector('[data-testid="qr-mode-iban"]').click()`);
    await sleep(200);

    // Click download PNG & save generated QR PNG to disk for Session B upload test
    const pngDataUrl = await cdp.evalJS(`(() => {
      document.querySelector('[data-testid="qr-receive-download-png"]').click();
      return window.__lastQrPngDataUrl || '';
    })()`);
    assert(pngDataUrl.startsWith('data:image/png;base64,'), 'QR PNG data URL was not generated');
    const pngBuf = Buffer.from(pngDataUrl.slice('data:image/png;base64,'.length), 'base64');
    await writeFile(generatedQrPngPath, pngBuf);
    console.log(`Saved generated QR PNG (${pngBuf.length} bytes) to ${generatedQrPngPath}`);

    // =========================================================================
    // 2. Negative UI checks: is_self block & invalid payment URL error
    // =========================================================================
    await cdp.evalJS(`document.querySelector('[data-action="close-modal"]').click()`);
    await cdp.waitUntilGone('[data-testid="qr-receive-modal"]');

    await cdp.evalJS(`document.querySelector('[data-testid="qa-qr-scan"]').click()`);
    await cdp.waitForSelector('[data-testid="qr-scan-modal"]');

    // Test broken URL rejection
    await cdp.evalJS(`(() => {
      const inp = document.querySelector('[data-testid="qr-scan-paste-input"]');
      inp.value = ${JSON.stringify(`${BASE_URL}/pay?v=9&to=invalid_addr`)};
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('[data-testid="qr-scan-paste-submit"]').click();
    })()`);
    await cdp.waitForSelector('[data-testid="qr-scan-error"]');
    const errTxt = await cdp.evalJS(`document.querySelector('[data-testid="qr-scan-error"]').textContent.trim()`);
    assert(errTxt.length > 0, 'Expected non-empty qr-scan-error for broken URL');
    console.log(`Negative check (broken URL) passed: "${errTxt}"`);

    // Test is_self blocking (maria paying her own QR link)
    await cdp.evalJS(`(() => {
      const inp = document.querySelector('[data-testid="qr-scan-paste-input"]');
      inp.value = ${JSON.stringify(qrState.url)};
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('[data-testid="qr-scan-paste-submit"]').click();
    })()`);
    await cdp.waitForSelector('[data-testid="qr-confirm-modal"]');
    const selfCheck = await cdp.evalJS(`(() => ({
      hasWarning: Boolean(document.querySelector('[data-testid="qr-confirm-warning"]')),
      submitDisabled: Boolean(document.querySelector('[data-testid="qr-confirm-submit-btn"]')?.disabled),
    }))()`);
    assert(selfCheck.hasWarning && selfCheck.submitDisabled, `Expected is_self warning and disabled submit: ${JSON.stringify(selfCheck)}`);
    console.log('Negative check (is_self block) passed.');

    // Close modal & logout Session A
    await cdp.evalJS(`document.querySelector('[data-action="close-modal"]').click()`);
    await cdp.waitUntilGone('[data-testid="qr-confirm-modal"]');
    await cdp.evalJS(`document.querySelector('[data-testid="logout-btn"]').click()`);
    await cdp.waitForSelector('[data-testid="auth-login-input"]');

    // =========================================================================
    // 3. Session B (admin): Direct /pay?... URL through #auth -> login -> confirm
    // =========================================================================
    await cdp.send('Page.navigate', { url: qrState.url });
    await cdp.waitForSelector('[data-testid="auth-pending-pay-notice"]');
    const pendingTxt = await cdp.evalJS(`document.querySelector('[data-testid="auth-pending-pay-notice"]').textContent.trim()`);
    assert(pendingTxt.includes('250.50'), `Expected amount in auth-pending-pay-notice, got: ${pendingTxt}`);
    await cdp.shot('qr-03-auth-pending-pay-desktop.png');
    console.log('Direct /pay?... unauthenticated -> auth-pending-pay-notice verified.');

    // Login as admin -> should auto-open qr-confirm-modal and clean URL bar
    await cdp.evalJS(`(() => {
      const l = document.querySelector('[data-testid="auth-login-input"]');
      const p = document.querySelector('[data-testid="auth-password-input"]');
      l.value = ${JSON.stringify(SENDER_LOGIN)};
      p.value = ${JSON.stringify(SENDER_PASSWORD)};
      document.querySelector('[data-testid="auth-login-submit"]').click();
    })()`);
    await cdp.waitForSelector('[data-testid="qr-confirm-modal"]');

    const confirmFromDirect = await cdp.evalJS(`(() => ({
      pathname: window.location.pathname,
      recipientText: document.querySelector('[data-testid="qr-confirm-recipient"]')?.textContent || '',
      hexText: document.querySelector('[data-testid="qr-confirm-hex"]')?.textContent?.trim() || '',
      bech32Text: document.querySelector('[data-testid="qr-confirm-bech32"]')?.textContent?.trim() || '',
      amountVal: document.querySelector('[data-testid="qr-confirm-amount-input"]')?.value || '',
      memoVal: document.querySelector('[data-testid="qr-confirm-memo-input"]')?.value || '',
      submitDisabled: Boolean(document.querySelector('[data-testid="qr-confirm-submit-btn"]')?.disabled),
    }))()`);
    assert(!confirmFromDirect.pathname.endsWith('/pay'), `Expected address bar cleaned via replaceState, got ${confirmFromDirect.pathname}`);
    assert(confirmFromDirect.recipientText.includes('Мария'), `Expected recipient Мария, got: ${confirmFromDirect.recipientText}`);
    assert(/^0x[0-9a-fA-F]{40}$/.test(confirmFromDirect.hexText), `Expected 0x EIP-55 in qr-confirm-hex, got: ${confirmFromDirect.hexText}`);
    assert(confirmFromDirect.bech32Text.includes('1'), `Expected Bech32 in qr-confirm-bech32, got: ${confirmFromDirect.bech32Text}`);
    assert(confirmFromDirect.amountVal === amountStr, `Expected amount ${amountStr}, got ${confirmFromDirect.amountVal}`);
    assert(confirmFromDirect.memoVal === memoStr, `Expected memo ${memoStr}, got ${confirmFromDirect.memoVal}`);
    assert(!confirmFromDirect.submitDisabled, 'Expected qr-confirm-submit-btn enabled for valid recipient');
    console.log('Direct /pay?... -> login -> auto-open qr-confirm-modal (with 0x + Bech32) verified.');

    // Close modal to also verify pasting a 0x (EIP-55) payment link into scanner opens qr-confirm-modal
    await cdp.evalJS(`document.querySelector('[data-action="close-modal"]').click()`);
    await cdp.waitUntilGone('[data-testid="qr-confirm-modal"]');

    await cdp.evalJS(`document.querySelector('[data-testid="qa-qr-scan"]').click()`);
    await cdp.waitForSelector('[data-testid="qr-scan-modal"]');
    await cdp.evalJS(`(() => {
      const inp = document.querySelector('[data-testid="qr-scan-paste-input"]');
      inp.value = ${JSON.stringify(qrHexState.url)};
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('[data-testid="qr-scan-paste-submit"]').click();
    })()`);
    await cdp.waitForSelector('[data-testid="qr-confirm-modal"]');
    const confirmFromHex = await cdp.evalJS(`(() => ({
      recipientText: document.querySelector('[data-testid="qr-confirm-recipient"]')?.textContent || '',
      hexText: document.querySelector('[data-testid="qr-confirm-hex"]')?.textContent?.trim() || '',
      bech32Text: document.querySelector('[data-testid="qr-confirm-bech32"]')?.textContent?.trim() || '',
      submitDisabled: Boolean(document.querySelector('[data-testid="qr-confirm-submit-btn"]')?.disabled),
    }))()`);
    assert(confirmFromHex.recipientText.includes('Мария'), `0x QR confirm recipient mismatch: ${confirmFromHex.recipientText}`);
    assert(confirmFromHex.hexText === initialReceiver.wallet_addr_hex, `0x QR confirm hex mismatch: ${confirmFromHex.hexText}`);
    assert(confirmFromHex.bech32Text === initialReceiver.wallet_addr, `0x QR confirm bech32 mismatch: ${confirmFromHex.bech32Text}`);
    assert(!confirmFromHex.submitDisabled, 'Expected qr-confirm-submit-btn enabled for valid 0x EIP-55 link');
    console.log('0x (EIP-55) payment URL -> qr-confirm-modal verified.');

    // Close modal to also test Session B photo-upload QR fallback without HTTPS/camera!
    await cdp.evalJS(`document.querySelector('[data-action="close-modal"]').click()`);
    await cdp.waitUntilGone('[data-testid="qr-confirm-modal"]');

    // =========================================================================
    // 4. Session B (admin): LAN HTTP fallback -> upload generated PNG QR -> decode -> confirm & send
    // =========================================================================
    // Simulate LAN HTTP without getUserMedia to verify honest fallback notice
    await cdp.evalJS(`(() => {
      try { Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true }); } catch (_) {}
      document.querySelector('[data-testid="qa-qr-scan"]').click();
    })()`);
    await cdp.waitForSelector('[data-testid="qr-scan-modal"]');
    await cdp.waitForSelector('[data-testid="qr-scan-fallback-notice"]');

    await cdp.shot('qr-04-scan-fallback-desktop.png');
    await cdp.setViewport(400, 850);
    await cdp.shot('qr-05-scan-fallback-mobile.png');
    await cdp.setViewport(1440, 920);

    // Upload the generated PNG QR into qr-scan-file-input via CDP DOM.setFileInputFiles
    const doc = await cdp.send('DOM.getDocument', { depth: -1 });
    const fileInputNode = await cdp.send('DOM.querySelector', {
      nodeId: doc.root.nodeId,
      selector: '[data-testid="qr-scan-file-input"]',
    });
    assert(fileInputNode && fileInputNode.nodeId, 'qr-scan-file-input node not found');
    await cdp.send('DOM.setFileInputFiles', {
      nodeId: fileInputNode.nodeId,
      files: [generatedQrPngPath],
    });

    // Wait for pure-JS QR decoder to decode PNG and open qr-confirm-modal
    await cdp.waitForSelector('[data-testid="qr-confirm-modal"]', 15000);
    const confirmFromPng = await cdp.evalJS(`(() => ({
      recipientText: document.querySelector('[data-testid="qr-confirm-recipient"]')?.textContent || '',
      amountVal: document.querySelector('[data-testid="qr-confirm-amount-input"]')?.value || '',
      memoVal: document.querySelector('[data-testid="qr-confirm-memo-input"]')?.value || '',
    }))()`);
    assert(confirmFromPng.recipientText.includes('Мария'), `PNG decode recipient mismatch: ${confirmFromPng.recipientText}`);
    assert(confirmFromPng.amountVal === amountStr, `PNG decode amount mismatch: ${confirmFromPng.amountVal}`);
    assert(confirmFromPng.memoVal === memoStr, `PNG decode memo mismatch: ${confirmFromPng.memoVal}`);
    console.log('Offline PNG QR upload -> pure-JS decode -> qr-confirm-modal verified.');

    await cdp.shot('qr-06-confirm-desktop.png');
    await cdp.setViewport(400, 850);
    await cdp.shot('qr-07-confirm-mobile.png');
    await cdp.setViewport(1440, 920);

    // Confirm and submit real on-chain MsgSend
    await cdp.evalJS(`document.querySelector('[data-testid="qr-confirm-submit-btn"]').click()`);
    await cdp.waitUntilGone('[data-testid="qr-confirm-modal"]', 20000);
    await sleep(1000);

    // Verify on-chain balances changed by exactly 25050 urub
    const afterDash = await apiDashboard(senderAuth.token);
    const afterSender = afterDash.members.find((m) => m.login === SENDER_LOGIN);
    const afterReceiver = afterDash.members.find((m) => m.login === RECEIVER_LOGIN);
    const senderAfter = Number(afterSender.rub_balance_urub);
    const receiverAfter = Number(afterReceiver.rub_balance_urub);
    console.log(`Final balances: ${SENDER_LOGIN}=${senderAfter} urub, ${RECEIVER_LOGIN}=${receiverAfter} urub`);
    assert(senderAfter === senderBefore - 25050, `Expected sender balance ${senderBefore - 25050}, got ${senderAfter}`);
    assert(receiverAfter === receiverBefore + 25050, `Expected receiver balance ${receiverBefore + 25050}, got ${receiverAfter}`);

    // Navigate to transactions ledger and verify memo appears
    await cdp.evalJS(`document.querySelector('[data-testid="nav-transactions"]').click()`);
    await sleep(700);
    const ledgerText = await cdp.evalJS(`document.getElementById('screen-container')?.textContent || ''`);
    assert(ledgerText.includes(memoStr), `Expected memo "${memoStr}" in transactions ledger`);
    await cdp.shot('qr-08-tx-ledger-desktop.png');
    await cdp.setViewport(400, 850);
    await cdp.shot('qr-09-tx-ledger-mobile.png');

    assert(cdp.externalRequests.length === 0, `External network requests detected: ${cdp.externalRequests.join(', ')}`);
    console.log('ALL QR E2E UI CHECKS PASSED (0 external requests, 0 horizontal overflow, on-chain balances & memo verified).');
  } finally {
    if (cdp) {
      try { await cdp.close(); } catch (_) {}
    }
    chrome.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
