import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://127.0.0.1:19779';
const KEY = process.env.KEY || '123456';

const errors = [];
const consoleMsgs = [];

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => consoleMsgs.push(m.type() + ': ' + m.text()));

const result = { steps: [] };
const step = (name, data) => { result.steps.push({ name, ...data }); };

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForTimeout(800);

const loginTitle = await page.locator('#loginTitle').textContent().catch(() => null);
const loginHint = await page.locator('#loginHint').textContent().catch(() => null);
step('load', { url: page.url(), loginTitle, loginHint });
await page.screenshot({ path: 'shot-1-login.png' });

const setupVisible = await page.locator('#confirmWrap').isVisible().catch(() => false);
if (setupVisible) {
  await page.fill('#keyInput', KEY);
  await page.fill('#keyConfirm', KEY);
} else {
  await page.fill('#keyInput', KEY);
}
await page.click('#loginBtn');
await page.waitForTimeout(2500);

const appHidden = await page.locator('#appView').evaluate((el) => el.classList.contains('hidden'));
const loginHidden = await page.locator('#loginView').evaluate((el) => el.classList.contains('hidden'));
const loginMsg = await page.locator('#loginMsg').textContent().catch(() => '');
const statCount = await page.locator('#statGrid .stat').count();
const coreText = await page.locator('#coreText').textContent().catch(() => '');
step('login', { mode: setupVisible ? 'setup' : 'login', appHidden, loginHidden, loginMsg, statCount, coreText });
await page.screenshot({ path: 'shot-2-dashboard.png' });

if (!appHidden) {
  await page.click('aside a[data-view="profiles"]');
  await page.waitForTimeout(1200);
  const profileRows = await page.locator('#profileBody tr').count();
  const profileEmpty = await page.locator('#profileEmpty').isVisible();
  step('profiles', { profileRows, profileEmpty });
  await page.screenshot({ path: 'shot-3-profiles.png' });

  await page.click('aside a[data-view="dashboard"]');
  await page.waitForTimeout(500);

  await page.click('#themeBtn');
  await page.waitForTimeout(300);
  const theme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  step('theme', { theme });

  await page.click('#refreshBtn');
  await page.waitForTimeout(900);
  const toastVisible = await page.locator('#toast').isVisible();
  const toastText = await page.locator('#toast').textContent();
  step('refresh', { toastVisible, toastText });
  await page.screenshot({ path: 'shot-4-dark.png' });
}

result.errors = errors;
result.console = consoleMsgs.slice(-30);
console.log('E2E_RESULT ' + JSON.stringify(result));
await browser.close();
