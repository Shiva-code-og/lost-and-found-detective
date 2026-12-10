import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium, devices } from 'playwright';
import { eventually, isolatedServer } from './test-server.mjs';

const server = await isolatedServer();
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const executablePath = process.env.CHROME_PATH || (existsSync(chrome) ? chrome : undefined);
const title = 'Amber Trailmark bottle';
let browser;
let page;
const errors = [];

const checkVisible = async (target) => target.waitFor({ state: 'visible', timeout: 12_000 });
async function switchRole(role) {
  const switcher = page.getByRole('button', { name: 'Switch demo role' });
  await switcher.click();
  await page.locator('.role-options').getByRole('button', { name: role, exact: true }).click();
  const heading = { 'Desk staff': 'Desk dashboard', Student: 'Dashboard', Finder: 'Finder dashboard' }[role];
  await checkVisible(page.getByRole('heading', { name: heading, exact: true }));
  await eventually(async () => (await switcher.innerText()).includes(role));
}

try {
  browser = await chromium.launch({ executablePath, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(server.url);
  await checkVisible(page.getByRole('heading', { name: /Lost something.*on campus/i }));
  await page.screenshot({ path: 'test-results/landing-desktop.png', fullPage: true, animations: 'disabled' });
  await page.locator('main').getByRole('link', { name: 'Open the demo' }).click();
  await page.waitForURL('**/sign-in');
  await checkVisible(page.getByRole('heading', { name: 'Choose a demo role' }));
  for (const role of ['Student', 'Finder', 'Desk staff']) {
    await checkVisible(page.getByRole('button', { name: role, exact: true }));
  }
  await page.getByRole('button', { name: 'Student', exact: true }).click();
  await page.waitForURL('**/dashboard');
  await checkVisible(page.getByRole('heading', { name: 'Dashboard', exact: true }));
  if (process.env.POLL_UPDATES === '1') {
    await checkVisible(page.getByText('Auto-refresh', { exact: true }));
    assert.equal((await page.request.get(`${server.url}/api/live`)).status(), 204);
  }
  await eventually(async () => {
    const { engine } = await page.evaluate(() => fetch('/api/state').then((r) => r.json()));
    return engine.mode === 'pretrained' && !engine.waiting && !engine.running;
  });
  await checkVisible(page.getByText('Match found', { exact: true }).first());
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: 'test-results/overview-desktop.png', fullPage: true, animations: 'disabled' });
  const nav = page.getByRole('navigation', { name: 'Workspace', exact: true });
  await nav.getByRole('link', { name: 'Data library' }).click();
  await page.waitForURL('**/open-data');
  await checkVisible(page.getByRole('heading', { name: 'Delhi Metro found items' }));
  await page.screenshot({ path: 'test-results/data-library.png', animations: 'disabled' });
  await page.getByLabel('Filter by item category').selectOption('Keys');
  await checkVisible(page.getByRole('region', { name: 'Public records' }).getByRole('heading', { name: /Key/i }).first());
  const [download] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('link', { name: 'Download filtered CSV' }).click(),
  ]);
  assert.equal(download.suggestedFilename(), 'delhi-metro-found-items.csv');
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Open workspace' }).click();
  await page.waitForURL('**/dashboard');

  const staffContext = await browser.newContext();
  const staffMonitor = await staffContext.newPage();
  await staffMonitor.goto(`${server.url}/desk/claims`);
  assert.equal(new URL(staffMonitor.url()).searchParams.get('next'), '/desk/claims');
  await staffMonitor.getByRole('button', { name: 'Desk staff', exact: true }).click();
  await staffMonitor.waitForURL('**/desk/claims');
  await checkVisible(staffMonitor.getByRole('heading', { name: 'Claims', exact: true }));

  const finderPage = await browser.newPage();
  await finderPage.goto(`${server.url}/handoffs`);
  await finderPage.getByRole('button', { name: 'Finder', exact: true }).click();
  await finderPage.waitForURL('**/handoffs');
  await checkVisible(finderPage.getByRole('heading', { name: 'My handoffs', exact: true }));
  await finderPage.close();

  const mobile = await browser.newContext({ ...devices['iPhone 13'], defaultBrowserType: undefined, permissions: ['camera'] });
  const phone = await mobile.newPage();
  phone.on('pageerror', (error) => errors.push(error.message));
  await phone.goto(server.url);
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'The mobile landing page overflows horizontally.');
  await phone.locator('main').getByRole('link', { name: 'Open the demo' }).click();
  await phone.getByRole('button', { name: 'Student', exact: true }).click();
  await checkVisible(phone.getByRole('heading', { name: 'Dashboard', exact: true }));
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'The phone view overflows horizontally.');
  await checkVisible(phone.getByRole('navigation', { name: 'Workspace' }).getByRole('link', { name: 'Data library' }));
  await checkVisible(phone.getByRole('link', { name: /^Open notifications/ }));
  await phone.screenshot({ path: 'test-results/overview-mobile.png', fullPage: true, animations: 'disabled' });
  await phone.getByRole('button', { name: 'Report a lost item' }).click();
  await checkVisible(phone.getByRole('dialog', { name: 'Report a lost item' }));
  const phoneDialog = phone.getByRole('dialog');
  await phoneDialog.getByRole('button', { name: 'Use sample report' }).click();
  await checkVisible(phoneDialog.getByRole('img', { name: 'Attached item' }));
  await phoneDialog.getByRole('button', { name: 'Retake photo' }).click();
  await checkVisible(phoneDialog.getByLabel('Camera preview'));
  const closeCamera = phoneDialog.getByRole('button', { name: 'Close camera' });
  const retakePhoto = phoneDialog.getByRole('button', { name: 'Retake photo' });
  await eventually(() => closeCamera.evaluate((button) => document.activeElement === button));
  await phone.keyboard.press('Escape');
  await eventually(() => retakePhoto.evaluate((button) => document.activeElement === button));
  await phone.keyboard.press('Enter');
  await checkVisible(phoneDialog.getByLabel('Camera preview'));
  await eventually(() => phoneDialog.getByRole('button', { name: 'Capture photo' }).evaluate((button) => {
    const footer = button.closest('dialog').querySelector('.dialog-actions').getBoundingClientRect();
    return !button.disabled && button.getBoundingClientRect().bottom <= footer.top;
  }));
  await phone.screenshot({ path: 'test-results/camera-mobile.png' });
  await phoneDialog.getByRole('button', { name: 'Capture photo' }).click();
  await checkVisible(phoneDialog.getByText('camera-photo.jpg'));
  await eventually(() => retakePhoto.evaluate((button) => document.activeElement === button));
  assert.ok(await phoneDialog.getByLabel('Camera preview').evaluate((video) => video.srcObject === null), 'The camera stream is still attached after capture.');
  assert.ok(await phoneDialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1), 'The phone form overflows horizontally.');
  await phone.screenshot({ path: 'test-results/report-mobile.png' });
  const cameraTitle = 'Mobile camera walkthrough photo';
  await phoneDialog.getByLabel('Item name').fill(cameraTitle);
  const [cameraReport] = await Promise.all([
    phone.waitForResponse((response) => response.url().endsWith('/api/reports') && response.request().method() === 'POST'),
    phoneDialog.getByRole('button', { name: 'Submit report' }).click(),
  ]);
  assert.equal(cameraReport.status(), 201);
  const cameraItem = await cameraReport.json();
  const cameraPhoto = await mobile.request.get(`${server.url}/api/reports/${cameraItem.id}/photo`);
  assert.equal(cameraPhoto.headers()['content-type'], 'image/webp');
  await mobile.close();

  await page.getByRole('button', { name: 'Report a lost item' }).click();
  await page.getByRole('button', { name: 'Use sample report' }).click();
  await checkVisible(page.getByRole('img', { name: 'Attached item' }));
  assert.equal(await page.getByLabel('Item name').inputValue(), title);
  await page.getByRole('button', { name: 'Submit report' }).click();
  const report = page.getByRole('dialog', { name: title });
  await checkVisible(report.getByText('A private match notification was sent', { exact: true }));
  await checkVisible(report.getByText(/Matching ranked/));
  await report.getByRole('button', { name: 'View matches' }).click();
  const notice = page.locator('article.notice').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  await notice.getByRole('button', { name: 'Verify ownership' }).click();
  let dialog = page.getByRole('dialog');
  await checkVisible(dialog.getByText('What unique marking, initials, or text are on the item?', { exact: true }));
  assert.ok(!(await dialog.innerText()).includes('PINE 7'));
  await dialog.getByLabel('Your answer').fill('MAPLE 9');
  await dialog.getByRole('button', { name: 'Submit evidence' }).click();
  await checkVisible(dialog.getByText('Evidence sent', { exact: true }));
  await checkVisible(staffMonitor.getByRole('heading', { name: title, exact: true }));
  await dialog.getByLabel('Your answer').fill('PINE 7');
  await dialog.getByLabel('Supporting evidence').fill('The carrying loop has a small diagonal repair on its inner edge.');
  await dialog.getByRole('button', { name: 'Add evidence' }).click();
  await checkVisible(dialog.getByText(/1 attempt remaining/));
  await dialog.getByRole('button', { name: 'Close dialog' }).click();

  await switchRole('Desk staff');
  await checkVisible(page.getByRole('heading', { name: 'Needs attention' }));
  await page.screenshot({ path: 'test-results/desk-overview.png', animations: 'disabled' });
  const deskPhoneContext = await browser.newContext({ ...devices['iPhone 13'], defaultBrowserType: undefined });
  try {
    const deskPhone = await deskPhoneContext.newPage();
    const deskPhoneLogin = await deskPhoneContext.request.post(`${server.url}/api/session/demo`, { data: { role: 'staff' } });
    assert.equal(deskPhoneLogin.status(), 200);
    await deskPhone.goto(`${server.url}/desk`);
    await checkVisible(deskPhone.getByRole('heading', { name: 'Needs attention' }));
    assert.ok(await deskPhone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'The mobile desk page overflows horizontally.');
    await deskPhone.screenshot({ path: 'test-results/desk-mobile.png', animations: 'disabled', fullPage: true });
    await deskPhone.getByRole('button', { name: 'Match review', exact: true }).click();
    await checkVisible(deskPhone.getByRole('table'));
    assert.ok(await deskPhone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'The mobile match table overflows horizontally.');
  } finally { await deskPhoneContext.close(); }
  await page.getByRole('button', { name: 'Check in an item' }).click();
  await page.waitForURL('**/desk/inventory?status=pending');
  assert.equal(await page.getByLabel('Filter inventory').inputValue(), 'pending');
  await checkVisible(page.getByRole('columnheader', { name: 'Status' }));
  await page.getByRole('button', { name: 'Match review', exact: true }).click();
  await page.waitForURL('**/desk/matches');
  await page.getByLabel('Filter match review').selectOption('borderline');
  await page.waitForURL('**/desk/matches?status=borderline');
  await checkVisible(page.getByRole('cell', { name: 'Needs review', exact: true }).first());
  await page.getByLabel('Filter match review').selectOption('active');
  await page.waitForURL('**/desk/matches?status=active');
  await page.screenshot({ path: 'test-results/desk-table.png', animations: 'disabled' });
  await page.getByRole('searchbox', { name: 'Search matches' }).fill(title);
  await page.locator('.desk-row').filter({ hasText: 'Amber Trailmark trail bottle' }).getByRole('button', { name: 'View signals' }).click();
  dialog = page.getByRole('dialog', { name: 'Match evidence' });
  await checkVisible(dialog.getByText('Photo similarity', { exact: true }));
  await checkVisible(dialog.getByText('MobileNetV2 · CPU', { exact: true }));
  await page.screenshot({ path: 'test-results/match-evidence.png' });
  await dialog.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Claims', exact: true }).click();
  const deskRow = page.locator('.desk-row').filter({ hasText: title });
  await deskRow.getByRole('button', { name: 'Review claim' }).click();
  dialog = page.getByRole('dialog', { name: 'Review claim' });
  await checkVisible(dialog.getByText('Different answer', { exact: true }));
  await checkVisible(dialog.getByText('Matches detail', { exact: true }));
  await dialog.getByRole('button', { name: 'Check in', exact: true }).click();
  const approve = dialog.getByRole('button', { name: 'Approve claim' });
  assert.ok(await approve.isDisabled());
  await dialog.getByLabel('Verification method').selectOption('digital');
  await dialog.getByLabel('Desk note').fill('Compared the marking and checked the repair in the carrying loop against the report.');
  await dialog.getByRole('checkbox', { name: /I compared the proof/ }).check();
  await dialog.getByRole('button', { name: 'Approve claim' }).click();
  await checkVisible(page.getByRole('dialog', { name: 'Confirm pickup' }));
  await page.getByRole('button', { name: 'Close dialog' }).click();

  await switchRole('Student');
  await nav.getByRole('link', { name: 'My claims' }).click();
  await page.waitForURL('**/claims');
  await notice.getByRole('button', { name: 'View pickup code' }).click();
  await checkVisible(page.getByText('One-time pickup code', { exact: true }));
  const code = await page.locator('.pickup-ticket > strong').innerText();
  assert.match(code, /^[0-9A-F]{8}$/);
  await page.getByRole('button', { name: 'Close dialog' }).click();

  await switchRole('Desk staff');
  await page.getByRole('button', { name: 'Open pickup queue' }).click();
  await page.waitForURL('**/desk/claims?status=ready');
  assert.equal(await page.getByLabel('Filter claims').inputValue(), 'ready');
  await deskRow.getByRole('button', { name: 'Confirm pickup' }).click();
  dialog = page.getByRole('dialog', { name: 'Confirm pickup' });
  await dialog.getByLabel('Pickup code').fill(code);
  assert.ok(await dialog.getByRole('button', { name: 'Confirm handoff' }).isDisabled());
  await dialog.getByRole('checkbox', { name: /I checked the claimant/ }).check();
  await dialog.getByRole('button', { name: 'Confirm handoff' }).click();
  await checkVisible(page.getByRole('dialog', { name: 'Handoff recorded' }).locator('.success-box').getByText('Item returned', { exact: true }));
  await page.screenshot({ path: 'test-results/handoff.png' });

  await page.getByRole('button', { name: 'Close dialog' }).click();
  await switchRole('Student');
  await page.getByRole('link', { name: /^Open notifications/ }).click();
  await notice.getByRole('button', { name: 'View claim' }).click();
  await checkVisible(page.getByRole('dialog').locator('.success-box').getByText('Item returned', { exact: true }));
  await checkVisible(staffMonitor.locator('.desk-row').filter({ hasText: title }).getByText('Returned', { exact: true }));
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await switchRole('Finder');
  await nav.getByRole('link', { name: 'My handoffs' }).click();
  await page.waitForURL('**/handoffs');
  await checkVisible(page.locator('.desk-row').filter({ hasText: 'Amber Trailmark trail bottle' }).getByText('Returned', { exact: true }));
  assert.equal(await nav.getByRole('link', { name: 'Desk dashboard' }).count(), 0);
  await page.goto(`${server.url}/desk/inventory`);
  await page.waitForURL('**/finder');
  await checkVisible(page.getByRole('heading', { name: 'Finder dashboard', exact: true }));
  assert.deepEqual(errors, []);
  console.log('Browser passed: public data filter and CSV, mobile webcam capture and upload, role-specific navigation, two-window updates, and full recovery with proof review and identity-checked pickup.');
} catch (failure) {
  await page?.screenshot({ path: 'test-results/browser-failure.png', fullPage: true }).catch(() => {});
  console.error(server.logs());
  throw failure;
} finally {
  await browser?.close();
  await server.stop();
}
