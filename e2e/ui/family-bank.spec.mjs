import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:18080').replace(/\/+$/, '');
const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR || 'out-ui-screenshots';

async function captureStep(page, filename, externalRequests) {
  await mkdir(SCREENSHOT_DIR, { recursive: true });
  await page.waitForTimeout(300);
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    dims.scrollWidth,
    `Horizontal overflow on ${filename}: scrollWidth=${dims.scrollWidth} > clientWidth=${dims.clientWidth}`
  ).toBeLessThanOrEqual(dims.clientWidth);
  expect(externalRequests, `External network requests detected: ${externalRequests.join(', ')}`).toEqual([]);
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, filename),
    fullPage: true,
  });
}

function attachNetworkGuard(page, externalRequests) {
  page.on('request', (req) => {
    const u = req.url();
    if ((u.startsWith('http://') || u.startsWith('https://')) && !u.startsWith(BASE_URL)) {
      externalRequests.push(u);
    }
  });
}

test('Family Bank: all 7 core user scenarios end-to-end via Web UI', async ({ browser }) => {
  const externalRequests = [];
  const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 920 } });
  const page = await adminCtx.newPage();
  attachNetworkGuard(page, externalRequests);

  try {
    // -------------------------------------------------------------------------
    // Scenario 1: Initial admin setup, invite link generation, and registration
    // -------------------------------------------------------------------------
    await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('auth-tab-setup')).toBeVisible();

    await page.getByTestId('auth-setup-name').fill('Алексей');
    await page.getByTestId('auth-setup-login').fill('admin');
    await page.getByTestId('auth-setup-password').fill('password123');
    // Keep initial mint at 0 so all 4 currencies are honestly issued in Scenario 2.
    await page.getByTestId('auth-setup-mint').fill('0');
    await captureStep(page, '01-setup-admin.png', externalRequests);

    await page.getByTestId('auth-setup-submit').click();
    await expect(page.getByTestId('session-user-name')).toHaveText('Алексей');
    await expect(page.getByTestId('session-wallet-addr')).toContainText('firma1');

    // Issue invite for a new adult member (Maria)
    await page.getByTestId('nav-family').click();
    await page.getByTestId('btn-create-invite').click();
    await page.getByTestId('create-invite-role').selectOption('parent');
    await page.getByTestId('create-invite-submit').click();

    const inviteList = page.getByTestId('family-invites-list');
    const inviteCodeEl = inviteList.locator('[data-testid^="invite-code-"]').first();
    await expect(inviteCodeEl).toBeVisible();
    const inviteCode = (await inviteCodeEl.textContent()).trim();
    expect(inviteCode).toMatch(/^FB-/);

    const inviteLinkEl = page.getByTestId(`invite-link-${inviteCode}`);
    await expect(inviteLinkEl).toBeVisible();
    const inviteUrl = (await inviteLinkEl.textContent()).trim();
    expect(inviteUrl).toContain(`?invite=${encodeURIComponent(inviteCode)}`);
    await expect(page.getByTestId(`copy-invite-link-${inviteCode}`)).toBeVisible();
    await expect(page.getByTestId(`copy-invite-code-${inviteCode}`)).toBeVisible();
    await captureStep(page, '02-invite-created.png', externalRequests);

    // Open direct invite URL in a fresh browser context (unauthenticated)
    const mariaCtx = await browser.newContext({ viewport: { width: 1440, height: 920 } });
    const mariaPage = await mariaCtx.newPage();
    attachNetworkGuard(mariaPage, externalRequests);
    await mariaPage.goto(inviteUrl, { waitUntil: 'networkidle' });

    await expect(mariaPage.getByTestId('auth-tab-invite')).toHaveClass(/active/);
    await expect(mariaPage.getByTestId('auth-invite-code')).toHaveValue(inviteCode);

    await mariaPage.getByTestId('auth-invite-name').fill('Мария');
    await mariaPage.locator('#form-invite input[name="relation"]').fill('Мама');
    await mariaPage.getByTestId('auth-invite-login').fill('maria');
    await mariaPage.locator('#form-invite input[name="password"]').fill('password123');
    await captureStep(mariaPage, '03-invite-register-parent.png', externalRequests);

    await mariaPage.getByTestId('auth-invite-submit').click();
    await expect(mariaPage.getByTestId('session-user-name')).toHaveText('Мария');
    await expect(mariaPage.getByTestId('session-wallet-addr')).toContainText('firma1');
    await mariaCtx.close();

    // Add child profile (Dima, PIN 2468) from admin UI
    await page.getByTestId('btn-add-member').click();
    await page.getByTestId('add-member-name').fill('Дима');
    await page.getByTestId('add-member-role').selectOption('child');
    await page.getByTestId('add-member-secret').fill('2468');
    await page.getByTestId('add-member-submit').click();
    await expect(page.locator('#screen-container')).toContainText('Дима');

    // -------------------------------------------------------------------------
    // Scenario 2: Multicurrency issuance via UI (RUB, USD, EUR, BONUS)
    // -------------------------------------------------------------------------
    await page.getByTestId('nav-treasury').click();
    await expect(page.getByTestId('treasury-currencies-card')).toBeVisible();

    for (const denom of ['urub', 'uusd', 'ueur', 'ubonus']) {
      await expect(page.getByTestId(`currency-status-${denom}`)).toHaveText('Не выпущена');
      await page.getByTestId(`btn-create-currency-${denom}`).click();
      await expect(page.getByTestId(`currency-status-${denom}`)).toHaveText('Выпущена в FirmaChain');
    }
    await captureStep(page, '04-currencies-issued.png', externalRequests);

    // -------------------------------------------------------------------------
    // Scenario 3: Mint (inflow) and Burn (outflow) tokens via UI
    // -------------------------------------------------------------------------
    // Mint 50 000.00 RUB to admin
    await page.getByTestId('mint-denom-select').selectOption('urub');
    await page.getByTestId('mint-amount-input').fill('50000');
    await page.getByTestId('mint-comment-input').fill('Первичная эмиссия RUB');
    await page.getByTestId('mint-submit-btn').click();
    await expect(page.getByTestId('currency-supply-urub')).toContainText('50 000.00 ₽');

    // Mint 1 000.00 USD to admin
    await page.getByTestId('mint-denom-select').selectOption('uusd');
    await page.getByTestId('mint-amount-input').fill('1000');
    await page.getByTestId('mint-comment-input').fill('Поступление USD в казну');
    await page.getByTestId('mint-submit-btn').click();
    await expect(page.getByTestId('currency-supply-uusd')).toContainText('1 000.00 $');

    // Burn 5 000.00 RUB from admin (supply drops to 45 000.00 ₽)
    await page.getByTestId('burn-denom-select').selectOption('urub');
    await page.getByTestId('burn-amount-input').fill('5000');
    await page.getByTestId('burn-comment-input').fill('Списание излишков RUB');
    await page.getByTestId('burn-submit-btn').click();
    await expect(page.getByTestId('currency-supply-urub')).toContainText('45 000.00 ₽');

    // Burn 100.00 USD from admin (supply drops to 900.00 $)
    await page.getByTestId('burn-denom-select').selectOption('uusd');
    await page.getByTestId('burn-amount-input').fill('100');
    await page.getByTestId('burn-comment-input').fill('Списание USD');
    await page.getByTestId('burn-submit-btn').click();
    await expect(page.getByTestId('currency-supply-uusd')).toContainText('900.00 $');
    await captureStep(page, '05-mint-and-burn.png', externalRequests);

    // Fund USD redemption reserve (500.00 $) so child can convert bonuses to USD in Scenario 5
    await page.getByTestId('reserve-kind-select').selectOption('redemption');
    await page.getByTestId('reserve-denom-select').selectOption('uusd');
    await page.getByTestId('reserve-amount-input').fill('500');
    await page.getByTestId('reserve-submit-btn').click();
    await expect(page.getByTestId('treasury-screen')).toContainText('500.00 $');

    // -------------------------------------------------------------------------
    // Scenario 4: Award bonuses to child with specific reasons via UI
    // -------------------------------------------------------------------------
    await page.getByTestId('nav-kids').click();
    await expect(page.getByTestId('award-bonus-card')).toBeVisible();

    await page.getByTestId('award-amount-input').fill('25');
    await page.getByTestId('reason-chip-behavior').click();
    await expect(page.getByTestId('award-reason-input')).toHaveValue('Хорошее поведение');
    await page.getByTestId('award-bonus-submit').click();
    await expect(page.getByTestId('kid-bonus-balance')).toHaveText('25 ★');

    await page.getByTestId('award-amount-input').fill('15');
    await page.getByTestId('reason-chip-dishes').click();
    await expect(page.getByTestId('award-reason-input')).toHaveValue('Мытьё посуды');
    await page.getByTestId('award-bonus-submit').click();
    await expect(page.getByTestId('kid-bonus-balance')).toHaveText('40 ★');
    await captureStep(page, '06-award-bonuses-reasons.png', externalRequests);

    // -------------------------------------------------------------------------
    // Scenario 5: Edit bonus conversion rate for USD and convert bonuses as child
    // -------------------------------------------------------------------------
    await page.getByTestId('rate-denom-select').selectOption('uusd');
    await page.getByTestId('rate-amount-input').fill('2.00');
    await page.getByTestId('rate-min-input').fill('1');
    await page.getByTestId('rate-submit-btn').click();
    await expect(page.getByTestId('convert-rate-label')).toContainText('2.00 $');

    // Child logs in via PIN and converts 10 ★ -> 20.00 $
    const childCtx = await browser.newContext({ viewport: { width: 1440, height: 920 } });
    const childPage = await childCtx.newPage();
    attachNetworkGuard(childPage, externalRequests);
    await childPage.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    await childPage.getByTestId('auth-tab-kid').click();
    await childPage.getByTestId('auth-pin-input').fill('2468');
    await childPage.getByTestId('auth-pin-submit').click();
    await expect(childPage.getByTestId('session-user-name')).toHaveText('Дима');

    await childPage.getByTestId('nav-kids').click();
    await childPage.getByTestId('convert-denom-select').selectOption('uusd');
    await expect(childPage.getByTestId('convert-rate-label')).toContainText('2.00 $');
    await childPage.getByTestId('convert-bonus-input').fill('10');
    await expect(childPage.getByTestId('convert-rub-preview')).toHaveText('20.00 $');
    await childPage.getByTestId('convert-submit-btn').click();

    await expect(childPage.getByTestId('kid-bonus-balance')).toHaveText('30 ★');
    await expect(childPage.getByTestId('kid-uusd-balance')).toHaveText('20.00 $');
    await captureStep(childPage, '07-bonus-rate-and-convert.png', externalRequests);
    await childCtx.close();

    // -------------------------------------------------------------------------
    // Scenario 6: User-to-user transfer via UI with balance checks on both sides
    // -------------------------------------------------------------------------
    await page.getByTestId('nav-dashboard').click();
    await page.getByTestId('qa-transfer').click();
    const mariaOptionVal = await page
      .getByTestId('transfer-to-select')
      .locator('option', { hasText: 'Мария' })
      .getAttribute('value');
    expect(mariaOptionVal).toBeTruthy();

    await page.getByTestId('transfer-to-select').selectOption(mariaOptionVal);
    await page.getByTestId('transfer-denom-select').selectOption('urub');
    await page.getByTestId('transfer-amount-input').fill('10000');
    await page.getByTestId('transfer-comment-input').fill('Семейный бюджет Марии');
    await page.getByTestId('transfer-submit-btn').click();

    await expect(page.getByTestId(`member-balance-${mariaOptionVal}`)).toHaveText('10 000.00 ₽');
    // Admin had 45 000.00 ₽ -> after 10 000.00 ₽ transfer has 35 000.00 ₽
    await expect(page.locator('#screen-container')).toContainText('35 000.00 ₽');
    await captureStep(page, '08-user-to-user-transfer.png', externalRequests);

    // -------------------------------------------------------------------------
    // Scenario 7: Transaction history & signing/commenting EVERY operation
    // -------------------------------------------------------------------------
    await page.getByTestId('nav-transactions').click();
    const txList = page.getByTestId('tx-list');
    await expect(txList).toBeVisible();

    // Verify all operation kinds from scenarios 2-6 are present
    for (const opKind of ['currency_create', 'emission', 'burn', 'bonus_reward', 'rate_update', 'bonus_convert', 'transfer']) {
      const count = await txList.locator(`[data-op-kind="${opKind}"]`).count();
      expect(count, `Expected at least one transaction with op_kind=${opKind}`).toBeGreaterThan(0);
    }

    // Sign/comment every row in the transaction list
    const rows = txList.locator('[data-testid^="tx-row-"]');
    const totalRows = await rows.count();
    expect(totalRows).toBeGreaterThanOrEqual(10);

    const rowKeys = [];
    for (let i = 0; i < totalRows; i++) {
      const testId = await rows.nth(i).getAttribute('data-testid');
      rowKeys.push(testId.replace(/^tx-row-/, ''));
    }

    for (let i = 0; i < rowKeys.length; i++) {
      const key = rowKeys[i];
      const signature = `Подпись операции #${i + 1} (проверено)`;
      const editBtn = page.locator(`[data-testid="comment-add-${key}"], [data-testid="comment-display-${key}"]`);
      await editBtn.click();
      await page.getByTestId(`comment-input-${key}`).fill(signature);
      await page.getByTestId(`comment-save-${key}`).click();
      await expect(page.getByTestId(`comment-display-${key}`)).toHaveText(signature);
      await expect(page.getByTestId(`comment-signer-${key}`)).toContainText('Подписал: Алексей');
    }

    // Reload page and confirm every signature persisted in SQLite WAL
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByTestId('tx-list')).toBeVisible();
    for (let i = 0; i < rowKeys.length; i++) {
      const key = rowKeys[i];
      const signature = `Подпись операции #${i + 1} (проверено)`;
      await expect(page.getByTestId(`comment-display-${key}`)).toHaveText(signature);
      await expect(page.getByTestId(`comment-signer-${key}`)).toContainText('Подписал: Алексей');
    }
    await captureStep(page, '09-transactions-signed.png', externalRequests);

    // Mobile responsive check (400x850) — zero horizontal overflow
    await page.setViewportSize({ width: 400, height: 850 });
    await page.getByTestId('nav-dashboard').click();
    await captureStep(page, '10-mobile-dashboard.png', externalRequests);
  } finally {
    await adminCtx.close();
  }
});
