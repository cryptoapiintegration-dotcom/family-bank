#!/usr/bin/env node
// Headless Chromium CDP browser UI autotest for Family Bank IBAN display, validation, and transfers.
'use strict';

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:18080').replace(/\/+$/, '');
const OUT_DIR = process.env.OUT_DIR || 'out-screenshots';
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'password123';
const CDP_PORT = Number(process.env.CDP_PORT || 9224);
const CHROME_BIN = process.env.CHROME_BIN || process.env.CHROMIUM_PATH || 'chromium';

const IBAN_GROUPED_RE = /^FB\d{2} FMBK [A-Z][A-Z0-9]{3} \d{4} \d{4} \d{4}$/;

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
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
  async evalJSON(expr) {
    const res = await this.send('Runtime.evaluate', {
      expression: `Promise.resolve().then(async () => (${expr})).then((v) => JSON.stringify(v))`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Runtime error: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`);
    }
    return res.result?.value !== undefined ? JSON.parse(res.result.value) : undefined;
  }
  async close() {
    if (this.ws) this.ws.close();
  }
}

async function waitUntil(fn, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  let lastVal;
  while (Date.now() < deadline) {
    lastVal = await fn();
    if (lastVal) return lastVal;
    await sleep(150);
  }
  throw new Error(`Timeout waiting for: ${label} (last=${JSON.stringify(lastVal)})`);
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

  try {
    await waitForCDP(CDP_PORT);
    const targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
    const cdp = new CDPClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();

    await cdp.send('Page.enable');
    await cdp.send('Network.enable');
    await cdp.send('Runtime.enable');

    const setViewport = async (width, height) => {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: width <= 500,
      });
    };

    const assertNoOverflowAndShot = async (filename) => {
      await sleep(350);
      const dims = await cdp.evalJSON(
        `({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })`
      );
      assert(
        dims.sw <= dims.cw,
        `Horizontal overflow on ${filename}: scrollWidth=${dims.sw} > clientWidth=${dims.cw}`
      );
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const outPath = path.join(OUT_DIR, filename);
      await writeFile(outPath, Buffer.from(data, 'base64'));
      console.log(`Captured ${outPath} (cw=${dims.cw}px, sw=${dims.sw}px)`);
    };

    // 1. Open app and sign in as admin.
    await setViewport(1440, 920);
    await cdp.send('Page.navigate', { url: `${BASE_URL}/` });
    await waitUntil(
      () => cdp.evalJSON(`Boolean(document.querySelector('[data-testid="auth-login-input"]'))`),
      10000,
      'auth login form'
    );

    await cdp.evalJSON(`(() => {
      const l = document.querySelector('[data-testid="auth-login-input"]');
      const p = document.querySelector('[data-testid="auth-password-input"]');
      l.value = ${JSON.stringify(ADMIN_LOGIN)};
      p.value = ${JSON.stringify(ADMIN_PASSWORD)};
      document.querySelector('[data-testid="auth-login-submit"]').click();
      return true;
    })()`);

    await waitUntil(
      () => cdp.evalJSON(`Boolean(document.querySelector('[data-testid="family-grand-total"]'))`),
      12000,
      'dashboard loaded'
    );

    // 2. Verify IBAN display on #dashboard (grouped by 4 chars) & copy button.
    const dashBefore = await cdp.evalJSON(`(async () => {
      const r = await fetch('/api/v1/dashboard', { credentials: 'same-origin' });
      return await r.json();
    })()`);
    assert(dashBefore.members && dashBefore.members.length >= 2, 'need at least 2 family members');

    const admin = dashBefore.members.find((m) => m.id === dashBefore.user.id);
    const recipient = dashBefore.members.find((m) => m.id !== dashBefore.user.id);
    assert(admin && recipient, 'admin and recipient must exist');

    const uiDashboardIban = await cdp.evalJSON(`(() => {
      const el = document.querySelector('[data-testid="member-iban-${recipient.id}"]');
      return el ? el.textContent.trim() : '';
    })()`);
    assert(
      IBAN_GROUPED_RE.test(uiDashboardIban),
      `Dashboard IBAN not grouped by 4 chars: "${uiDashboardIban}"`
    );
    assert(
      uiDashboardIban === recipient.iban_formatted,
      `Dashboard IBAN mismatch: UI="${uiDashboardIban}" vs API="${recipient.iban_formatted}"`
    );

    // Click copy IBAN button and verify toast.
    await cdp.evalJSON(`(() => {
      const btn = document.querySelector('[data-testid="copy-iban-${recipient.id}"]');
      if (!btn) return false;
      btn.click();
      return true;
    })()`);
    const toastText = await waitUntil(
      () => cdp.evalJSON(`Array.from(document.querySelectorAll('.toast')).map(t => t.textContent).join(' | ')`),
      5000,
      'copy IBAN toast'
    );
    assert(toastText.includes('IBAN скопирован'), `Expected copy toast, got: "${toastText}"`);

    // Scroll member cards into view and capture dashboard screenshot with IBANs.
    await cdp.evalJSON(`(() => {
      const grid = document.querySelector('.members-grid');
      if (grid) grid.scrollIntoView({ block: 'center' });
      return true;
    })()`);
    await assertNoOverflowAndShot('12-iban-dashboard-desktop.png');
    await cdp.evalJSON(`(() => { window.scrollTo(0, 0); return true; })()`);

    // Switch currency pill to BONUS and back to RUB on recipient card.
    const bonusIbanUi = await cdp.evalJSON(`(() => {
      const btn = document.querySelector('[data-testid="member-iban-denom-${recipient.id}-ubonus"]');
      if (!btn) return '';
      btn.click();
      const el = document.querySelector('[data-testid="member-iban-${recipient.id}"]');
      return el ? el.textContent.trim() : '';
    })()`);
    assert(
      IBAN_GROUPED_RE.test(bonusIbanUi) && bonusIbanUi.includes('BONU'),
      `Expected BONU IBAN after currency switch, got: "${bonusIbanUi}"`
    );
    await cdp.evalJSON(`(() => {
      const btn = document.querySelector('[data-testid="member-iban-denom-${recipient.id}-urub"]');
      if (btn) btn.click();
      return true;
    })()`);

    // 3. Verify IBAN display on #family screen.
    await cdp.evalJSON(`(() => {
      document.querySelector('[data-testid="nav-family"]').click();
      return true;
    })()`);
    await waitUntil(
      () => cdp.evalJSON(`Boolean(document.querySelector('[data-testid="family-member-row-${recipient.id}"]'))`),
      5000,
      'family screen rendered'
    );
    const familyRowCheck = await cdp.evalJSON(`(() => {
      const ibanEl = document.querySelector('[data-testid="member-iban-${recipient.id}"]');
      const copyIbanBtn = document.querySelector('[data-testid="copy-iban-${recipient.id}"]');
      const hexEl = document.querySelector('[data-testid="member-address-hex-${recipient.id}"]');
      const copyHexBtn = document.querySelector('[data-testid="copy-addr-hex-${recipient.id}"]');
      const addrEl = document.querySelector('[data-testid="member-address-${recipient.id}"]');
      const copyAddrBtn = document.querySelector('[data-testid="copy-addr-${recipient.id}"]');
      return {
        iban: ibanEl ? ibanEl.textContent.trim() : '',
        hasCopyIban: Boolean(copyIbanBtn),
        hex: hexEl ? hexEl.textContent.trim() : '',
        hasCopyHex: Boolean(copyHexBtn),
        addr: addrEl ? addrEl.textContent.trim() : '',
        hasCopyAddr: Boolean(copyAddrBtn),
      };
    })()`);
    assert(IBAN_GROUPED_RE.test(familyRowCheck.iban), `Family IBAN invalid: "${familyRowCheck.iban}"`);
    assert(familyRowCheck.hasCopyIban, 'Missing copy-iban button on #family');
    assert(
      familyRowCheck.hex.startsWith('0x') && familyRowCheck.hasCopyHex,
      `Missing 0x EIP-55 address/copy on #family (got: "${familyRowCheck.hex}")`
    );
    const expectedPrefix = process.env.ADDRESS_PREFIX || 'fbank';
    assert(
      familyRowCheck.addr.startsWith(`${expectedPrefix}1`) && familyRowCheck.hasCopyAddr,
      `Missing ${expectedPrefix}1 address/copy on #family (got: "${familyRowCheck.addr}")`
    );
    await assertNoOverflowAndShot('13-iban-family-desktop.png');

    // Return to #dashboard and open transfer modal.
    await cdp.evalJSON(`(() => {
      document.querySelector('[data-testid="nav-dashboard"]').click();
      return true;
    })()`);
    await waitUntil(
      () => cdp.evalJSON(`Boolean(document.querySelector('[data-testid="qa-transfer"]'))`),
      5000,
      'dashboard qa-transfer button'
    );
    await cdp.evalJSON(`(() => {
      document.querySelector('[data-testid="qa-transfer"]').click();
      return true;
    })()`);
    await waitUntil(
      () => cdp.evalJSON(`Boolean(document.querySelector('[data-testid="transfer-iban-input"]'))`),
      5000,
      'transfer modal opened'
    );

    // 4. Test corrupted IBAN checksum (mod-97): frontend blocks submit + backend returns HTTP 400.
    const rawValidIban = recipient.iban;
    const lastDigit = Number(rawValidIban.slice(-1));
    const corruptedIban = rawValidIban.slice(0, -1) + String((lastDigit + 1) % 10);

    await cdp.evalJSON(`(() => {
      const inp = document.querySelector('[data-testid="transfer-iban-input"]');
      inp.value = ${JSON.stringify(corruptedIban)};
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);

    const badState = await waitUntil(
      () =>
        cdp.evalJSON(`(() => {
          const err = document.querySelector('[data-testid="transfer-iban-error"]');
          const btn = document.querySelector('[data-testid="transfer-submit-btn"]');
          if (!err || err.hidden) return null;
          return { errText: err.textContent.trim(), disabled: btn.disabled };
        })()`),
      5000,
      'bad checksum error shown'
    );
    assert(badState.disabled === true, 'Submit button MUST be disabled on corrupted mod-97 IBAN');
    assert(
      badState.errText.toLowerCase().includes('mod-97') || badState.errText.toLowerCase().includes('контрольн'),
      `Unexpected bad-checksum error text: "${badState.errText}"`
    );
    await assertNoOverflowAndShot('14-iban-transfer-error-desktop.png');

    // Verify backend also rejects corrupted IBAN with HTTP 400.
    const backendBadStatus = await cdp.evalJSON(`(async () => {
      const r = await fetch('/api/v1/txs/transfer', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ to_iban: ${JSON.stringify(corruptedIban)}, amount_raw: 1000 })
      });
      return r.status;
    })()`);
    assert(backendBadStatus === 400, `Expected HTTP 400 from backend on corrupted IBAN, got ${backendBadStatus}`);

    // 5. Enter valid IBAN (lowercase without spaces) -> auto-format, resolve recipient, submit transfer.
    const transferAmountMajor = '123.45';
    const transferAmountUrub = 12345;
    const transferComment = 'Перевод по IBAN UI-тест';

    await cdp.evalJSON(`(() => {
      const inp = document.querySelector('[data-testid="transfer-iban-input"]');
      inp.value = ${JSON.stringify(rawValidIban.toLowerCase())};
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      const amt = document.querySelector('[data-testid="transfer-amount-input"]');
      amt.value = ${JSON.stringify(transferAmountMajor)};
      const comm = document.querySelector('#form-transfer input[name="comment"]');
      if (comm) comm.value = ${JSON.stringify(transferComment)};
      return true;
    })()`);

    const validState = await waitUntil(
      () =>
        cdp.evalJSON(`(() => {
          const inp = document.querySelector('[data-testid="transfer-iban-input"]');
          const res = document.querySelector('[data-testid="transfer-iban-resolved"]');
          const err = document.querySelector('[data-testid="transfer-iban-error"]');
          const btn = document.querySelector('[data-testid="transfer-submit-btn"]');
          if (!res || res.hidden || !err.hidden || btn.disabled) return null;
          return { formatted: inp.value, resolvedText: res.textContent.trim(), disabled: btn.disabled };
        })()`),
      8000,
      'valid IBAN resolved in UI'
    );
    assert(IBAN_GROUPED_RE.test(validState.formatted), `IBAN input did not auto-format: "${validState.formatted}"`);
    assert(
      validState.resolvedText.includes(recipient.display_name) && validState.resolvedText.includes('RUB'),
      `Unexpected resolved text: "${validState.resolvedText}"`
    );
    await assertNoOverflowAndShot('15-iban-transfer-valid-desktop.png');

    // Submit the transfer via UI button.
    await cdp.evalJSON(`(() => {
      document.querySelector('[data-testid="transfer-submit-btn"]').click();
      return true;
    })()`);

    await waitUntil(
      () => cdp.evalJSON(`document.getElementById('modal-backdrop').hidden === true`),
      15000,
      'transfer modal closed after submit'
    );

    // Verify balances changed on-chain and transaction appears in ledger.
    const dashAfter = await cdp.evalJSON(`(async () => {
      const r = await fetch('/api/v1/dashboard', { credentials: 'same-origin' });
      return await r.json();
    })()`);
    const adminAfter = dashAfter.members.find((m) => m.id === admin.id);
    const recipientAfter = dashAfter.members.find((m) => m.id === recipient.id);
    assert(
      adminAfter.rub_balance_urub === admin.rub_balance_urub - transferAmountUrub,
      `Admin balance delta mismatch: before=${admin.rub_balance_urub}, after=${adminAfter.rub_balance_urub}`
    );
    assert(
      recipientAfter.rub_balance_urub === recipient.rub_balance_urub + transferAmountUrub,
      `Recipient balance delta mismatch: before=${recipient.rub_balance_urub}, after=${recipientAfter.rub_balance_urub}`
    );

    await cdp.evalJSON(`(() => {
      document.querySelector('[data-testid="nav-transactions"]').click();
      return true;
    })()`);
    const foundInLedger = await waitUntil(
      () => cdp.evalJSON(`document.body.innerText.includes(${JSON.stringify(transferComment)})`),
      8000,
      'transfer comment in transactions feed'
    );
    assert(foundInLedger, 'IBAN transfer not visible in transactions feed');

    // 5b. Verify transfer by 0x (EIP-55): bad EIP-55 rejected, valid 0x live-resolved via /api/v1/address/resolve and sent on-chain.
    const recipientHex = recipient.wallet_addr_hex;
    assert(/^0x[0-9a-fA-F]{40}$/.test(recipientHex), `Expected valid recipient.wallet_addr_hex, got "${recipientHex}"`);
    const badHex = recipientHex.toLowerCase() === recipientHex
      ? `0x${recipientHex.slice(2).toUpperCase()}`
      : recipientHex.toLowerCase();

    await cdp.evalJSON(`(() => {
      document.querySelector('[data-testid="nav-dashboard"]').click();
      return true;
    })()`);
    await waitUntil(() => cdp.evalJSON(`Boolean(document.querySelector('[data-testid="qa-transfer"]'))`), 5000, 'qa-transfer for 0x test');
    await cdp.evalJSON(`document.querySelector('[data-testid="qa-transfer"]').click()`);
    await waitUntil(() => cdp.evalJSON(`Boolean(document.querySelector('[data-testid="transfer-iban-input"]'))`), 5000, 'transfer modal for 0x test');

    await cdp.evalJSON(`(() => {
      const inp = document.querySelector('[data-testid="transfer-iban-input"]');
      inp.value = ${JSON.stringify(badHex)};
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    const badHexState = await waitUntil(
      () => cdp.evalJSON(`(() => {
        const err = document.querySelector('[data-testid="transfer-iban-error"]');
        const btn = document.querySelector('[data-testid="transfer-submit-btn"]');
        if (!err || err.hidden) return null;
        return { errText: err.textContent.trim(), disabled: btn.disabled };
      })()`),
      5000,
      'bad EIP-55 checksum error shown'
    );
    assert(badHexState.disabled === true, 'Submit button MUST be disabled on bad EIP-55 checksum');
    assert(badHexState.errText.includes('EIP-55'), `Unexpected bad EIP-55 error text: "${badHexState.errText}"`);

    const hexTransferComment = 'Перевод по 0x EIP-55 UI-тест';
    await cdp.evalJSON(`(() => {
      const inp = document.querySelector('[data-testid="transfer-iban-input"]');
      inp.value = ${JSON.stringify(recipientHex)};
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      const amt = document.querySelector('[data-testid="transfer-amount-input"]');
      amt.value = '10.00';
      const comm = document.querySelector('#form-transfer input[name="comment"]');
      if (comm) comm.value = ${JSON.stringify(hexTransferComment)};
    })()`);
    const resolvedHexState = await waitUntil(
      () => cdp.evalJSON(`(() => {
        const res = document.querySelector('[data-testid="transfer-iban-resolved"]');
        const err = document.querySelector('[data-testid="transfer-iban-error"]');
        const btn = document.querySelector('[data-testid="transfer-submit-btn"]');
        if (!res || res.hidden || !err.hidden || btn.disabled) return null;
        return { resolvedText: res.textContent.trim(), disabled: btn.disabled };
      })()`),
      8000,
      'valid 0x EIP-55 resolved via /api/v1/address/resolve'
    );
    assert(
      resolvedHexState.resolvedText.includes(recipient.display_name) && resolvedHexState.resolvedText.includes('↔'),
      `Unexpected 0x resolved preview: "${resolvedHexState.resolvedText}"`
    );
    await cdp.evalJSON(`document.querySelector('[data-testid="transfer-submit-btn"]').click()`);
    await waitUntil(() => cdp.evalJSON(`document.getElementById('modal-backdrop').hidden === true`), 15000, '0x transfer modal closed');

    // Verify 0x transfer balance delta (+1000 urub)
    const dashAfterHex = await cdp.evalJSON(`(async () => {
      const r = await fetch('/api/v1/dashboard', { credentials: 'same-origin' });
      return await r.json();
    })()`);
    const recipientAfterHex = dashAfterHex.members.find((m) => m.id === recipient.id);
    assert(
      recipientAfterHex.rub_balance_urub === recipientAfter.rub_balance_urub + 1000,
      `0x transfer recipient balance mismatch: before=${recipientAfter.rub_balance_urub}, after=${recipientAfterHex.rub_balance_urub}`
    );

    // 6. Verify mobile viewport (400x850) has zero horizontal overflow on #dashboard and #family.
    await setViewport(400, 850);
    await cdp.evalJSON(`(() => {
      document.querySelector('[data-testid="nav-dashboard"]').click();
      return true;
    })()`);
    await sleep(400);
    await assertNoOverflowAndShot('16-iban-dashboard-mobile.png');

    await cdp.evalJSON(`(() => {
      document.querySelector('[data-testid="nav-family"]').click();
      return true;
    })()`);
    await sleep(400);
    await assertNoOverflowAndShot('17-iban-family-mobile.png');

    assert(
      cdp.externalRequests.length === 0,
      `External network requests detected: ${cdp.externalRequests.join(', ')}`
    );
    assert(cdp.pageErrors.length === 0, `Uncaught page JS errors: ${cdp.pageErrors.join(' | ')}`);

    console.log('=== ALL IBAN BROWSER UI TESTS PASSED (0 external requests, 0 overflow) ===');
    await cdp.close();
  } finally {
    chrome.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
