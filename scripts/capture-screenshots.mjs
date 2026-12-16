#!/usr/bin/env node
// Captures PNG screenshots of the live Family Bank Web UI via headless Chromium CDP.
'use strict';

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:18080').replace(/\/+$/, '');
const OUT_DIR = process.env.OUT_DIR || 'docs/screenshots';
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'password123';
const CDP_PORT = Number(process.env.CDP_PORT || 9223);
const CHROME_BIN = process.env.CHROME_BIN || 'chromium';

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
  async close() {
    if (this.ws) this.ws.close();
  }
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

    const shot = async (filename) => {
      await sleep(500);
      const ov = await cdp.send('Runtime.evaluate', {
        expression: 'JSON.stringify({sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth})',
        returnByValue: true,
      });
      const dims = JSON.parse(ov.result.value);
      if (dims.sw > dims.cw) {
        console.warn(`WARNING: horizontal overflow on ${filename}: scrollWidth=${dims.sw} > clientWidth=${dims.cw}`);
      }
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const outPath = path.join(OUT_DIR, filename);
      await writeFile(outPath, Buffer.from(data, 'base64'));
      console.log(`Captured ${outPath} (${dims.cw}px, sw=${dims.sw}px)`);
    };

    await setViewport(1440, 920);
    await cdp.send('Page.navigate', { url: `${BASE_URL}/` });
    await sleep(800);
    await shot('01-auth-desktop.png');

    await cdp.send('Runtime.evaluate', {
      expression: `(() => {
        const l = document.querySelector('[data-testid="auth-login-input"]');
        const p = document.querySelector('[data-testid="auth-password-input"]');
        if (l && p) {
          l.value = ${JSON.stringify(ADMIN_LOGIN)};
          p.value = ${JSON.stringify(ADMIN_PASSWORD)};
          document.querySelector('[data-testid="auth-login-submit"]').click();
        }
      })()`,
    });
    await sleep(1200);

    for (const [scr, fname] of [
      ['dashboard', '02-dashboard-desktop.png'],
      ['treasury', '03-treasury-desktop.png'],
      ['family', '04-family-desktop.png'],
      ['transactions', '05-transactions-desktop.png'],
      ['reports', '06-reports-desktop.png'],
      ['kids', '07-kids-desktop.png'],
      ['piggy', '08-piggy-desktop.png'],
    ]) {
      await cdp.send('Runtime.evaluate', {
        expression: `(() => { const b = document.querySelector('[data-testid="nav-${scr}"]'); if (b) b.click(); })()`,
      });
      await sleep(700);
      await shot(fname);
    }

    await setViewport(400, 850);
    for (const [scr, fname] of [
      ['dashboard', '09-dashboard-mobile.png'],
      ['reports', '10-reports-mobile.png'],
      ['piggy', '11-piggy-mobile.png'],
    ]) {
      await cdp.send('Runtime.evaluate', {
        expression: `(() => { const b = document.querySelector('[data-testid="nav-${scr}"]'); if (b) b.click(); })()`,
      });
      await sleep(700);
      await shot(fname);
    }

    if (cdp.externalRequests.length > 0) {
      throw new Error(`External CDN/network requests detected: ${cdp.externalRequests.join(', ')}`);
    }
    console.log('Zero external CDN requests verified.');
    await cdp.close();
  } finally {
    chrome.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
