import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const REST_URL = (process.env.REST_URL || 'http://127.0.0.1:11317').replace(/\/+$/, '');
const EXPLORER_DIR = path.resolve(process.cwd(), 'e2e/docker/explorer');
const OUT_DIR = process.env.SCREENSHOT_DIR || 'out-ui-screenshots';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

function startExplorerProxy() {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      try {
        const urlPath = (req.url || '/').split('?')[0];
        if (urlPath.startsWith('/api/')) {
          const upstream = `${REST_URL}${req.url.slice(4)}`;
          const up = await fetch(upstream);
          res.writeHead(up.status, { 'content-type': up.headers.get('content-type') || 'application/json' });
          res.end(Buffer.from(await up.arrayBuffer()));
          return;
        }
        const fileName = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
        const fullPath = path.join(EXPLORER_DIR, fileName);
        if (!fullPath.startsWith(EXPLORER_DIR) || !fs.existsSync(fullPath)) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const ext = path.extname(fullPath);
        res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream' });
        res.end(fs.readFileSync(fullPath));
      } catch (err) {
        res.writeHead(502);
        res.end(String(err));
      }
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const { server, baseUrl } = await startExplorerProxy();
  const executablePath = process.env.CHROMIUM_PATH && fs.existsSync(process.env.CHROMIUM_PATH)
    ? process.env.CHROMIUM_PATH
    : undefined;
  const browser = await chromium.launch({ headless: true, executablePath });
  const errors = [];

  try {
    // Discover a live transaction and 20-byte account address from firmachain REST
    const bech32Resp = await fetch(`${REST_URL}/cosmos/auth/v1beta1/bech32`).then((r) => r.json());
    const prefix = bech32Resp.bech32_prefix || 'fbank';
    const txsResp = await fetch(`${REST_URL}/cosmos/tx/v1beta1/txs?query=${encodeURIComponent('tx.height>0')}&order_by=ORDER_BY_DESC&limit=10`).then((r) => r.json());
    const txList = txsResp.tx_responses || [];
    assert.ok(txList.length > 0, 'Expected at least 1 on-chain transaction in firmachain REST');

    let sampleTx = txList.find((t) => (t.events || []).some((e) => e.type === 'address_correlation')) || txList[0];
    let sampleHex = '';
    let sampleB32 = '';
    for (const ev of sampleTx.events || []) {
      if (ev.type === 'address_correlation') {
        for (const a of ev.attributes || []) {
          if (a.key === 'account_hex' && !sampleHex) sampleHex = a.value;
          if (a.key === 'account' && !sampleB32) sampleB32 = a.value;
        }
      }
    }
    assert.ok(/^0x[0-9a-fA-F]{40}$/.test(sampleHex), `Expected valid 0x account_hex from address_correlation event, got "${sampleHex}"`);
    assert.ok(sampleB32.startsWith(`${prefix}1`), `Expected ${prefix}1... Bech32 account, got "${sampleB32}"`);

    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.on('pageerror', (err) => errors.push(String(err)));

    // 1. Overview page
    await page.goto(`${baseUrl}/#/`, { waitUntil: 'networkidle' });
    await page.locator('#app h1').waitFor();
    assert.ok(!(await page.locator('#app h1').innerText()).includes('Unable to load'));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Desktop overflow on overview');

    // 2. Direct navigation to #/address/0x...
    await page.goto(`${baseUrl}/#/address/${sampleHex}`, { waitUntil: 'networkidle' });
    await page.locator('[data-addr-hex]').waitFor();
    const gotHex = (await page.locator('[data-addr-hex]').innerText()).trim();
    const gotB32 = (await page.locator('[data-addr-bech32]').innerText()).trim();
    assert.equal(gotHex, sampleHex);
    assert.equal(gotB32, sampleB32);
    await page.screenshot({ path: path.join(OUT_DIR, 'explorer-address-0x-desktop.png'), fullPage: true });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Desktop overflow on #/address/0x');

    // Mobile 390x844 check on #/address/0x...
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Mobile 390x844 overflow on #/address/0x');
    await page.screenshot({ path: path.join(OUT_DIR, 'explorer-address-0x-mobile.png'), fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1000 });

    // 3. Search by 0x... in #search
    await page.locator('#search input').fill(sampleHex);
    await page.locator('#search button').click();
    await page.waitForFunction((hx) => window.location.hash.includes(hx), sampleHex);
    await page.locator('[data-addr-bech32]').waitFor();

    // 4. Reject invalid EIP-55 checksum in #/address/<bad_0x>
    const badHex = sampleHex.toLowerCase() === sampleHex ? `0x${sampleHex.slice(2).toUpperCase()}` : sampleHex.toLowerCase();
    await page.goto(`${baseUrl}/#/address/${badHex}`, { waitUntil: 'networkidle' });
    await page.locator('#app .error').waitFor();
    const errText = await page.locator('#app .error').innerText();
    assert.ok(errText.includes('EIP-55'), `Expected EIP-55 error message, got: ${errText}`);

    // 5. Transaction page shows Events including address_correlation
    await page.goto(`${baseUrl}/#/tx/${sampleTx.txhash}`, { waitUntil: 'networkidle' });
    await page.locator('.events').waitFor();
    const txText = await page.locator('#app').innerText();
    assert.ok(txText.includes('address_correlation'), 'Expected address_correlation event rendered on #/tx');
    assert.ok(txText.includes(sampleHex), 'Expected 0x EIP-55 address rendered on #/tx');
    await page.screenshot({ path: path.join(OUT_DIR, 'explorer-tx-events-desktop.png'), fullPage: true });

    assert.equal(errors.length, 0, `Explorer page errors: ${errors.join('; ')}`);
    console.log('PASS Playwright local explorer E2E (0x EIP-55, Bech32 correlation, search, events, 0 overflow)');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
