import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://127.0.0.1:9777';
const KEY = process.env.KEY || '123456';

const errors = [];
const result = { steps: [] };
const step = (name, data) => { result.steps.push({ name, ...data }); };

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

const shot = (n) => page.screenshot({ path: 'shot-' + n + '.png' }).catch(() => {});

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForTimeout(600);
await page.fill('#keyInput', KEY);
await page.click('#loginBtn');
await page.waitForTimeout(2000);
step('login', {
  appVisible: await page.locator('#appView').isVisible(),
  statCount: await page.locator('#statGrid .stat').count(),
  msg: await page.locator('#loginMsg').textContent().catch(() => ''),
});
await shot('1-dashboard');

// 1) 导入节点
try {
  await page.click('aside a[data-view="profiles"]');
  await page.waitForTimeout(600);
  await page.click('#importProfilesBtn');
  await page.waitForTimeout(400);
  await page.fill('#f_content', 'vless://11111111-1111-1111-1111-111111111111@example.com:443?encryption=none&security=tls&sni=example.com&type=tcp#ImportTest');
  await page.click('#modalOk');
  await page.waitForTimeout(2000);
  await page.click('aside a[data-view="profiles"]');
  await page.waitForTimeout(1200);
  const rows = await page.locator('#profileBody tr').count();
  step('import', { rows, toast: await page.locator('#toast').textContent().catch(() => '') });
  await shot('2-profiles');
} catch (e) { step('import', { error: e.message }); }

// 2) 选择节点
try {
  const useBtn = page.locator('button[data-prof-action="select"]').first();
  const hasUse = await useBtn.count();
  if (hasUse) {
    await useBtn.click();
    await page.waitForTimeout(1800);
    step('select', { toast: await page.locator('#toast').textContent().catch(() => ''), clicked: true });
  } else {
    step('select', { clicked: false, reason: 'no selectable profile' });
  }
} catch (e) { step('select', { error: e.message }); }

// 3) 添加订阅
try {
  await page.click('aside a[data-view="subscriptions"]');
  await page.waitForTimeout(600);
  await page.click('#addSubBtn');
  await page.waitForTimeout(400);
  await page.fill('#f_remarks', 'E2E 订阅');
  await page.fill('#f_url', 'http://127.0.0.1:19999/sub');
  await page.click('#modalOk');
  await page.waitForTimeout(2000);
  const subRows = await page.locator('#subBody tr').count();
  step('add-sub', { subRows, toast: await page.locator('#toast').textContent().catch(() => '') });
  await shot('3-subscriptions');
} catch (e) { step('add-sub', { error: e.message }); }

// 4) 更新订阅并等待节点
try {
  const upd = page.locator('button[data-sub-action="update"]').first();
  if (await upd.count()) {
    await upd.click();
    await page.waitForTimeout(9000);
  }
  await page.click('aside a[data-view="profiles"]');
  await page.waitForTimeout(500);
  await page.click('#refreshProfilesBtn');
  await page.waitForTimeout(1500);
  step('subscription-update', { rows: await page.locator('#profileBody tr').count() });
} catch (e) { step('subscription-update', { error: e.message }); }

// 5) 日志
try {
  await page.click('aside a[data-view="logs"]');
  await page.waitForTimeout(1500);
  step('logs', { items: await page.locator('#logList .log-item').count(), text: (await page.locator('#logList').textContent()).slice(0, 80) });
  await shot('4-logs');
} catch (e) { step('logs', { error: e.message }); }

// 6) 主题
try {
  await page.click('aside a[data-view="dashboard"]');
  await page.waitForTimeout(400);
  await page.click('#themeBtn');
  await page.waitForTimeout(300);
  step('theme', { theme: await page.evaluate(() => document.documentElement.getAttribute('data-theme')) });
  await shot('5-dark');
} catch (e) { step('theme', { error: e.message }); }

result.errors = errors;
console.log('E2E_RESULT ' + JSON.stringify(result));
await browser.close();
