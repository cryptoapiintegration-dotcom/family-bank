import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:18080').replace(/\/+$/, '');
const ADDRESS_PREFIX = process.env.ADDRESS_PREFIX || 'fbank';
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
    await expect(page.getByTestId('session-wallet-addr')).toContainText('0x');
    await expect(page.getByTestId('session-wallet-bech32')).toContainText(`${ADDRESS_PREFIX}1`);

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
    await expect(mariaPage.getByTestId('session-wallet-addr')).toContainText('0x');
    await expect(mariaPage.getByTestId('session-wallet-bech32')).toContainText(`${ADDRESS_PREFIX}1`);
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
    const mariaHexFull = await page.getByTestId(`member-card-hex-${mariaOptionVal}`).getAttribute('title');
    expect(mariaHexFull).toMatch(/^0x[0-9a-fA-F]{40}$/);
    await captureStep(page, '08-user-to-user-transfer.png', externalRequests);

    // -------------------------------------------------------------------------
    // Scenario 7: Transaction history & signing/commenting EVERY operation
    // -------------------------------------------------------------------------
    await page.getByTestId('nav-transactions').click();
    const txList = page.getByTestId('tx-list');
    await expect(txList).toBeVisible();

    // Verify case-insensitive 0x substring search on #transactions
    const hexSubQuery = mariaHexFull.slice(2, 12).toLowerCase();
    await page.getByTestId('tx-search-input').fill(hexSubQuery);
    await expect(txList).toContainText('Семейный бюджет Марии');
    await page.getByTestId('tx-search-input').fill('');
    await expect(txList.locator('[data-testid^="tx-row-"]').first()).toBeVisible();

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

    // -------------------------------------------------------------------------
    // Scenario 8: Role wallets (Admin "Центробанк"), clickable accounts,
    // account statement (#account), inline mint/category/comment & tx filters
    // -------------------------------------------------------------------------
    await page.setViewportSize({ width: 1440, height: 920 });
    await page.getByTestId('nav-dashboard').click();
    await expect(page.getByTestId('admin-wallet-view')).toBeVisible();
    await expect(page.getByTestId('dashboard-treasury-panel')).toBeVisible();
    await expect(page.getByTestId('my-accounts-list')).toBeVisible();

    const adminRubCard = page.locator('[data-own-account="urub"]');
    await expect(adminRubCard).toBeVisible();
    const adminRubCardTestId = await adminRubCard.getAttribute('data-testid');
    const adminId = adminRubCardTestId.replace(/^account-card-/, '').replace(/-urub$/, '');
    await captureStep(page, '11-role-admin-wallet.png', externalRequests);

    // Clicking copy IBAN button inside card must NOT navigate away
    await page.getByTestId(`account-card-copy-iban-${adminId}-urub`).click();
    await expect(page.getByTestId('admin-wallet-view')).toBeVisible();

    // Click admin RUB account card -> Account Statement Screen (#account)
    await adminRubCard.click();
    await expect(page.getByTestId('account-statement-screen')).toBeVisible();
    await expect(page.getByTestId('account-owner-name')).toContainText('Алексей');
    await expect(page.getByTestId('account-currency-badge')).toContainText('RUB');
    await expect(page.getByTestId('account-balance')).toContainText('35 000.00 ₽');
    await expect(page.getByTestId('account-iban')).toContainText('FB');
    await expect(page.getByTestId('account-qr-code').locator('svg')).toBeVisible();
    await expect(page.getByTestId('account-action-mint')).toBeVisible();
    await expect(page.getByTestId('account-tx-list')).toBeVisible();

    // Quick mint directly from account statement (+1000.00 RUB -> 36 000.00 ₽)
    await page.getByTestId('account-action-mint').click();
    await page.getByTestId('account-mint-amount-input').fill('1000');
    await page.getByTestId('account-mint-comment-input').fill('Пополнение из выписки');
    await page.getByTestId('account-mint-submit-btn').click();
    await expect(page.getByTestId('account-balance')).toContainText('36 000.00 ₽');

    // Inline comment + category edit directly inside account statement and verify reload persistence
    const firstAccRow = page.getByTestId('account-tx-list').locator('[data-testid^="tx-row-"]').first();
    await expect(firstAccRow).toBeVisible();
    const firstAccKey = (await firstAccRow.getAttribute('data-testid')).replace(/^tx-row-/, '');

    await page.getByTestId(`cat-badge-${firstAccKey}`).click();
    const catSelect = page.getByTestId(`cat-select-${firstAccKey}`);
    await expect(catSelect).toBeVisible();
    const nonEmptyCatVal = await catSelect.locator('option:not([value=""])').first().getAttribute('value');
    await catSelect.selectOption(nonEmptyCatVal);
    await expect(page.getByTestId(`cat-badge-${firstAccKey}`)).toBeVisible();

    const accSignature = 'Подписано прямо из выписки счёта';
    const accCommentTrigger = page.locator(`[data-testid="comment-add-${firstAccKey}"], [data-testid="comment-display-${firstAccKey}"]`);
    await accCommentTrigger.click();
    await page.getByTestId(`comment-input-${firstAccKey}`).fill(accSignature);
    await page.getByTestId(`comment-save-${firstAccKey}`).click();
    await expect(page.getByTestId(`comment-display-${firstAccKey}`)).toHaveText(accSignature);
    await expect(page.getByTestId(`comment-signer-${firstAccKey}`)).toContainText('Подписал: Алексей');

    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByTestId('account-statement-screen')).toBeVisible();
    await expect(page.getByTestId(`comment-display-${firstAccKey}`)).toHaveText(accSignature);
    await captureStep(page, '12-account-statement-admin.png', externalRequests);

    // Mobile account statement check (400x850)
    await page.setViewportSize({ width: 400, height: 850 });
    await captureStep(page, '13-mobile-account-statement.png', externalRequests);
    await page.setViewportSize({ width: 1440, height: 920 });

    // Transactions filters (tx-member-filter + tx-denom-filter + tx-open-account-btn)
    await page.getByTestId('nav-transactions').click();
    await expect(page.getByTestId('tx-member-filter')).toBeVisible();
    await expect(page.getByTestId('tx-denom-filter')).toBeVisible();
    await page.getByTestId('tx-member-filter').selectOption(mariaOptionVal);
    await page.getByTestId('tx-denom-filter').selectOption('urub');
    await expect(page.getByTestId('tx-open-account-btn')).toBeVisible();
    await expect(page.getByTestId('tx-list')).toContainText('Семейный бюджет Марии');
    await captureStep(page, '14-transactions-filtered.png', externalRequests);

    // Verify admin CB visibility toggle is OFF by default in #treasury (desktop 1440x920 and mobile 400x850)
    await page.getByTestId('nav-treasury').click();
    await expect(page.getByTestId('toggle-show-cb-accounts')).toBeVisible();
    await expect(page.getByTestId('toggle-show-cb-accounts')).not.toBeChecked();
    await captureStep(page, '15a-admin-cb-toggle-off.png', externalRequests);
    await page.setViewportSize({ width: 400, height: 850 });
    await expect(page.getByTestId('toggle-show-cb-accounts')).toBeVisible();
    await captureStep(page, '15a-mobile-admin-cb-toggle-off.png', externalRequests);
    await page.setViewportSize({ width: 1440, height: 920 });

    // -------------------------------------------------------------------------
    // Scenario 9: Parent role ("Мой кошелёк") — Maria (default: CB accounts hidden)
    // -------------------------------------------------------------------------
    const parentCtx = await browser.newContext({ viewport: { width: 1440, height: 920 } });
    const parentPage = await parentCtx.newPage();
    attachNetworkGuard(parentPage, externalRequests);
    try {
      await parentPage.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
      await parentPage.getByTestId('auth-login-input').fill('maria');
      await parentPage.getByTestId('auth-password-input').fill('password123');
      await parentPage.getByTestId('auth-login-submit').click();

      await expect(parentPage.getByTestId('session-user-name')).toHaveText('Мария');
      await expect(parentPage.getByTestId('parent-wallet-view')).toBeVisible();
      await expect(parentPage.getByTestId('parent-wallet-hero')).toBeVisible();
      await expect(parentPage.getByTestId('parent-family-overview')).toBeVisible();
      await expect(parentPage.getByTestId('nav-treasury')).toBeHidden();
      await expect(parentPage.getByTestId('dashboard-treasury-panel')).toHaveCount(0);
      // By default (show_cb_accounts_to_parents = false), admin card is hidden from parent overview
      await expect(parentPage.getByTestId(`member-card-${adminId}`)).toHaveCount(0);
      await captureStep(parentPage, '15-role-parent-wallet.png', externalRequests);

      // Direct navigation to admin's account statement must render role-forbidden-card
      await parentPage.goto(`${BASE_URL}/#account/${adminId}/urub`, { waitUntil: 'networkidle' });
      await expect(parentPage.getByTestId('role-forbidden-card')).toBeVisible();
      await captureStep(parentPage, '15b-parent-admin-account-forbidden.png', externalRequests);

      // Back to dashboard and click Maria's own RUB account -> statement (without account-action-mint)
      await parentPage.getByTestId('nav-dashboard').click();
      await parentPage.locator('[data-own-account="urub"]').click();
      await expect(parentPage.getByTestId('account-statement-screen')).toBeVisible();
      await expect(parentPage.getByTestId('account-balance')).toContainText('10 000.00 ₽');
      await expect(parentPage.getByTestId('account-action-mint')).toHaveCount(0);
      await expect(parentPage.getByTestId('account-action-transfer')).toBeVisible();
      await expect(parentPage.getByTestId('account-action-expense')).toBeVisible();
      await expect(parentPage.getByTestId('account-tx-list')).toContainText('Семейный бюджет Марии');
      // Shared transfer from admin must still show counterparty display name
      await expect(parentPage.getByTestId('account-tx-list')).toContainText('Алексей');

      // Back to dashboard and click child's bonus account from family overview
      await parentPage.getByTestId('account-back-btn').click();
      await expect(parentPage.getByTestId('parent-family-overview')).toBeVisible();
      const childCard = parentPage.getByTestId('parent-family-overview').locator('[data-testid^="member-card-"]', { hasText: 'Дима' });
      const childCardTestId = await childCard.getAttribute('data-testid');
      const childId = childCardTestId.replace(/^member-card-/, '');
      await parentPage.getByTestId(`account-card-${childId}-ubonus`).click();
      await expect(parentPage.getByTestId('account-statement-screen')).toBeVisible();
      await expect(parentPage.getByTestId('account-owner-name')).toContainText('Дима');
      await expect(parentPage.getByTestId('account-currency-badge')).toContainText('BONUS');
      await expect(parentPage.getByTestId('account-balance')).toContainText('30 ★');

      // Admin enables show_cb_accounts_to_parents = true -> parent sees CB accounts via sidebar navigation
      await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/v1/family/settings') && r.request().method() === 'PUT' && r.status() === 200),
        page.getByTestId('toggle-show-cb-accounts').check(),
      ]);
      await expect(page.getByTestId('toggle-show-cb-accounts')).toBeChecked();
      await captureStep(page, '15c-admin-cb-toggle-on.png', externalRequests);

      await parentPage.getByTestId('nav-dashboard').click();
      await expect(parentPage.getByTestId('parent-family-overview')).toBeVisible();
      await expect(parentPage.getByTestId(`member-card-${adminId}`)).toBeVisible();
      await captureStep(parentPage, '15d-parent-wallet-cb-visible.png', externalRequests);

      await parentPage.getByTestId(`account-card-${adminId}-urub`).click();
      await expect(parentPage.getByTestId('account-statement-screen')).toBeVisible();
      await expect(parentPage.getByTestId('account-owner-name')).toContainText('Алексей');
      await captureStep(parentPage, '15e-parent-admin-statement-visible.png', externalRequests);

      // Select admin in #transactions and #reports filters while CB is visible
      await parentPage.getByTestId('nav-transactions').click();
      await parentPage.getByTestId('tx-member-filter').selectOption(adminId);
      await expect(parentPage.getByTestId('tx-member-filter')).toHaveValue(adminId);
      await parentPage.getByTestId('nav-reports').click();
      await parentPage.locator('[data-action="rep-slice"][data-slice="relative"]').click();
      await parentPage.locator(`[data-action="rep-member"][data-member-id="${adminId}"]`).click();

      // Admin disables show_cb_accounts_to_parents = false -> sidebar navigation immediately hides CB and resets filters without 403
      await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/v1/family/settings') && r.request().method() === 'PUT' && r.status() === 200),
        page.getByTestId('toggle-show-cb-accounts').uncheck(),
      ]);
      await expect(page.getByTestId('toggle-show-cb-accounts')).not.toBeChecked();

      await parentPage.getByTestId('nav-dashboard').click();
      await expect(parentPage.getByTestId('parent-family-overview')).toBeVisible();
      await expect(parentPage.getByTestId(`member-card-${adminId}`)).toHaveCount(0);

      const txNavResPromise = parentPage.waitForResponse((r) => r.url().includes('/api/v1/dashboard') && r.status() === 200);
      await parentPage.getByTestId('nav-transactions').click();
      await txNavResPromise;
      await expect(parentPage.getByTestId('tx-member-filter')).toHaveValue('');

      const repNavResPromise = parentPage.waitForResponse((r) => r.url().includes('/api/v1/reports'));
      await parentPage.getByTestId('nav-reports').click();
      const repNavRes = await repNavResPromise;
      expect(repNavRes.status()).toBe(200);
      await expect(parentPage.locator(`[data-action="rep-member"][data-member-id="${adminId}"]`)).toHaveCount(0);

      await parentPage.goto(`${BASE_URL}/#account/${adminId}/urub`, { waitUntil: 'networkidle' });
      await expect(parentPage.getByTestId('role-forbidden-card')).toBeVisible();
    } finally {
      await parentCtx.close();
    }

    // -------------------------------------------------------------------------
    // Scenario 10: Child role ("Детский кошелёк" via PIN) — Dima
    // -------------------------------------------------------------------------
    const dimaCtx = await browser.newContext({ viewport: { width: 1440, height: 920 } });
    const dimaPage = await dimaCtx.newPage();
    attachNetworkGuard(dimaPage, externalRequests);
    try {
      await dimaPage.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
      await dimaPage.getByTestId('auth-tab-kid').click();
      await dimaPage.getByTestId('auth-pin-input').fill('2468');
      await dimaPage.getByTestId('auth-pin-submit').click();

      await expect(dimaPage.getByTestId('session-user-name')).toHaveText('Дима');
      await expect(dimaPage.getByTestId('child-wallet-view')).toBeVisible();
      await expect(dimaPage.getByTestId('child-wallet-hero')).toBeVisible();
      await expect(dimaPage.getByTestId('child-tasks-widget')).toBeVisible();
      await expect(dimaPage.getByTestId('child-convert-widget')).toBeVisible();
      await expect(dimaPage.getByTestId('child-piggy-widget')).toBeVisible();

      // Adult/admin nav items and grand total must be hidden
      await expect(dimaPage.getByTestId('nav-treasury')).toBeHidden();
      await expect(dimaPage.getByTestId('nav-family')).toBeHidden();
      await expect(dimaPage.getByTestId('nav-reports')).toBeHidden();
      await expect(dimaPage.getByTestId('family-grand-total')).toHaveCount(0);
      await captureStep(dimaPage, '16-role-child-wallet.png', externalRequests);

      // Direct navigation to foreign account renders role-forbidden-card
      await dimaPage.goto(`${BASE_URL}/#account/${adminId}/urub`, { waitUntil: 'networkidle' });
      await expect(dimaPage.getByTestId('role-forbidden-card')).toBeVisible();
      await dimaPage.getByTestId('nav-dashboard').click();

      // Child clicks own RUB account -> statement
      await dimaPage.locator('[data-own-account="urub"]').click();
      await expect(dimaPage.getByTestId('account-statement-screen')).toBeVisible();
      await expect(dimaPage.getByTestId('account-qr-code').locator('svg')).toBeVisible();
      await expect(dimaPage.getByTestId('account-action-mint')).toHaveCount(0);

      // Child switches to own BONUS account -> sees bonus_reward + bonus_convert & convert action
      await dimaPage.getByTestId('account-back-btn').click();
      await dimaPage.locator('[data-own-account="ubonus"]').click();
      await expect(dimaPage.getByTestId('account-statement-screen')).toBeVisible();
      await expect(dimaPage.getByTestId('account-balance')).toContainText('30 ★');
      await expect(dimaPage.getByTestId('account-action-convert')).toBeVisible();
      await expect(dimaPage.getByTestId('account-tx-list')).toContainText('Хорошее поведение');
      await captureStep(dimaPage, '17-account-statement-child-bonus.png', externalRequests);

      // Direct navigation to forbidden adult route renders role-forbidden-card
      await dimaPage.goto(`${BASE_URL}/#reports`, { waitUntil: 'networkidle' });
      await expect(dimaPage.getByTestId('role-forbidden-card')).toBeVisible();

      // Child mobile dashboard check (400x850)
      await dimaPage.setViewportSize({ width: 400, height: 850 });
      await dimaPage.getByTestId('nav-dashboard').click();
      await expect(dimaPage.getByTestId('child-wallet-view')).toBeVisible();
      await captureStep(dimaPage, '18-mobile-child-wallet.png', externalRequests);
    } finally {
      await dimaCtx.close();
    }
  } finally {
    await adminCtx.close();
  }
});
