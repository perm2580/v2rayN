'use strict';

const TOKEN_KEY = 'v2nd_token';
const NAV_KEY = 'v2nd_nav_collapsed';
const THEME_KEY = 'v2nd_theme';

let token = localStorage.getItem(TOKEN_KEY) || '';
let setupInfo = { setupRequired: false, setupAllowedFromThisRequest: false, environmentKeyConfigured: false };
let lastStatus = null;
let subsCache = [];
let profilesCache = [];
let groupsCache = [];
let logsTimer = null;
let settingsState = null;
let settingsDirty = false;
let webdavState = null;
let profileSeqMap = new Map();
let selectedProfileId = '';
let profileSortMode = 'default';
let profileSearch = '';
let testState = null;
let httpsInfo = null;
let invalidIds = new Set();
let routingProfiles = [];
let currentProfileCache = null;
let proxyMode = 'rule';
let proxyModeBusy = false;
let lastRuleRoutingId = localStorage.getItem('v2nd_rule_routing') || '';
const INVALID_KEY = 'v2nd_invalid_ids';
const NOTIFY_KEY = 'v2nd_notifications';
const NOTIFY_COUNT_KEY = 'v2nd_notify_count';
const NOTIFY_COUNTS = [5, 10, 20, 50];
let notifyHistory = [];
let notifyUnread = 0;
let notifyCount = parseInt(localStorage.getItem(NOTIFY_COUNT_KEY) || '10', 10);
if (NOTIFY_COUNTS.indexOf(notifyCount) < 0) notifyCount = 10;
try {
  notifyHistory = JSON.parse(localStorage.getItem(NOTIFY_KEY) || '[]') || [];
} catch (e) { notifyHistory = []; }
try {
  (JSON.parse(localStorage.getItem(INVALID_KEY) || '[]') || []).forEach((id) => invalidIds.add(String(id)));
} catch (e) { /* ignore */ }
function persistInvalidIds() {
  try { localStorage.setItem(INVALID_KEY, JSON.stringify([...invalidIds])); } catch (e) { /* ignore */ }
}

const $ = (id) => document.getElementById(id);
const isMobile = () => window.matchMedia('(max-width: 820px)').matches;

const SUN_ICON = '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.4M12 19.1v2.4M2.5 12h2.4M19.1 12h2.4M5.2 5.2l1.7 1.7M17.1 17.1l1.7 1.7M18.8 5.2l-1.7 1.7M6.9 17.1l-1.7 1.7"/>';
const MOON_ICON = '<path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5 8.5 8.5 0 1 0 20.5 14.2Z"/>';

function applyTheme(theme) {
  const dark = theme === 'dark';
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  const icon = $('themeIcon');
  if (icon) icon.innerHTML = dark ? MOON_ICON : SUN_ICON;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#0e1117' : '#f4f6fb');
}

function toggleTheme() {
  const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  localStorage.setItem(THEME_KEY, next);
  applyTheme(next);
}

function toast(text, ms) {
  const el = $('toast');
  if (!el) return;
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), ms || 2800);
  pushNotification(text);
}

function persistNotifications() {
  try { localStorage.setItem(NOTIFY_KEY, JSON.stringify(notifyHistory.slice(0, 100))); } catch (e) { /* ignore */ }
}

function pushNotification(text) {
  const msg = String(text == null ? '' : text).trim();
  if (!msg) return;
  notifyHistory.unshift({ t: Date.now(), text: msg });
  if (notifyHistory.length > 100) notifyHistory.length = 100;
  notifyUnread += 1;
  persistNotifications();
  renderNotificationList();
}

function setNotifyCount(n) {
  const v = Number(n);
  notifyCount = NOTIFY_COUNTS.indexOf(v) >= 0 ? v : 10;
  try { localStorage.setItem(NOTIFY_COUNT_KEY, String(notifyCount)); } catch (e) { /* ignore */ }
  renderNotificationList();
}

function clearNotifications() {
  notifyHistory = [];
  notifyUnread = 0;
  try { localStorage.removeItem(NOTIFY_KEY); } catch (e) { /* ignore */ }
  renderNotificationList();
}

function renderNotificationList() {
  const list = $('bellList');
  if (!list) return;
  const items = notifyHistory.slice(0, notifyCount);
  list.innerHTML = items.length
    ? items.map((n) => {
      const time = new Date(n.t).toLocaleTimeString('zh-CN', { hour12: false });
      return '<div class="notice"><div><div>' + escapeHtml(n.text) + '</div><div class="notice-time">' + time + '</div></div></div>';
    }).join('')
    : '<div class="notice">暂无通知</div>';
  const dot = $('bellDot');
  if (dot) dot.classList.toggle('hidden', notifyUnread === 0 || items.length === 0);
}

function showAlert(text) {
  const bar = $('alertBar');
  if (!bar) return;
  $('alertText').textContent = text;
  bar.classList.remove('hidden');
}

function hideAlert() {
  const bar = $('alertBar');
  if (bar) bar.classList.add('hidden');
}

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function errText(data, res) {
  if (data && (data.code || data.messageKey || data.error)) {
    return data.code || data.messageKey || data.error;
  }
  return 'HTTP ' + (res ? res.status : '?');
}

async function api(path, options) {
  const opts = Object.assign({ headers: {} }, options || {});
  opts.headers = Object.assign({}, opts.headers);
  if (opts.body && typeof opts.body !== 'string') {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(opts.body);
  }
  if (token) opts.headers['Authorization'] = 'Bearer ' + token;
  const res = await fetch(path, opts);
  let data = null;
  const text = await res.text();
  if (text) {
    try { data = JSON.parse(text); } catch (e) { data = { raw: text }; }
  }
  const isAuthCall = path.indexOf('/api/auth/login') === 0 || path.indexOf('/api/setup') === 0;
  if (res.status === 401 && !isAuthCall) {
    token = '';
    localStorage.removeItem(TOKEN_KEY);
    showLogin();
    throw new Error('登录已失效，请重新登录');
  }
  if (!res.ok) throw new Error(errText(data, res));
  return data;
}

function pick(obj) {
  for (let i = 1; i < arguments.length; i++) {
    const key = arguments[i];
    if (obj && obj[key] !== undefined && obj[key] !== null) return obj[key];
  }
  return undefined;
}
function num(v) {
  const n = Number(v);
  return isFinite(n) ? n : 0;
}
function clampInt(v, def) {
  const n = parseInt(v, 10);
  return isFinite(n) ? n : def;
}

/* ---------- 登录 / 初始化 ---------- */

function showLogin() {
  $('appView').classList.add('hidden');
  $('loginView').classList.remove('hidden');
  $('loginMsg').textContent = '';
  $('loginMsg').className = 'msg';
  $('keyInput').value = '';
  $('keyConfirm').value = '';
}

async function detectSetup() {
  try {
    const st = await api('/api/setup/status');
    setupInfo = {
      setupRequired: !!(st && st.setupRequired),
      setupAllowedFromThisRequest: !!(st && st.setupAllowedFromThisRequest),
      environmentKeyConfigured: !!(st && st.environmentKeyConfigured),
    };
  } catch (e) {
    setupInfo = { setupRequired: false, setupAllowedFromThisRequest: false, environmentKeyConfigured: false };
  }
  const needSetup = setupInfo.setupRequired;
  $('confirmWrap').classList.toggle('hidden', !needSetup);
  $('loginTitle').textContent = needSetup ? '初始化管理密码' : 'v2rayND 控制台';
  if (needSetup && !setupInfo.setupAllowedFromThisRequest) {
    $('loginHint').textContent = '当前访问来源不允许在网页内初始化密码，请在容器环境变量设置 V2RAYN_WEB_API_KEY 后重启（本镜像默认 123456）。';
    $('loginBtn').textContent = '设置并登录';
  } else if (needSetup) {
    $('loginHint').textContent = '首次使用，请设置管理密码（至少 6 位）';
    $('loginBtn').textContent = '设置并登录';
  } else {
    $('loginHint').textContent = '请输入管理密码登录';
    $('loginBtn').textContent = '登录';
  }
  $('keyInput').setAttribute('autocomplete', needSetup ? 'new-password' : 'current-password');
}

async function doLogin() {
  const key = $('keyInput').value;
  const msg = $('loginMsg');
  msg.className = 'msg';
  if (!key) {
    msg.textContent = '请输入管理密码';
    msg.classList.add('err');
    return;
  }
  if (setupInfo.setupRequired && key.length < 6) {
    msg.textContent = '密码至少 6 位';
    msg.classList.add('err');
    return;
  }
  if (setupInfo.setupRequired && !setupInfo.setupAllowedFromThisRequest) {
    msg.textContent = '当前来源无法在网页初始化，请在容器设置 V2RAYN_WEB_API_KEY 后重启。';
    msg.classList.add('err');
    return;
  }
  $('loginBtn').disabled = true;
  try {
    let data;
    if (setupInfo.setupRequired) {
      const confirmKey = $('keyConfirm').value;
      if (confirmKey !== key) throw new Error('两次输入的密码不一致');
      data = await api('/api/setup', { method: 'POST', body: { key, confirmKey } });
    } else {
      data = await api('/api/auth/login', { method: 'POST', body: { key } });
    }
    const t = (data && data.data && data.data.token) || (data && data.token);
    if (!t) throw new Error('登录响应缺少 token');
    token = t;
    localStorage.setItem(TOKEN_KEY, t);
    hideAlert();
    await enterApp();
  } catch (e) {
    const m = e.message === 'management_key_invalid' ? '密码错误' : e.message;
    msg.textContent = m;
    msg.classList.add('err');
  } finally {
    $('loginBtn').disabled = false;
  }
}

async function doLogout() {
  closeMenus();
  try { await api('/api/auth/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
  token = '';
  localStorage.removeItem(TOKEN_KEY);
  stopLogsTimer();
  endTest(false);
  showLogin();
}

/* ---------- 视图切换 ---------- */

const VIEWS = ['dashboard', 'subscriptions', 'profiles', 'logs', 'settings', 'https', 'about'];

async function enterApp() {
  $('loginView').classList.add('hidden');
  $('appView').classList.remove('hidden');
  await Promise.all([loadStatus(), loadSubscriptions(), loadGroups(), loadGroupsAndProfiles(), loadSettings(), loadHttps(), loadRoutingModes()]);
}

function switchView(name) {
  VIEWS.forEach((v) => {
    const el = $('view-' + v);
    if (el) el.classList.toggle('hidden', v !== name);
  });
  document.querySelectorAll('aside a').forEach((a) => {
    a.classList.toggle('active', a.dataset.view === name);
  });
  document.body.classList.remove('nav-open');
  closeMenus();
  window.scrollTo(0, 0);
  if (name === 'dashboard') { loadStatus(); loadRoutingModes(); }
  if (name === 'subscriptions') loadSubscriptions();
  if (name === 'profiles') { loadGroups(); loadProfiles(); }
  if (name === 'settings') { loadSettings(); loadRoutingModes(); }
  if (name === 'https') loadHttps();
  if (name === 'about') { loadAbout(); loadWebdav(); }
  if (name === 'logs') { loadLogs(); startLogsTimer(); } else { stopLogsTimer(); }
}

function openMenu(panelId) {
  const target = $(panelId);
  if (!target) return;
  const willOpen = !target.classList.contains('open');
  closeMenus();
  if (willOpen) target.classList.add('open');
}

function closeMenus() {
  ['bellPanel', 'userPanel'].forEach((id) => { const el = $(id); if (el) el.classList.remove('open'); });
}

/* ---------- 通用弹窗 ---------- */

let modalHandler = null;

function openModal(title, bodyHtml, okText, handler, wide) {
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = bodyHtml;
  $('modalOk').textContent = okText || '确定';
  $('modalOk').disabled = false;
  $('modalCard').classList.toggle('wide', !!wide);
  modalHandler = handler;
  $('modal').classList.remove('hidden');
}

function closeModal() {
  $('modal').classList.add('hidden');
  $('modalBody').innerHTML = '';
  $('modalCard').classList.remove('wide');
  modalHandler = null;
}

async function submitModal() {
  if (!modalHandler) return;
  $('modalOk').disabled = true;
  try {
    const keep = await modalHandler();
    if (keep !== false) closeModal();
  } catch (e) {
    toast(e.message);
  } finally {
    $('modalOk').disabled = false;
  }
}

/* ---------- 仪表盘 ---------- */

const STAT_ICONS = {
  node: '<circle cx="12" cy="12" r="2.8"/><path d="M12 3v6M12 15v6M3 12h6M15 12h6"/>',
  ip: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.6 3.6 5.5 3.6 8.5S14.4 18.4 12 20.5M12 3.5C9.6 6.1 8.4 9 8.4 12s1.2 5.9 3.6 8.5"/>',
  sub: '<rect x="4" y="4" width="16" height="5" rx="1.5"/><rect x="4" y="13" width="16" height="7" rx="1.5"/>',
  traffic: '<path d="M8 7l4-4 4 4M12 3v10M16 17l-4 4-4-4M12 21V11"/>',
  port: '<rect x="3.5" y="8.5" width="17" height="7" rx="2"/><path d="M8 15.5v4M16 15.5v4"/>'
};

function findGlobalRouting() {
  return routingProfiles.find((p) => /全局|global/i.test(String(p.remarks || ''))) || null;
}

function findRuleRouting() {
  const global = findGlobalRouting();
  const isRule = (p) => !global || p.id !== global.id;
  return routingProfiles.find((p) => p.id === lastRuleRoutingId && isRule(p)) ||
    routingProfiles.find((p) => p.enabled && isRule(p)) ||
    routingProfiles.find(isRule) || null;
}

function renderModeButtons() {
  const global = findGlobalRouting();
  const rule = findRuleRouting();
  const set = (btn, mode, available) => {
    if (!btn) return;
    const active = proxyMode === mode;
    btn.classList.toggle('primary', active);
    btn.classList.toggle('ghost', !active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.title = available ? '' : (mode === 'global' ? '将自动创建全局路由配置' : '将自动创建规则路由配置');
  };
  set($('modeRuleBtn'), 'rule', !!rule);
  set($('modeGlobalBtn'), 'global', !!global);
  document.querySelectorAll('.mode-switch [data-mode]').forEach((btn) => {
    set(btn, btn.dataset.mode, btn.dataset.mode === 'global' ? !!global : !!rule);
  });
}

async function loadRoutingModes() {
  try {
    const res = await api('/api/settings/routing-profiles');
    routingProfiles = res.data || [];
    const active = routingProfiles.find((p) => p.isActive);
    const global = findGlobalRouting();
    if (active && global && active.id === global.id) {
      proxyMode = 'global';
    } else {
      proxyMode = 'rule';
      if (active) {
        lastRuleRoutingId = active.id;
        try { localStorage.setItem('v2nd_rule_routing', active.id); } catch (e) { /* ignore */ }
      }
    }
    renderModeButtons();
  } catch (e) { /* 非关键 */ }
}

async function setProxyMode(mode) {
  if (proxyModeBusy) return;
  if (proxyMode === mode) {
    toast(mode === 'global' ? '当前已是全局模式' : '当前已是规则模式');
    return;
  }
  proxyModeBusy = true;
  try {
    let url = '/api/settings/proxy-mode/' + encodeURIComponent(mode);
    if (mode === 'rule' && lastRuleRoutingId) {
      url += '?routingId=' + encodeURIComponent(lastRuleRoutingId);
    }
    const res = await api(url, { method: 'POST' });
    if (res && res.success === false) throw new Error(res.code || res.messageKey || '切换失败');
    await loadRoutingModes();
    toast(mode === 'global' ? '已切换全局模式' : '已切换规则模式');
    setTimeout(() => loadStatus(), 300);
  } catch (e) {
    toast('切换失败：' + e.message);
    await loadRoutingModes();
  } finally {
    proxyModeBusy = false;
  }
}

function renderDashboardStats(s) {
  const grid = $('statGrid');
  if (!grid || !s) return;
  const running = !!s.coreRunning;
  const traffic = s.traffic || null;
  const listeners = s.listeners || [];
  const mainListener = listeners.find((l) => l.name === 'local') || listeners[0];
  const current = profilesCache.find((p) => p.indexId === s.currentProfileId) ||
    profilesCache.find((p) => p.isCurrent) ||
    (currentProfileCache && currentProfileCache.indexId === s.currentProfileId ? currentProfileCache : null);
  const exitIp = current ? formatIpWithCountry(current.ipInfo) : '—';
  grid.innerHTML = [
    statCard({
      icon: 'node', k: '当前节点',
      v: s.currentProfileName || '未选择',
      sub: running ? ('内核 ' + (s.coreType || '-') + ' · 运行中') : '内核已停止',
      tone: running ? 'ok' : 'warn'
    }),
    statCard({
      icon: 'ip', k: '出口 IP',
      v: exitIp,
      sub: s.currentProfileId ? (current && current.ipInfo ? '当前节点出口' : '尚未获取出口 IP') : '未选择节点',
      tone: s.currentProfileId && current && current.ipInfo ? 'ok' : 'warn'
    }),
    statCard({
      icon: 'traffic', k: '上传 / 下载',
      v: traffic ? ('↑ ' + fmtBytes(traffic.proxyUp) + '  ↓ ' + fmtBytes(traffic.proxyDown)) : '—',
      sub: traffic ? '本次运行累计' : (running ? '统计未开启或暂无流量' : '内核未运行')
    }),
    statCard({
      icon: 'port', k: '监听端口',
      v: String(listeners.length || 0) + (listeners.length ? ' 个' : ''),
      sub: mainListener ? ((mainListener.listenAddress || '') + ':' + (mainListener.port || '')) : '暂无监听信息',
      tone: listeners.some((l) => l.listening) ? 'ok' : 'warn'
    })
  ].join('');
}

function statCard(o) {
  return '<article class="stat ' + (o.tone || '') + '">' +
    '<div class="stat-top"><span class="stat-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + (STAT_ICONS[o.icon] || '') + '</svg></span>' +
    '<span class="stat-k">' + escapeHtml(o.k) + '</span></div>' +
    '<div class="stat-v">' + escapeHtml(o.v) + '</div>' +
    (o.sub ? '<div class="stat-sub">' + escapeHtml(o.sub) + '</div>' : '') +
    '</article>';
}

function fmtBytes(n) {
  n = Number(n || 0);
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
  if (n < 1099511627776) return (n / 1073741824).toFixed(2) + ' GB';
  return (n / 1099511627776).toFixed(2) + ' TB';
}

function renderNotices() {
  renderNotificationList();
}

async function loadStatus() {
  try {
    const res = await api('/api/status');
    const s = res.data || {};
    lastStatus = s;
    if (s.currentProfileId) {
      const cached = profilesCache.find((p) => p.indexId === s.currentProfileId);
      if (cached) {
        currentProfileCache = cached;
      } else if (!currentProfileCache || currentProfileCache.indexId !== s.currentProfileId) {
        try {
          const cr = await api('/api/profiles?subscriptionId=');
          currentProfileCache = (cr.data || []).find((p) => p.indexId === s.currentProfileId) || null;
        } catch (e) {
          currentProfileCache = null;
        }
      }
    } else {
      currentProfileCache = null;
    }
    const running = !!s.coreRunning;
    $('coreDot').className = 'dot ' + (running ? 'on' : 'off');
    $('coreText').textContent = running ? ('运行中 · ' + (s.coreType || '')) : '已停止';
    $('coreStartBtn').disabled = running;
    $('coreStopBtn').disabled = !running;

    renderDashboardStats(s);
    const listeners = s.listeners || [];

    const dashWeb = $('dashWeb');
    if (dashWeb) dashWeb.textContent = s.webVersion || '-';
    const dashRuntime = $('dashRuntime');
    if (dashRuntime) dashRuntime.textContent = s.runtime || '-';
    const dashCore = $('dashCore');
    if (dashCore) dashCore.textContent = (s.coreType || '-') + (running ? ' · 运行中' : ' · 已停止');

    $('sideVersion').textContent = s.webVersion || '—';
    renderNotices(s, listeners);
  } catch (e) {
    if (e.message.indexOf('重新登录') === -1) toast('状态获取失败：' + e.message);
  }
}

/* ---------- 订阅 ---------- */

function formatUpdateTime(ts) {
  const n = Number(ts || 0);
  if (!n) return { date: '从未更新', time: '' };
  const d = new Date(n * 1000);
  if (isNaN(d.getTime())) return { date: '-', time: '' };
  const p = (v) => String(v).padStart(2, '0');
  return {
    date: d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()),
    time: p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()),
  };
}

async function loadSubscriptions() {
  const body = $('subBody');
  const empty = $('subEmpty');
  if (!body) return;
  body.innerHTML = '<tr><td colspan="4" class="muted">加载中…</td></tr>';
  try {
    const res = await api('/api/subscriptions');
    subsCache = (res.data || []).slice().sort((a, b) => (b.id === 'local') - (a.id === 'local'));
    empty.classList.toggle('hidden', subsCache.length > 0);
    body.innerHTML = subsCache.map((s) => {
      const t = formatUpdateTime(s.updateTime);
      const isLocal = s.id === 'local';
      return '<tr>' +
        '<td class="name-cell">' + escapeHtml(s.remarks || (isLocal ? '本地订阅' : s.id)) + '</td>' +
        '<td class="url-cell mono" title="' + escapeHtml(isLocal ? '本地节点' : s.url) + '">' +
          (isLocal ? '<span class="badge">本地节点</span>' : escapeHtml(s.url)) + '</td>' +
        '<td class="time-cell"><span class="time-label">上次更新</span>' +
          '<span class="time-date">' + escapeHtml(t.date) + '</span>' +
          '<span class="time-time">' + escapeHtml(t.time) + '</span></td>' +
        '<td class="actions-cell"><span class="cell-actions">' +
        (isLocal ? '' : '<button class="sm ghost" data-sub-action="update" data-id="' + escapeHtml(s.id) + '">更新</button>') +
        '<button class="sm" data-sub-action="edit" data-id="' + escapeHtml(s.id) + '">编辑</button>' +
        (isLocal ? '' : '<button class="sm danger" data-sub-action="delete" data-id="' + escapeHtml(s.id) + '">删除</button>') +
        '</span></td></tr>';
    }).join('');
  } catch (e) {
    body.innerHTML = '';
    empty.classList.remove('hidden');
    empty.textContent = '订阅加载失败：' + e.message;
  }
}

function subModal(s) {
  const editing = !!s;
  const isLocal = editing && s.id === 'local';
  openModal(editing ? '编辑订阅' : '添加订阅',
    '<div class="field"><label for="f_remarks">名称</label>' +
    '<input id="f_remarks" placeholder="例如：机场 A" value="' + escapeHtml(editing ? s.remarks : '') + '"></div>' +
    (isLocal ? '' : '<div class="field"><label for="f_url">订阅链接</label>' +
    '<input id="f_url" placeholder="https://..." value="' + escapeHtml(editing ? s.url : '') + '"></div>') +
    '<div class="field"><label for="f_memo">备注（可选）</label>' +
    '<input id="f_memo" value="' + escapeHtml(editing ? (s.memo || '') : '') + '"></div>',
    editing ? '保存' : '添加',
    async () => {
      const remarks = $('f_remarks').value.trim();
      const url = isLocal ? '' : $('f_url').value.trim();
      const memo = $('f_memo').value.trim();
      if (!remarks) { toast('请填写名称'); return false; }
      if (!isLocal && !url) { toast('请填写订阅链接'); return false; }
      if (editing) {
        const payload = isLocal
          ? Object.assign({}, s, { remarks: remarks, memo: memo })
          : Object.assign({}, s, { remarks: remarks, url: url, memo: memo });
        await api('/api/subscriptions/' + encodeURIComponent(s.id), { method: 'PUT', body: payload });
        toast('订阅已保存');
      } else {
        const r = await api('/api/subscriptions', {
          method: 'POST',
          body: { remarks: remarks, url: url, memo: memo || null, enabled: true },
        });
        toast('订阅已添加，正在拉取节点…');
        const newId = r && r.data && (r.data.id || (r.data.data && r.data.data.id));
        if (newId) triggerSubUpdate(newId);
      }
      loadSubscriptions();
      if (!editing) setTimeout(() => { loadProfiles(); loadGroups(); loadStatus(); loadSubscriptions(); }, 5000);
    });
}

async function triggerSubUpdate(id) {
  if (id === 'local') return;
  try {
    await api('/api/subscriptions/' + encodeURIComponent(id) + '/update', { method: 'POST' });
    setTimeout(() => { loadProfiles(); loadGroups(); loadStatus(); loadSubscriptions(); }, 5000);
  } catch (e) {
    toast('更新失败：' + e.message);
  }
}

async function updateAllSubscriptions() {
  try {
    await api('/api/subscriptions/update', { method: 'POST', body: { subscriptionId: null, useProxy: false } });
    toast('已开始更新全部订阅，稍后自动刷新…', 3600);
    setTimeout(() => { loadProfiles(); loadGroups(); loadStatus(); loadSubscriptions(); }, 6000);
  } catch (e) {
    toast('更新失败：' + e.message);
  }
}

async function deleteSubscription(id) {
  if (id === 'local') { toast('本地订阅不可删除'); return; }
  const s = subsCache.find((x) => x.id === id);
  if (!confirm('删除订阅「' + (s ? s.remarks : id) + '」？')) return;
  try {
    await api('/api/subscriptions/' + encodeURIComponent(id), { method: 'DELETE' });
    toast('已删除');
    loadSubscriptions();
    loadGroups();
    loadProfiles();
    loadStatus();
  } catch (e) {
    toast('删除失败：' + e.message);
  }
}

/* ---------- 节点 ---------- */

function protocolLabel(v) {
  const s = String(v || '-');
  if (/^vMess$/i.test(s)) return 'VMess';
  if (/^vless$/i.test(s)) return 'VLESS';
  if (/^shadowsocks$/i.test(s)) return 'SS';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function delayText(d) {
  if (d > 0) return d + ' ms';
  if (d < 0) return '失败';
  return '未测';
}

const REGION_NAMES = (() => {
  try { return new Intl.DisplayNames(['zh-CN'], { type: 'region' }); } catch (e) { return null; }
})();

function parseIpInfo(raw) {
  let s = String(raw == null ? '' : raw).trim();
  // 去掉后端拼接的国旗 emoji（或纯国家代码）前缀，只保留 “(国家/城市) 返回信息”
  s = s.replace(/^(?:[\u{1F1E6}-\u{1F1FF}]{2}|[A-Za-z]{2})\s*(?=\()/u, '');
  const m = /^\(([^)]*)\)\s*(.*)$/.exec(s);
  return m ? { token: m[1].trim(), rest: m[2].trim() } : { token: '', rest: s };
}

function regionLabel(code) {
  const c = String(code || '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) return '';
  if (c === 'HK') return '香港';
  if (c === 'MO') return '澳门';
  try {
    if (REGION_NAMES) return REGION_NAMES.of(c) || c;
  } catch (e) { /* ignore */ }
  return c;
}

// 节点卡片：保留国家/城市代码和完整出口信息（去掉国旗 emoji）
function formatIp(ip) {
  const { token, rest } = parseIpInfo(ip);
  if (!rest) return '—';
  return token ? '(' + token + ') ' + rest : rest;
}

// 仪表盘：中文国家名 + (原始代码) + 返回信息；无法识别国家时显示空白 + (原始内容) + 返回信息
function formatIpWithCountry(ip) {
  const { token, rest } = parseIpInfo(ip);
  if (!rest) return '—';
  if (/^[A-Za-z]{2}$/.test(token)) {
    const code = token.toUpperCase();
    return regionLabel(code) + '(' + code + ') ' + rest;
  }
  return token ? '(' + token + ') ' + rest : rest;
}

function speedText(v, message, testing) {
  const n = Number(v || 0);
  if (n > 0) return n.toFixed(2) + ' MB/s';
  if (testing) return '测速中…';
  const m = String(message == null ? '' : message).trim();
  if (!m) return '—';
  if (/^(测试中|testing)\s*\.{0,3}$/i.test(m)) return '失败';
  if (/operation\s*canceled|operationcanceled|任务已取消|操作已取消/i.test(m)) return '超时';
  if (/^\d+(\.\d+)?$/.test(m)) return Number(m) > 0 ? Number(m).toFixed(2) + ' MB/s' : '失败';
  return m;
}

async function loadGroups() {
  try {
    const res = await api('/api/profile-groups');
    groupsCache = res.data || [];
    const sel = $('groupSelect');
    if (!sel) return;
    const current = groupsCache.find((g) => g.isCurrent) || groupsCache[0];
    sel.innerHTML = groupsCache.map((g) => {
      const name = g.id ? g.name || g.remarks || g.id : '全部节点';
      return '<option value="' + escapeHtml(g.id) + '"' + (g.isCurrent ? ' selected' : '') + '>' +
        escapeHtml(name) + '（' + (g.profileCount || 0) + '）</option>';
    }).join('');
    if (current && !groupsCache.some((g) => g.isCurrent)) sel.value = current.id;
    sel.dataset.current = current ? current.id : '';
  } catch (e) { /* 非关键 */ }
}

async function loadGroupsAndProfiles() {
  await loadGroups();
  await loadProfiles();
}

async function loadProfiles() {
  const list = $('profileList');
  const empty = $('profileEmpty');
  if (!list) return;
  if (!profilesCache.length) list.innerHTML = '<div class="empty-state">加载中…</div>';
  try {
    const res = await api('/api/profiles');
    profilesCache = res.data || [];
    profilesCache.forEach((p) => {
      if (!profileSeqMap.has(p.indexId)) profileSeqMap.set(p.indexId, profileSeqMap.size + 1);
    });
    const currentProfile = profilesCache.find((p) => p.isCurrent || (lastStatus && p.indexId === lastStatus.currentProfileId));
    if (currentProfile) currentProfileCache = currentProfile;
    if (selectedProfileId && !profilesCache.some((p) => p.indexId === selectedProfileId)) {
      selectedProfileId = '';
    }
    if (lastStatus) renderDashboardStats(lastStatus);
    invalidIds.forEach((id) => {
      const p = profilesCache.find((x) => x.indexId === id);
      if (!p || p.delay >= 0) invalidIds.delete(id);
    });
    persistInvalidIds();
    empty.classList.toggle('hidden', profilesCache.length > 0);
    renderProfileStats();
    renderProfiles();
  } catch (e) {
    list.innerHTML = '';
    empty.classList.remove('hidden');
    empty.textContent = '节点加载失败：' + e.message;
  }
}

function visibleProfiles() {
  const q = profileSearch.trim().toLowerCase();
  let arr = profilesCache.filter((p) => !q
    || String(p.remarks || '').toLowerCase().indexOf(q) >= 0
    || String(p.address || '').toLowerCase().indexOf(q) >= 0);
  if (profileSortMode === 'delay') {
    arr = arr.slice().sort((a, b) => {
      const ad = a.delay > 0 ? a.delay : 1e9;
      const bd = b.delay > 0 ? b.delay : 1e9;
      return ad - bd;
    });
  } else if (profileSortMode === 'speed') {
    arr = arr.slice().sort((a, b) => Number(b.speed || 0) - Number(a.speed || 0));
  }
  // 当前启用的节点始终置顶，其余保持所选排序；序号映射不变
  const current = arr.find((p) => p.isCurrent);
  return current ? [current].concat(arr.filter((p) => p !== current)) : arr;
}

function renderProfileStats() {
  const total = profilesCache.length;
  const ok = profilesCache.filter((p) => p.delay > 0).length;
  const fail = profilesCache.filter((p) => p.delay < 0).length;
  const untested = profilesCache.filter((p) => !p.delay).length;
  const el = $('profileStats');
  if (el) {
    el.innerHTML = '<span>共 <b>' + total + '</b> 个节点</span>' +
      '<span>可用 <b>' + ok + '</b></span>' +
      '<span class="' + (fail ? 'bad' : '') + '">失败 <b>' + fail + '</b></span>' +
      '<span>未测 <b>' + untested + '</b></span>';
  }
}

function profileCardHtml(p) {
  const seq = String(profileSeqMap.get(p.indexId) || 0).padStart(3, '0');
  const ip = formatIp(p.ipInfo);
  const testingSpeed = !!(testState && testState.action !== 'Realping' && testState.ids.indexOf(p.indexId) >= 0);
  const speed = speedText(p.speed, p.speedMessage, testingSpeed);
  const delay = delayText(p.delay);
  const delayTone = p.delay < 0 ? 'err' : (p.delay > 1200 ? 'orange' : (p.delay > 600 ? 'yellow' : (p.delay > 0 ? 'ok' : '')));
  return '<article class="pcard' + (p.isCurrent ? ' current' : '') + (p.indexId === selectedProfileId ? ' selected' : '') + '" data-id="' + escapeHtml(p.indexId) + '">' +
    '<div class="p-top">' +
      '<span class="p-seq">' + seq + '</span>' +
      '<div class="p-title">' +
        '<div class="p-name">' + escapeHtml(p.remarks || p.indexId) + '</div>' +
        '<div class="p-addr"><span class="p-proto">' + escapeHtml(protocolLabel(p.protocol)) + '</span>' +
          escapeHtml(p.address || '-') + ':' + escapeHtml(p.port || '') +
          (p.subscriptionName ? ' · ' + escapeHtml(p.subscriptionName) : '') + '</div>' +
      '</div>' +
      '<div class="p-side">' +
        '<div class="p-badges">' +
          (p.isCurrent ? '<span class="badge ok">当前</span>' : '') +
          '<span class="badge ' + delayTone + '">' + escapeHtml(delay) + '</span>' +
        '</div>' +
        '<div class="p-actions">' +
          '<span class="p-speed" title="下载速度：' + escapeHtml(speed) + '">下载速度：<b>' + escapeHtml(speed) + '</b></span>' +
          (p.isCurrent ? '' : '<button class="sm primary" data-prof-action="select" data-id="' + escapeHtml(p.indexId) + '">使用</button>') +
          '<button class="sm ghost act-ico" data-prof-action="latency" data-id="' + escapeHtml(p.indexId) + '" title="测延迟" aria-label="测延迟">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 5 13h6l-1 9 9-12h-6l1-8Z"/></svg></button>' +
          '<button class="sm ghost act-ico" data-prof-action="speed" data-id="' + escapeHtml(p.indexId) + '" title="测速" aria-label="测速">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 17a8.5 8.5 0 1 1 15 0"/><path d="M12 13.5 16 9"/><circle cx="12" cy="14" r="1.2"/></svg></button>' +
          '<button class="sm" data-prof-action="edit" data-id="' + escapeHtml(p.indexId) + '">编辑</button>' +
          '<button class="sm danger" data-prof-action="delete" data-id="' + escapeHtml(p.indexId) + '">删除</button>' +
        '</div>' +
      '</div>' +
    '</div>' +
    '<div class="p-metrics">' +
      '<span class="m ip"><span class="k">出口 IP</span><b title="' + escapeHtml(ip) + '">' + escapeHtml(ip) + '</b></span>' +
    '</div>' +
    '</article>';
}

function renderProfiles() {
  const list = $('profileList');
  if (!list) return;
  const arr = visibleProfiles();
  if (!arr.length) {
    list.innerHTML = '<div class="empty-state">' + (profilesCache.length ? '没有匹配的节点' : '还没有节点，请先添加订阅或导入节点。') + '</div>';
    return;
  }
  const valid = arr.filter((p) => !invalidIds.has(p.indexId));
  const invalid = arr.filter((p) => invalidIds.has(p.indexId));
  let html = valid.map(profileCardHtml).join('');
  if (invalid.length) {
    html += '<div class="invalid-card"><div class="invalid-head">无效 <span class="badge warn">' + invalid.length + '</span></div>' +
      '<div class="plist">' + invalid.map(profileCardHtml).join('') + '</div></div>';
  }
  list.innerHTML = html;
}

function openImportModal() {
  const groupOptions = (subsCache.length ? subsCache : [{ id: 'local', remarks: '本地订阅' }])
    .map((s) => '<option value="' + escapeHtml(s.id) + '"' + (s.id === 'local' ? ' selected' : '') + '>' + escapeHtml(s.remarks || s.id) + '</option>')
    .join('');
  openModal('导入节点',
    '<div class="field"><label for="f_group">导入到分组</label>' +
    '<select id="f_group" class="ctl">' + groupOptions + '</select></div>' +
    '<div class="field"><label for="f_content">粘贴分享链接或订阅内容</label>' +
    '<textarea id="f_content" style="min-height:180px" placeholder="支持每行一个 vmess:// / vless:// / trojan:// / ss:// 链接，或 Base64 订阅内容"></textarea></div>',
    '导入',
    async () => {
      const content = $('f_content').value.trim();
      if (!content) { toast('请粘贴内容'); return false; }
      const groupId = $('f_group').value || 'local';
      await api('/api/profiles/import', {
        method: 'POST',
        body: { content: content, subscriptionId: groupId, isSubscription: false },
      });
      toast('导入完成');
      loadProfiles();
      loadGroups();
      loadStatus();
    });
}

async function selectProfile(id) {
  try {
    await api('/api/profiles/' + encodeURIComponent(id) + '/select', { method: 'POST' });
    selectedProfileId = id;
    toast('已切换节点');
    loadProfiles();
    loadStatus();
  } catch (e) {
    toast('切换失败：' + e.message);
  }
}

async function testLatency(id) {
  try {
    await api('/api/profiles/' + encodeURIComponent(id) + '/latency', { method: 'POST' });
    toast('已开始真实连接测延迟…');
    setTimeout(loadProfiles, 2000);
  } catch (e) {
    toast('测延迟失败：' + e.message);
  }
}

async function testSpeed(id) {
  try {
    await api('/api/speedtests', { method: 'POST', body: { Action: 'Speedtest', ProfileIds: [id] } });
    beginTest('Speedtest', [id]);
  } catch (e) {
    toast('测速失败：' + e.message);
  }
}

async function runBatch(action) {
  const ids = visibleProfiles().filter((p) => p.canTest !== false && !invalidIds.has(p.indexId)).map((p) => p.indexId);
  if (!ids.length) { toast('当前没有可测试的节点'); return; }
  try {
    await api('/api/speedtests', { method: 'POST', body: { Action: action, ProfileIds: ids } });
    beginTest(action, ids);
  } catch (e) {
    toast((action === 'Realping' ? '测延迟' : '测速') + '失败：' + e.message);
  }
}

function testSignature(action, p) {
  return action === 'Realping'
    ? String(p.delay)
    : String(p.delay) + '|' + String(Number(p.speed || 0));
}

function beginTest(action, ids) {
  endTest(false);
  const baseline = new Map();
  profilesCache.forEach((p) => {
    if (ids.indexOf(p.indexId) >= 0) baseline.set(p.indexId, testSignature(action, p));
  });
  testState = { action: action, ids: ids, baseline: baseline, timer: null, lastOps: Date.now(), startedAt: Date.now(), seenRunning: false };
  $('testProgress').classList.remove('hidden');
  updateTestProgress(0);
  testState.timer = setInterval(pollTest, 1600);
  toast((action === 'Realping' ? '真实连接测延迟' : '测速') + '已开始（' + ids.length + ' 个节点）');
}

function updateTestProgress(done) {
  const g = testState;
  if (!g) return;
  const n = g.ids.length;
  const pct = n ? Math.round(done * 100 / n) : 0;
  $('testProgressText').textContent = (g.action === 'Realping' ? '测延迟' : '测速') + ' ' + done + '/' + n + ' · ' + pct + '%';
  $('testProgressBar').style.width = pct + '%';
}

async function pollTest() {
  if (!testState) return;
  await loadProfiles();
  if (!testState) return;
  let done = 0;
  testState.ids.forEach((id) => {
    const p = profilesCache.find((x) => x.indexId === id);
    if (!p) return;
    const cur = testSignature(testState.action, p);
    if (cur !== testState.baseline.get(id)) done++;
  });
  updateTestProgress(done);
  try {
    const res = await api('/api/operations');
    const ops = res.data || [];
    if (ops.indexOf('speedtest') >= 0) {
      testState.seenRunning = true;
    } else if (testState.seenRunning || Date.now() - testState.startedAt > 4000) {
      endTest(true);
    }
  } catch (e) { /* 继续保持 */ }
}

function endTest(finished) {
  if (!testState) return;
  clearInterval(testState.timer);
  testState = null;
  $('testProgress').classList.add('hidden');
  $('testProgressBar').style.width = '0';
  if (finished) {
    toast('测试完成');
    loadProfiles();
  }
}

async function stopTest() {
  try { await api('/api/speedtests', { method: 'DELETE' }); } catch (e) { /* ignore */ }
  try { await api('/api/latency/stop', { method: 'POST' }); } catch (e) { /* ignore */ }
  endTest(false);
  toast('已停止测试');
}

function parseJsonOrKeep(text, original) {
  const t = String(text || '').trim();
  if (!t) return original || null;
  try { return JSON.stringify(JSON.parse(t)); } catch (e) { throw new Error('JSON 格式错误，请检查'); }
}

async function editProfile(id) {
  try {
    const res = await api('/api/profiles/' + encodeURIComponent(id));
    const item = res.data || {};
    const networks = ['tcp', 'ws', 'grpc', 'httpupgrade', 'xhttp', 'kcp', 'quic', 'http'];
    if (networks.indexOf(item.network || '') < 0 && item.network) networks.unshift(item.network);
    const securities = ['', 'tls', 'reality'];
    if (securities.indexOf(item.streamSecurity || '') < 0 && item.streamSecurity) securities.push(item.streamSecurity);
    const transJson = item.transportExtra ? prettyJson(item.transportExtra) : '';
    const protoExtra = parseJsonObject(item.protoExtra);
    const ct = String(item.configType || '').toLowerCase();
    const isVmess = ct === 'vmess';
    const isVless = ct === 'vless';
    const isSs = ct === 'shadowsocks';
    const isSocks = ct === 'socks';
    const isHttp = ct === 'http';
    const isNaive = ct === 'naive';
    const passLabel = (isVmess || isVless) ? 'ID / UUID' : '密码';
    const sep = '<div class="form-sep"></div>';
    const body =
      (item.subid ? '<div class="warnbox"><div><b>订阅节点</b>：保存后会在下次订阅更新时被覆盖。建议只修改名称或另建节点。</div></div>' : '') +
      '<div class="fgrid">' +
        '<label class="f full"><span>名称</span><input id="e_remarks" value="' + escapeHtml(item.remarks || '') + '"></label>' +
        '<label class="f full"><span>地址</span><input id="e_address" value="' + escapeHtml(item.address || '') + '"></label>' +
        '<label class="f"><span>端口</span><input id="e_port" type="number" value="' + escapeHtml(item.port || '') + '"></label>' +
        '<label class="f"><span>协议</span><input value="' + escapeHtml(protocolLabel(item.configType)) + '" disabled></label>' +
        '<label class="f"><span>' + passLabel + '</span><input id="e_password" value="' + escapeHtml(item.password || '') + '"></label>' +
        ((isSocks || isHttp || isNaive) ? '<label class="f"><span>用户名</span><input id="e_username" value="' + escapeHtml(item.username || '') + '"></label>' : '') +
        (isVmess ? '<label class="f"><span>AlterId</span><input id="e_alterId" type="number" value="' + escapeHtml(item.alterId || 0) + '"></label>' +
          '<label class="f"><span>加密方式</span><input id="e_vmessSecurity" value="' + escapeHtml(protoExtra.VmessSecurity || item.security || '') + '" placeholder="auto"></label>' : '') +
        (isVless ? '<label class="f"><span>Flow</span><input id="e_flow" value="' + escapeHtml(protoExtra.Flow || item.flow || '') + '" placeholder="留空"></label>' +
          '<label class="f"><span>加密</span><input id="e_vlessEncryption" value="' + escapeHtml(protoExtra.VlessEncryption || '') + '" placeholder="none"></label>' : '') +
        (isSs ? '<label class="f"><span>加密方式</span><input id="e_ssMethod" value="' + escapeHtml(protoExtra.SsMethod || '') + '"></label>' : '') +
        '<label class="f"><span>Mux</span><select id="e_mux">' +
          '<option value=""' + (item.muxEnabled === null || item.muxEnabled === undefined ? ' selected' : '') + '>默认</option>' +
          '<option value="true"' + (item.muxEnabled === true ? ' selected' : '') + '>开启</option>' +
          '<option value="false"' + (item.muxEnabled === false ? ' selected' : '') + '>关闭</option>' +
        '</select></label>' +
        '<label class="f"><span>PreSocksPort</span><input id="e_preSocks" type="number" value="' + escapeHtml(item.preSocksPort || '') + '"></label>' +
      '</div>' +
      sep +
      '<div class="sub-label" style="margin-top:0">传输</div>' +
      '<div class="fgrid">' +
        '<label class="f"><span>传输网络</span><select id="e_network">' + networks.map((n) => '<option value="' + escapeHtml(n) + '"' + ((item.network || '') === n ? ' selected' : '') + '>' + escapeHtml(n || '默认') + '</option>').join('') + '</select></label>' +
        '<label class="f"><span>伪装类型</span><input id="e_headerType" value="' + escapeHtml(item.headerType || '') + '" placeholder="none / srtp / utp / wechat-video"></label>' +
        '<label class="f"><span>请求 Host</span><input id="e_requestHost" value="' + escapeHtml(item.requestHost || '') + '"></label>' +
        '<label class="f"><span>路径</span><input id="e_path" value="' + escapeHtml(item.path || '') + '"></label>' +
      '</div>' +
      '<label class="f full"><span>传输扩展 TransportExtra</span><textarea id="e_trans" spellcheck="false" placeholder="{ }">' + escapeHtml(transJson) + '</textarea></label>' +
      sep +
      '<div class="sub-label" style="margin-top:0">传输安全</div>' +
      '<div class="fgrid">' +
        '<label class="f"><span>传输安全</span><select id="e_security">' + securities.map((n) => '<option value="' + escapeHtml(n) + '"' + ((item.streamSecurity || '') === n ? ' selected' : '') + '>' + escapeHtml(n || '无') + '</option>').join('') + '</select></label>' +
        '<label class="f"><span>SNI</span><input id="e_sni" value="' + escapeHtml(item.sni || '') + '"></label>' +
        '<label class="f"><span>指纹</span><input id="e_fingerprint" value="' + escapeHtml(item.fingerprint || '') + '"></label>' +
        '<label class="f"><span>ALPN</span><input id="e_alpn" value="' + escapeHtml(item.alpn || '') + '"></label>' +
        '<label class="f"><span>证书验证（允许不安全）</span><select id="e_allowInsecure">' +
          '<option value=""' + (!item.allowInsecure ? ' selected' : '') + '>默认</option>' +
          '<option value="true"' + (String(item.allowInsecure) === 'true' ? ' selected' : '') + '>跳过验证</option>' +
          '<option value="false"' + (String(item.allowInsecure) === 'false' ? ' selected' : '') + '>严格验证</option>' +
        '</select></label>' +
        '<label class="f"><span>ECH ConfigList</span><input id="e_ech" value="' + escapeHtml(item.echConfigList || '') + '"></label>' +
        '<label class="f"><span>验证对端证书名称</span><input id="e_verifyPeer" value="' + escapeHtml(item.verifyPeerCertByName || '') + '" placeholder="多个用逗号分隔"></label>' +
        '<label class="f"><span>Reality 公钥</span><input id="e_publicKey" value="' + escapeHtml(item.publicKey || '') + '"></label>' +
        '<label class="f"><span>ShortId</span><input id="e_shortId" value="' + escapeHtml(item.shortId || '') + '"></label>' +
        '<label class="f"><span>SpiderX</span><input id="e_spiderX" value="' + escapeHtml(item.spiderX || '') + '"></label>' +
        '<label class="f"><span>Mldsa65Verify</span><input id="e_mldsa65" value="' + escapeHtml(item.mldsa65Verify || '') + '"></label>' +
        '<label class="f full"><span>固定证书指纹（SHA-256，多个用逗号分隔）</span><input id="e_certSha" value="' + escapeHtml(item.certSha || '') + '"></label>' +
      '</div>' +
      '<label class="f full"><span>固定证书（完整 PEM）</span><textarea id="e_cert" spellcheck="false" placeholder="-----BEGIN CERTIFICATE-----">' + escapeHtml(item.cert || '') + '</textarea></label>' +
      '<div class="row" style="gap:10px;align-items:center;margin-top:8px">' +
        '<button type="button" class="sm ghost" id="e_fetchCert">获取证书</button>' +
        '<button type="button" class="sm ghost" id="e_fetchChain">获取证书链</button>' +
        '<span class="card-note" id="e_certTip" style="margin:0"></span>' +
      '</div>' +
      '<p class="card-note">固定证书后会自动禁用“跳过证书验证”。获取证书可能因自签名证书或不可信 CA 失败。</p>';
    openModal('编辑节点', body, '保存', async () => {
      const remarks = $('e_remarks').value.trim();
      const address = $('e_address').value.trim();
      const port = clampInt($('e_port').value, 0);
      if (!remarks) { toast('请填写名称'); return false; }
      if (!address || port <= 0) { toast('请填写地址和端口'); return false; }
      const proto = Object.assign({}, protoExtra);
      const put = (k, v) => { if (v === '' || v == null) delete proto[k]; else proto[k] = v; };
      const payload = Object.assign({}, item, {
        remarks: remarks,
        address: address,
        port: port,
        password: $('e_password').value,
        network: $('e_network').value,
        headerType: $('e_headerType').value.trim(),
        requestHost: $('e_requestHost').value.trim(),
        path: $('e_path').value.trim(),
        streamSecurity: $('e_security').value,
        sni: $('e_sni').value.trim(),
        fingerprint: $('e_fingerprint').value.trim(),
        alpn: $('e_alpn').value.trim(),
        allowInsecure: $('e_allowInsecure').value,
        echConfigList: $('e_ech').value.trim(),
        verifyPeerCertByName: $('e_verifyPeer').value.trim(),
        publicKey: $('e_publicKey').value.trim(),
        shortId: $('e_shortId').value.trim(),
        spiderX: $('e_spiderX').value.trim(),
        mldsa65Verify: $('e_mldsa65').value.trim(),
        certSha: $('e_certSha').value.trim(),
        cert: $('e_cert').value.trim(),
        preSocksPort: $('e_preSocks').value ? clampInt($('e_preSocks').value, 0) : null,
        muxEnabled: $('e_mux').value === '' ? null : ($('e_mux').value === 'true'),
        transportExtra: parseJsonOrKeep($('e_trans').value, item.transportExtra),
      });
      if (isSocks || isHttp || isNaive) payload.username = $('e_username').value;
      if (isVmess) {
        const alterId = clampInt($('e_alterId').value, 0);
        const vmessSecurity = $('e_vmessSecurity').value.trim();
        payload.alterId = alterId;
        payload.security = vmessSecurity;
        put('AlterId', alterId > 0 ? String(alterId) : '');
        put('VmessSecurity', vmessSecurity);
      }
      if (isVless) {
        const flow = $('e_flow').value.trim();
        const vlessEnc = $('e_vlessEncryption').value.trim();
        payload.flow = flow;
        put('Flow', flow);
        put('VlessEncryption', vlessEnc);
      }
      if (isSs) put('SsMethod', $('e_ssMethod').value.trim());
      payload.protoExtra = Object.keys(proto).length ? JSON.stringify(proto) : '';
      await api('/api/profiles/' + encodeURIComponent(id), { method: 'PUT', body: payload });
      toast('已保存');
      loadProfiles();
      loadStatus();
    }, true);
    const fetchBtn = $('e_fetchCert');
    if (fetchBtn) fetchBtn.onclick = () => fetchCertIntoEditor(false);
    const chainBtn = $('e_fetchChain');
    if (chainBtn) chainBtn.onclick = () => fetchCertIntoEditor(true);
  } catch (e) {
    toast('读取节点失败：' + e.message);
  }
}

function prettyJson(text) {
  try { return JSON.stringify(JSON.parse(text), null, 2); } catch (e) { return text; }
}

function parseJsonObject(text) {
  try {
    const v = JSON.parse(text || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch (e) {
    return {};
  }
}

async function fetchCertIntoEditor(chain) {
  const address = ($('e_address') ? $('e_address').value : '').trim();
  const port = $('e_port') ? clampInt($('e_port').value, 0) : 0;
  const tip = $('e_certTip');
  if (!address || port <= 0) { toast('请先填写地址和端口'); return; }
  if (tip) tip.textContent = '获取中…';
  try {
    const res = await api('/api/profiles/fetch-cert', {
      method: 'POST',
      body: {
        address: address,
        port: port,
        sni: $('e_sni') ? $('e_sni').value.trim() : '',
        verifyPeerCertByName: $('e_verifyPeer') ? $('e_verifyPeer').value.trim() : '',
        chain: !!chain,
      },
    });
    const d = (res && res.data) || {};
    if (d.cert) {
      if ($('e_cert')) $('e_cert').value = d.cert;
      if (d.certSha && $('e_certSha')) $('e_certSha').value = d.certSha;
      if (tip) tip.textContent = chain ? '已获取证书链' : '已获取证书';
    } else if (tip) {
      tip.textContent = d.error ? ('获取失败：' + d.error) : '获取失败';
    }
  } catch (e) {
    if (tip) tip.textContent = '获取失败：' + e.message;
  }
}

async function deleteProfile(id) {
  const p = profilesCache.find((x) => x.indexId === id);
  if (!confirm('删除节点「' + (p ? p.remarks : id) + '」？')) return;
  try {
    await api('/api/profiles', { method: 'DELETE', body: { profileIds: [id] } });
    toast('已删除');
    loadProfiles();
    loadStatus();
  } catch (e) {
    toast('删除失败：' + e.message);
  }
}

function moveInvalidProfiles() {
  const failed = profilesCache.filter((p) => p.delay < 0 && !invalidIds.has(p.indexId));
  if (!failed.length) { toast(invalidIds.size ? '无效节点已在分组中' : '当前没有无效节点'); return; }
  failed.forEach((p) => invalidIds.add(p.indexId));
  persistInvalidIds();
  renderProfiles();
  toast('已移至无效分组（' + failed.length + '）');
}

async function switchGroup(value) {
  try {
    await api('/api/profile-groups/current', { method: 'PUT', body: { SubscriptionId: value || null } });
    await loadGroups();
    await loadProfiles();
    loadStatus();
  } catch (e) {
    toast('切换订阅失败：' + e.message);
  }
}

/* ---------- 设置 ---------- */

function makeSettings(d) {
  d = d || {};
  const inb = d.inbound || {};
  const core = d.core || {};
  const app = d.app || {};
  const sp = d.speedTest || {};
  const opt = d.options || {};
  const testUrl = sp.speedTestUrl || '';
  const pingUrl = sp.speedPingTestUrl || '';
  const testUrls = opt.speedTestUrls || [];
  const pingUrls = opt.speedPingTestUrls || [];
  return {
    inbound: {
      localPort: num(inb.localPort),
      second: !!inb.secondLocalPortEnabled,
      udp: !!inb.udpEnabled,
      sniff: !!inb.sniffingEnabled,
      routeOnly: !!inb.routeOnly,
      dest: (inb.destOverride || []).slice(),
      lan: pick(inb, 'allowLANConn', 'allowLanConn') !== false,
      newPort4LAN: !!pick(inb, 'newPort4LAN', 'newPort4Lan'),
      user: inb.user || '',
      pass: inb.pass || '',
      secondUser: pick(inb, 'secondLocalPortUser', 'secondLocalPortUserName') || '',
      secondPass: pick(inb, 'secondLocalPortPass', 'secondLocalPortPassword') || ''
    },
    core: {
      log: !!core.logEnabled,
      level: core.loglevel || 'warning',
      fingerprint: core.defFingerprint || 'chrome',
      ua: core.defUserAgent || 'chrome',
      sendThrough: core.sendThrough || '',
      bindIf: core.bindInterface || '',
      muxRay: num(core.mux4RayConcurrency),
      muxXudp: num(core.mux4RayXudpConcurrency),
      xudp443: core.mux4RayXudpProxyUDP443 || '',
      sboxMux: core.mux4SboxProtocol || '',
      sboxPad: core.mux4SboxPadding !== false,
      cache: core.enableCacheFile4Sbox !== false,
      hyUp: num(core.hy2UpMbps),
      hyDown: num(core.hy2DownMbps),
      fragment: !!core.enableFragment,
      finalFragment: !!core.enableFinalFragment,
      fragmentPackets: core.fragmentPackets || '',
      fragmentLengths: core.fragmentLengths || [],
      fragmentDelays: core.fragmentDelays || [],
      fragmentMaxSplit: core.fragmentMaxSplit || ''
    },
    app: {
      stats: !!app.enableStatistics,
      realtime: !!app.displayRealTimeSpeed,
      keepOlder: !!app.keepOlderDedupl,
      geoInterval: num(app.geoAutoUpdateInterval),
      cert: app.rootCertProvider || '',
      convertUrl: app.subConvertUrl || '',
      geoUrl: app.geoSourceUrl || '',
      srsUrl: app.srsSourceUrl || '',
      templateUrl: app.routeRulesTemplateSourceUrl || ''
    },
    speed: {
      timeout: num(sp.speedTestTimeout),
      concurrency: num(sp.mixedConcurrencyCount),
      testUrl: testUrl,
      testUrlSel: testUrls.indexOf(testUrl) >= 0 ? testUrl : '__manual__',
      pingUrl: pingUrl,
      pingUrlSel: pingUrls.indexOf(pingUrl) >= 0 ? pingUrl : '__manual__',
      ipApi: pick(sp, 'ipapiUrl', 'iPAPIUrl', 'ipApiUrl') || '',
      udpTarget: sp.udpTestTarget || ''
    },
    routing: {
      xray: d.domainStrategy || '',
      sbox: d.domainStrategy4Singbox || ''
    },
    coreTypes: (d.coreTypes || []).map((x) => ({ configType: x.configType, coreType: x.coreType })),
    options: {
      logLevels: opt.logLevels || [],
      rootCertProviders: opt.rootCertProviders || [],
      fingerprints: opt.fingerprints || [],
      userAgents: opt.userAgents || [],
      mux4SboxProtocols: opt.mux4SboxProtocols || [],
      xudp443: opt.mux4RayXudpProxyUDP443Options || ['reject', 'skip'],
      destProtocols: opt.destOverrideProtocols || [],
      xrayStrategies: opt.routingBasicDomainStrategies || [],
      sboxStrategies: opt.routingBasicDomainStrategies4Singbox || [],
      mixedCounts: opt.mixedConcurrencyCounts || [],
      timeouts: opt.speedTestTimeouts || [],
      testUrls: testUrls,
      pingUrls: pingUrls,
      udpTargets: opt.udpTestTargets || [],
      ipApis: opt.iPAPIUrls || opt.ipapiUrls || [],
      geoSources: opt.geoFilesSources || [],
      srsSources: opt.singboxRulesetSources || [],
      routingSources: opt.routingRulesSources || []
    }
  };
}

async function loadSettings() {
  try {
    const res = await api('/api/settings');
    settingsState = makeSettings(res.data || {});
    settingsDirty = false;
    updateDirtyUi();
    renderSettings();
    loadWebdav();
  } catch (e) {
    const grid = $('settingsGrid');
    if (grid) grid.innerHTML = '<div class="empty-state">设置加载失败：' + escapeHtml(e.message) + '</div>';
  }
}

function getS(path) {
  return path.split('.').reduce((o, k) => (o == null ? o : o[k]), settingsState);
}
function setS(path, v) {
  const ks = path.split('.');
  const last = ks.pop();
  const o = ks.reduce((x, k) => x[k], settingsState);
  o[last] = v;
}
function updateDirtyUi() {
  const b = $('settingsDirty');
  if (b) b.classList.toggle('on', settingsDirty);
}
function markDirty() {
  settingsDirty = true;
  updateDirtyUi();
}

function settingsField(k, label, type, ph) {
  const v = getS(k);
  return '<div class="setting"><span class="s-label">' + label + '</span><input class="ctl" data-k="' + k + '" type="' + (type || 'text') + '" value="' + escapeHtml(v == null ? '' : v) + '" placeholder="' + escapeHtml(ph || '') + '"></div>';
}

function settingsSelect(k, label, opts, labels) {
  const cur = String(getS(k) == null ? '' : getS(k));
  const list = (opts || []).map(String);
  if (list.indexOf(cur) < 0 && cur !== '') list.push(cur);
  return '<div class="setting"><span class="s-label">' + label + '</span><select class="ctl" data-k="' + k + '">' +
    list.map((o) => '<option value="' + escapeHtml(o) + '"' + (cur === String(o) ? ' selected' : '') + '>' +
      escapeHtml(labels && labels[o] ? labels[o] : o) + '</option>').join('') + '</select></div>';
}

function urlLabel(u) {
  try {
    const x = new URL(u);
    return x.host + x.pathname + x.search;
  } catch (e) { return u; }
}

function settingsCombo(k, selKey, label, opts) {
  const cur = String(getS(k) == null ? '' : getS(k));
  let sel = String(getS(selKey) == null ? '' : getS(selKey));
  if (opts.indexOf(cur) < 0) sel = '__manual__';
  const manual = sel === '__manual__';
  const html = '<div class="setting"><span class="s-label">' + label + '</span><select class="ctl" data-k="' + selKey + '">' +
    opts.map((o) => '<option value="' + escapeHtml(o) + '"' + (cur === o ? ' selected' : '') + '>' + escapeHtml(urlLabel(o)) + '</option>').join('') +
    '<option value="__manual__"' + (manual ? ' selected' : '') + '>手动输入</option></select></div>';
  return manual
    ? html + '<div class="setting"><span class="s-label">手动输入地址</span><input class="ctl" data-k="' + k + '" value="' + escapeHtml(cur) + '" placeholder="https://"></div>'
    : html;
}

function settingsSwitch(k, label, hint) {
  return '<div class="switch-row"><div class="sw-text"><div class="sw-label">' + label + '</div>' +
    (hint ? '<div class="sw-hint">' + hint + '</div>' : '') + '</div>' +
    '<label class="switch"><input type="checkbox" data-k="' + k + '"' + (getS(k) ? ' checked' : '') + '><i></i></label></div>';
}

function settingsChips(k, items) {
  const arr = getS(k) || [];
  return '<div class="chips">' + (items || []).map((v) =>
    '<button type="button" class="chip' + (arr.indexOf(v) >= 0 ? ' on' : '') + '" data-chip="' + k + '" data-val="' + escapeHtml(v) + '">' +
    escapeHtml(v.toUpperCase()) + '</button>').join('') + '</div>';
}

function card(title, badge, body) {
  return '<section class="card"><div class="card-head"><h2>' + title + '</h2>' +
    (badge ? '<span class="card-badge">' + badge + '</span>' : '') + '</div>' + body + '</section>';
}

function coreTypeKind(v) {
  return String(v || '').toLowerCase().replace(/[-_]/g, '') === 'singbox' ? 'singbox' : 'xray';
}

function renderSettings() {
  const grid = $('settingsGrid');
  if (!grid || !settingsState) return;
  const S = settingsState;
  const o = S.options;
  const col1 = [];
  const col2 = [];

  const secondPanel = S.inbound.second
    ? '<div class="sub-panel"><div class="grid2">' +
      '<div class="setting"><span class="s-label">第二本地端口</span><input class="ctl" value="' + (S.inbound.localPort + 1) + '" disabled></div>' +
      settingsField('inbound.secondUser', '用户名', 'text', '留空则免认证') + '</div>' +
      settingsField('inbound.secondPass', '密码', 'password', '留空则免认证') +
      '<p class="card-note">端口固定为本地端口 + 1；用户名和密码都留空表示第二端口免认证，只填一项无法保存。</p></div>'
    : '';

  col1.push(card('入站与本地端口', 'INBOUND',
    settingsField('inbound.localPort', '本地端口', 'number') +
    '<div class="switches">' +
      settingsSwitch('inbound.udp', 'UDP 转发') +
      settingsSwitch('inbound.sniff', '流量嗅探') +
      settingsSwitch('inbound.routeOnly', '仅路由（RouteOnly）') +
    '</div>' +
    '<div class="sub-label">目标覆盖</div>' + settingsChips('inbound.dest', o.destProtocols) +
    '<div class="switches" style="margin-top:10px">' +
      settingsSwitch('inbound.second', '启用第二本地端口') +
    '</div>' + secondPanel +
    '<p class="card-note">局域网连接固定开启，不再提供关闭选项；修改本地端口后需重启内核生效。</p>'));

  col1.push(card('测速与 IP 信息', 'SPEEDTEST',
    '<div class="grid2">' +
      settingsSelect('speed.timeout', '测速超时（秒）', o.timeouts, null) +
      settingsSelect('speed.concurrency', '混合测速并发', o.mixedCounts, null) +
    '</div>' +
    settingsCombo('speed.testUrl', 'speed.testUrlSel', '测速地址（下载）', o.testUrls) +
    settingsCombo('speed.pingUrl', 'speed.pingUrlSel', 'Ping 测试地址（真实连接）', o.pingUrls) +
    '<div class="grid2">' +
      settingsSelect('speed.ipApi', 'IP 信息 API', o.ipApis, null) +
      settingsSelect('speed.udpTarget', 'UDP 测试目标', o.udpTargets, null) +
    '</div>' +
    '<p class="card-note">延迟测试使用 realping（通过节点真实访问 Ping 地址），不使用快速 TCP。节点列表显示出口 IP，仪表盘显示「国家名(代码) 出口 IP」。</p>'));

  col1.push(card('核心参数', 'CORE',
    '<div class="grid2">' +
      settingsSelect('core.level', '日志等级', o.logLevels, null) +
      settingsSelect('core.fingerprint', '默认指纹', o.fingerprints, null) +
    '</div>' +
    settingsSelect('core.ua', '默认 User-Agent', o.userAgents, null) +
    '<div class="grid2">' +
      settingsField('core.sendThrough', '发送接口', 'text', '可留空') +
      settingsField('core.bindIf', '绑定网卡', 'text', '可留空') +
    '</div>' +
    '<div class="switches">' +
      settingsSwitch('core.log', '启用日志') +
      settingsSwitch('core.cache', '缓存文件（sing-box）') +
      settingsSwitch('core.sboxPad', 'Mux 填充（sing-box）') +
      settingsSwitch('core.fragment', '启用分片') +
      settingsSwitch('core.finalFragment', '最终分片') +
    '</div>' +
    '<div class="grid2">' +
      settingsField('core.muxRay', 'Mux 并发', 'number') +
      settingsField('core.muxXudp', 'XUDP 并发', 'number') +
    '</div>' +
    '<div class="grid2">' +
      settingsSelect('core.xudp443', 'XUDP 代理 UDP443', o.xudp443, null) +
      settingsSelect('core.sboxMux', 'sing-box Mux 协议', o.mux4SboxProtocols, null) +
    '</div>' +
    '<div class="grid2">' +
      settingsField('core.hyUp', 'Hysteria2 上行（Mbps）', 'number') +
      settingsField('core.hyDown', 'Hysteria2 下行（Mbps）', 'number') +
    '</div>' +
    '<p class="card-note">部分参数仅对 Xray 或 sing-box 生效，切换内核后按实际支持情况应用。</p>'));

  col2.push(card('路由与 DNS', 'ROUTING',
    '<div class="mode-switch" style="margin-bottom:12px">' +
      '<button type="button" class="sm ' + (proxyMode === 'rule' ? 'primary' : 'ghost') + '" data-mode="rule">规则模式</button>' +
      '<button type="button" class="sm ' + (proxyMode === 'global' ? 'primary' : 'ghost') + '" data-mode="global">全局模式</button>' +
    '</div>' +
    '<div class="grid2">' +
      settingsSelect('routing.xray', 'Xray 域名策略', o.xrayStrategies, null) +
      settingsSelect('routing.sbox', 'sing-box 域名策略', o.sboxStrategies, null) +
    '</div>' +
    '<div class="manage-row"><div><div class="m-name">路由配置</div><div class="m-desc">复杂规则与 DNS 配置在 PC 客户端维护</div></div></div>' +
    '<p class="card-note">Web 端保留常用域名策略；恢复默认不会清除已有路由规则和 DNS 配置。</p>'));

  let sampleXray = 'xray';
  let sampleSbox = 'sing_box';
  S.coreTypes.forEach((m) => {
    if (coreTypeKind(m.coreType) === 'singbox') sampleSbox = m.coreType;
    else sampleXray = m.coreType;
  });
  col2.push(card('内核类型映射', 'CORE MAP',
    '<div>' + S.coreTypes.map((m, i) =>
      '<div class="ct-row"><span class="ct-type">' + escapeHtml(protocolLabel(m.configType)) + '</span>' +
      '<select class="ctl" data-ct="' + i + '">' +
        '<option value="' + escapeHtml(sampleXray) + '"' + (coreTypeKind(m.coreType) === 'xray' ? ' selected' : '') + '>Xray</option>' +
        '<option value="' + escapeHtml(sampleSbox) + '"' + (coreTypeKind(m.coreType) === 'singbox' ? ' selected' : '') + '>sing-box</option>' +
      '</select></div>').join('') + '</div>' +
    '<p class="card-note">Hysteria2 / TUIC / WireGuard / MASQUE 建议使用 sing-box；本镜像只包含 Xray 与 sing-box 内核。</p>'));

  col2.push(card('应用与更新', 'APP',
    '<div class="switches">' +
      settingsSwitch('app.stats', '启用流量统计') +
      settingsSwitch('app.realtime', '显示实时速率') +
      settingsSwitch('app.keepOlder', '去重时保留旧节点') +
    '</div>' +
    '<div class="grid2">' +
      settingsSelect('app.geoInterval', 'Geo 自动更新', ['0', '1', '3', '7', '14', '30'], { '0': '关闭', '1': '每天', '3': '每 3 天', '7': '每 7 天', '14': '每 14 天', '30': '每 30 天' }) +
      settingsSelect('app.cert', '根证书来源', o.rootCertProviders, null) +
    '</div>' +
    settingsField('app.convertUrl', '订阅转换服务地址', 'text', '可留空') +
    '<div class="grid2">' +
      settingsField('app.geoUrl', 'Geo 源 URL', 'text', '留空使用内置默认') +
      settingsField('app.srsUrl', 'SRS 源 URL', 'text', '留空使用内置默认') +
    '</div>' +
    settingsField('app.templateUrl', '路由规则模板源 URL', 'text', '留空使用内置默认') +
    '<p class="card-note">源地址留空则使用内置默认值；自动更新在后台执行。</p>'));

  col2.push(card('其他设置', 'MORE',
    '<div class="grid2">' +
      '<div class="setting"><span class="s-label">通知数量</span>' +
      '<select class="ctl" id="notifyCountSel">' +
        NOTIFY_COUNTS.map((n) => '<option value="' + n + '"' + (n === notifyCount ? ' selected' : '') + '>' + n + ' 条</option>').join('') +
      '</select></div>' +
    '</div>' +
    '<p class="card-note">标题栏通知面板最多显示的消息条数；消息按时间倒序排列，新的在上。</p>'));

  grid.innerHTML = '<div class="settings-col">' + col1.join('') + '</div>' +
    '<div class="settings-col">' + col2.join('') + '</div>';
}

async function loadWebdav() {
  try {
    const res = await api('/api/settings/webdav');
    webdavState = res.data || res || {};
    if ($('wdUrl')) $('wdUrl').value = webdavState.url || '';
    if ($('wdUser')) $('wdUser').value = webdavState.userName || '';
    if ($('wdDir')) $('wdDir').value = webdavState.dirName || '';
    if ($('wdPass')) {
      $('wdPass').value = '';
      $('wdPass').placeholder = webdavState && webdavState.hasPassword ? '已保存，留空不修改' : '';
    }
  } catch (e) { /* 非关键 */ }
}

function webdavPayload() {
  return {
    Url: $('wdUrl') ? $('wdUrl').value.trim() : '',
    UserName: $('wdUser') ? $('wdUser').value.trim() : '',
    Password: $('wdPass') && $('wdPass').value ? $('wdPass').value : null,
    DirName: $('wdDir') ? $('wdDir').value.trim() : '',
  };
}

async function saveWebdav(silent) {
  await api('/api/settings/webdav', { method: 'PUT', body: webdavPayload() });
  if (!silent) toast('WebDAV 设置已保存');
  loadWebdav();
}

async function webdavAction(action) {
  try {
    if (action === 'save') { await saveWebdav(false); return; }
    if (action === 'check') {
      await saveWebdav(true);
      await api('/api/backup/webdav/check', { method: 'POST' });
      toast('WebDAV 连接成功');
      return;
    }
    if (action === 'backup') {
      await saveWebdav(true);
      await api('/api/backup/webdav', { method: 'POST' });
      toast('已开始备份到 WebDAV');
      return;
    }
    if (action === 'restore') {
      if (!confirm('从 WebDAV 恢复会覆盖当前数据，确定继续？')) return;
      await saveWebdav(true);
      await api('/api/backup/webdav/restore', { method: 'POST' });
      toast('已开始从 WebDAV 恢复，稍后自动刷新…', 4000);
    }
  } catch (e) {
    toast('操作失败：' + e.message);
  }
}

function settingsPayload() {
  const S = settingsState;
  const ib = S.inbound;
  const c = S.core;
  const a = S.app;
  const sp = S.speed;
  return {
    Inbound: {
      LocalPort: clampInt(ib.localPort, 0),
      SecondLocalPortEnabled: !!ib.second,
      UdpEnabled: !!ib.udp,
      SniffingEnabled: !!ib.sniff,
      DestOverride: ib.dest,
      RouteOnly: !!ib.routeOnly,
      AllowLANConn: true,
      NewPort4LAN: !!ib.newPort4LAN,
      User: ib.user || '',
      Pass: ib.pass || '',
      SecondLocalPortUser: ib.secondUser || '',
      SecondLocalPortPass: ib.secondPass || '',
    },
    Core: {
      LogEnabled: !!c.log,
      Loglevel: c.level,
      DefFingerprint: c.fingerprint,
      DefUserAgent: c.ua,
      SendThrough: c.sendThrough || null,
      BindInterface: c.bindIf || null,
      Mux4RayConcurrency: clampInt(c.muxRay, 0),
      Mux4RayXudpConcurrency: clampInt(c.muxXudp, 0),
      Mux4RayXudpProxyUDP443: c.xudp443 || null,
      Mux4SboxProtocol: c.sboxMux,
      Mux4SboxPadding: !!c.sboxPad,
      EnableCacheFile4Sbox: !!c.cache,
      Hy2UpMbps: clampInt(c.hyUp, 0),
      Hy2DownMbps: clampInt(c.hyDown, 0),
      EnableFragment: !!c.fragment,
      EnableFinalFragment: !!c.finalFragment,
      FragmentPackets: c.fragmentPackets || null,
      FragmentLengths: c.fragmentLengths || [],
      FragmentDelays: c.fragmentDelays || [],
      FragmentMaxSplit: c.fragmentMaxSplit || null,
    },
    Application: {
      EnableStatistics: !!a.stats,
      DisplayRealTimeSpeed: !!a.realtime,
      KeepOlderDedupl: !!a.keepOlder,
      GeoAutoUpdateInterval: clampInt(a.geoInterval, 0),
      RootCertProvider: a.cert || null,
      GeoSourceUrl: a.geoUrl || null,
      SrsSourceUrl: a.srsUrl || null,
      RouteRulesTemplateSourceUrl: a.templateUrl || null,
      SubConvertUrl: a.convertUrl || null,
    },
    SpeedTest: {
      SpeedTestTimeout: clampInt(sp.timeout, 10),
      SpeedTestUrl: sp.testUrl,
      SpeedPingTestUrl: sp.pingUrl,
      MixedConcurrencyCount: clampInt(sp.concurrency, 4),
      IPAPIUrl: sp.ipApi,
      UdpTestTarget: sp.udpTarget,
    },
    CoreTypes: S.coreTypes.map((m) => ({ ConfigType: m.configType, CoreType: m.coreType })),
    DomainStrategy: S.routing.xray,
    DomainStrategy4Singbox: S.routing.sbox,
  };
}

function validateSettings() {
  const S = settingsState;
  if (!S) return '设置尚未加载';
  if (clampInt(S.inbound.localPort, 0) <= 0 || clampInt(S.inbound.localPort, 0) > 65534) return '本地端口无效';
  if (S.inbound.second && (!!S.inbound.secondUser) !== (!!S.inbound.secondPass)) {
    return '第二端口用户名和密码必须同时填写或同时留空';
  }
  if (!/^https?:\/\//i.test(S.speed.testUrl || '')) return '测速地址必须是 http(s) 地址';
  if (!/^https?:\/\//i.test(S.speed.pingUrl || '')) return 'Ping 测速地址必须是 http(s) 地址';
  if (!S.core.level) return '请选择日志等级';
  return '';
}

async function saveSettings() {
  if (!settingsState) return;
  const err = validateSettings();
  if (err) { toast(err); return; }
  const btn = $('saveSettings');
  btn.disabled = true;
  try {
    const r = await api('/api/settings/apply', { method: 'PUT', body: settingsPayload() });
    settingsDirty = false;
    updateDirtyUi();
    const restart = r && (r.code === 'settings.savedRestartRequired' || r.messageKey === 'settings.savedRestartRequired');
    toast(restart ? '已保存，内核重启中…' : '设置已保存并应用');
    await loadSettings();
    loadStatus();
  } catch (e) {
    toast('保存失败：' + e.message);
  } finally {
    btn.disabled = false;
  }
}

async function resetSettings() {
  if (!confirm('恢复默认设置？\n\n保留：本地端口、第二端口及认证、局域网、流量统计、WebDAV、HTTPS、订阅与节点、路由/DNS 配置、根证书来源。\n重置：UDP/嗅探/RouteOnly/目标覆盖、核心参数、测速参数、应用其余项、路由域名策略、内核类型映射。')) return;
  const btn = $('resetSettings');
  btn.disabled = true;
  try {
    await api('/api/settings/reset', { method: 'POST' });
    toast('已恢复默认设置');
    await loadSettings();
    loadStatus();
  } catch (e) {
    toast('恢复默认失败：' + e.message);
  } finally {
    btn.disabled = false;
  }
}

/* ---------- 日志 ---------- */

function startLogsTimer() {
  stopLogsTimer();
  logsTimer = setInterval(loadLogs, 5000);
}
function stopLogsTimer() {
  if (logsTimer) { clearInterval(logsTimer); logsTimer = null; }
}

async function loadLogs() {
  const box = $('logList');
  try {
    const res = await api('/api/logs?limit=200');
    const items = res.data || [];
    if (!items.length) {
      box.innerHTML = '<div class="empty-state">暂无日志</div>';
      return;
    }
    const atBottom = box.scrollTop + box.clientHeight >= box.scrollHeight - 30;
    box.innerHTML = items.map((l) => {
      const t = l.timestamp ? String(l.timestamp).replace('T', ' ').slice(11, 19) : '';
      return '<div class="log-item"><span class="log-time">' + escapeHtml(t) + '</span>' +
        '<span class="log-src">' + escapeHtml(l.source || '') + '</span>' +
        '<span class="log-msg">' + escapeHtml(l.message || '') + '</span></div>';
    }).join('');
    if (atBottom) box.scrollTop = box.scrollHeight;
  } catch (e) {
    box.innerHTML = '<div class="empty-state">日志加载失败：' + escapeHtml(e.message) + '</div>';
  }
}

async function clearLogs() {
  try {
    await api('/api/logs', { method: 'DELETE' });
    toast('日志已清空');
    loadLogs();
  } catch (e) {
    toast('清空失败：' + e.message);
  }
}

/* ---------- HTTPS / 关于 ---------- */

async function loadHttps() {
  try {
    const c = await api('/api/https/config');
    httpsInfo = c || null;
    const state = $('httpsStateBadge');
    state.textContent = c.enabled ? 'HTTPS 已启用' : 'HTTPS 已关闭';
    state.className = 'badge ' + (c.enabled ? 'ok' : 'warn');
    const badge = $('httpsCertBadge');
    if (c.hasCertificates) {
      badge.textContent = '已有证书' + (c.certificateExpiry ? ' · 到期 ' + String(c.certificateExpiry).slice(0, 10) : '');
      badge.className = 'badge ok';
    } else {
      badge.textContent = '无证书（启用时自签名）';
      badge.className = 'badge';
    }
  } catch (e) {
    if (e.message.indexOf('重新登录') === -1) toast('HTTPS 状态读取失败：' + e.message);
  }
}

async function loadAbout() {
  try {
    const a = await api('/api/about');
    $('aboutSource').textContent = a.sourceVersion || '-';
    $('aboutBuild').textContent = a.buildVersion || '-';
  } catch (e) { /* 非关键 */ }
}

/* ---------- 事件绑定 ---------- */

function on(id, evt, fn) {
  const el = $(id);
  if (el) el.addEventListener(evt, fn);
}

document.addEventListener('DOMContentLoaded', () => {
  applyTheme(localStorage.getItem(THEME_KEY) || 'light');
  on('themeBtn', 'click', toggleTheme);
  on('alertClose', 'click', hideAlert);
  on('toTopBtn', 'click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
  const updateToTop = () => {
    const btn = $('toTopBtn');
    if (btn) btn.classList.toggle('hidden', window.scrollY < 320);
  };
  window.addEventListener('scroll', updateToTop, { passive: true });
  updateToTop();

  if (!isMobile() && localStorage.getItem(NAV_KEY) === '1') {
    document.body.classList.add('nav-collapsed');
  }

  on('loginBtn', 'click', doLogin);
  ['keyInput', 'keyConfirm'].forEach((id) => on(id, 'keydown', (e) => { if (e.key === 'Enter') doLogin(); }));

  on('menuBtn', 'click', () => {
    if (isMobile()) document.body.classList.toggle('nav-open');
    else {
      const collapsed = document.body.classList.toggle('nav-collapsed');
      localStorage.setItem(NAV_KEY, collapsed ? '1' : '0');
    }
  });
  on('overlay', 'click', () => document.body.classList.remove('nav-open'));

  on('bellBtn', 'click', (e) => {
    e.stopPropagation();
    openMenu('bellPanel');
    notifyUnread = 0;
    renderNotificationList();
  });
  on('notifyClear', 'click', (e) => {
    e.stopPropagation();
    clearNotifications();
  });
  on('avatarBtn', 'click', (e) => { e.stopPropagation(); openMenu('userPanel'); });
  on('bellPanel', 'click', (e) => e.stopPropagation());
  on('userPanel', 'click', (e) => {
    e.stopPropagation();
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'about') switchView('about');
    if (btn.dataset.action === 'settings') switchView('settings');
    if (btn.dataset.action === 'logout') doLogout();
  });
  document.addEventListener('click', closeMenus);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeMenus();
      document.body.classList.remove('nav-open');
      closeModal();
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'd' || e.key === 'D')) {
      const el = document.activeElement;
      const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
      const view = $('view-profiles');
      if (typing || !view || view.classList.contains('hidden')) return;
      if (!$('modal').classList.contains('hidden')) return;
      if (isMobile() || window.innerWidth < window.innerHeight) return;
      if (!selectedProfileId) return;
      e.preventDefault();
      editProfile(selectedProfileId);
    }
  });

  document.querySelectorAll('aside a').forEach((a) => {
    a.addEventListener('click', () => switchView(a.dataset.view));
  });

  on('refreshBtn', 'click', () => { loadStatus(); toast('已刷新'); });
  on('refreshProfilesBtn', 'click', () => { loadProfiles(); toast('已刷新'); });

  on('coreStartBtn', 'click', async () => {
    try { await api('/api/core/start', { method: 'POST' }); toast('已启动'); loadStatus(); }
    catch (e) { toast('启动失败：' + e.message); }
  });
  on('coreStopBtn', 'click', async () => {
    try { await api('/api/core/stop', { method: 'POST' }); toast('已停止'); loadStatus(); }
    catch (e) { toast('停止失败：' + e.message); }
  });
  on('coreRestartBtn', 'click', async () => {
    try { await api('/api/core/restart', { method: 'POST' }); toast('已重启'); loadStatus(); }
    catch (e) { toast('重启失败：' + e.message); }
  });
  on('modeRuleBtn', 'click', () => setProxyMode('rule'));
  on('modeGlobalBtn', 'click', () => setProxyMode('global'));

  /* 订阅 */
  on('addSubBtn', 'click', () => subModal(null));
  on('updateAllSubs', 'click', updateAllSubscriptions);
  on('subBody', 'click', (e) => {
    const btn = e.target.closest('button[data-sub-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    if (btn.dataset.subAction === 'update') triggerSubUpdate(id);
    if (btn.dataset.subAction === 'edit') {
      const s = subsCache.find((x) => x.id === id);
      if (s) subModal(s);
    }
    if (btn.dataset.subAction === 'delete') deleteSubscription(id);
  });

  /* 节点 */
  on('importProfilesBtn', 'click', openImportModal);
  on('testLatencyAll', 'click', () => runBatch('Realping'));
  on('speedTestAll', 'click', () => runBatch('Mixedtest'));
  on('deleteInvalid', 'click', moveInvalidProfiles);
  on('stopTestBtn', 'click', stopTest);
  on('profileList', 'click', (e) => {
    const card = e.target.closest('.pcard');
    if (card && card.dataset.id) {
      selectedProfileId = card.dataset.id;
      document.querySelectorAll('#profileList .pcard').forEach((c) => {
        c.classList.toggle('selected', c.dataset.id === selectedProfileId);
      });
    }
    const btn = e.target.closest('button[data-prof-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    const action = btn.dataset.profAction;
    if (action === 'select') selectProfile(id);
    if (action === 'latency') testLatency(id);
    if (action === 'speed') testSpeed(id);
    if (action === 'edit') editProfile(id);
    if (action === 'delete') deleteProfile(id);
  });
  on('groupSelect', 'change', (e) => switchGroup(e.target.value));
  on('profileSearch', 'input', (e) => { profileSearch = e.target.value; renderProfiles(); });
  on('profileSort', 'change', (e) => { profileSortMode = e.target.value; renderProfiles(); });

  /* 设置 */
  on('saveSettings', 'click', saveSettings);
  on('resetSettings', 'click', resetSettings);

  const grid = $('settingsGrid');
  if (grid) {
    grid.addEventListener('input', (e) => {
      const el = e.target.closest('[data-k]');
      if (!el || el.tagName === 'SELECT' || el.type === 'checkbox') return;
      const v = el.type === 'number' ? (el.value === '' ? '' : Number(el.value)) : el.value;
      setS(el.dataset.k, v);
      markDirty();
    });
    grid.addEventListener('change', (e) => {
      if (e.target.id === 'notifyCountSel') {
        setNotifyCount(e.target.value);
        return;
      }
      const ct = e.target.closest('[data-ct]');
      if (ct) {
        const i = Number(ct.dataset.ct);
        if (settingsState.coreTypes[i]) {
          settingsState.coreTypes[i].coreType = ct.value;
          markDirty();
        }
        return;
      }
      const el = e.target.closest('[data-k]');
      if (!el) return;
      let v;
      if (el.type === 'checkbox') v = el.checked;
      else if (el.type === 'number') v = el.value === '' ? '' : Number(el.value);
      else v = el.value;
      if (el.dataset.k.endsWith('Sel')) {
        const base = el.dataset.k.slice(0, -3);
        setS(el.dataset.k, v);
        if (v !== '__manual__') setS(base, v);
        markDirty();
        renderSettings();
        return;
      }
      setS(el.dataset.k, v);
      markDirty();
      if (el.dataset.k === 'inbound.second') renderSettings();
    });
    grid.addEventListener('click', (e) => {
      const modeBtn = e.target.closest('[data-mode]');
      if (modeBtn) { setProxyMode(modeBtn.dataset.mode); return; }
      const chip = e.target.closest('[data-chip]');
      if (chip) {
        const k = chip.dataset.chip;
        const v = chip.dataset.val;
        const arr = (getS(k) || []).slice();
        const i = arr.indexOf(v);
        if (i >= 0) arr.splice(i, 1); else arr.push(v);
        setS(k, arr);
        markDirty();
        renderSettings();
        return;
      }
      const wd = e.target.closest('[data-wd-action]');
      if (wd) { webdavAction(wd.dataset.wdAction); return; }
      if (e.target.closest('[data-nav="https"]')) switchView('https');
    });
  }

  on('aboutWebdav', 'click', (e) => {
    const wd = e.target.closest('[data-wd-action]');
    if (wd) webdavAction(wd.dataset.wdAction);
  });

  /* 日志 */
  on('refreshLogsBtn', 'click', loadLogs);
  on('clearLogsBtn', 'click', clearLogs);

  /* 弹窗 */
  on('modalClose', 'click', closeModal);
  on('modalCancel', 'click', closeModal);
  on('modalOk', 'click', submitModal);
  on('modal', 'click', (e) => { if (e.target === $('modal')) closeModal(); });

  /* HTTPS */
  on('httpsEnable', 'click', async () => {
    const certificatePem = $('certPem').value.trim();
    const privateKeyPem = $('keyPem').value.trim();
    if (!certificatePem || !privateKeyPem) {
      toast('请填写证书与私钥（或先关闭 HTTPS）');
      return;
    }
    if (!confirm('保存后容器会自动重启以生效，确定继续？')) return;
    try {
      await api('/api/https/config', { method: 'POST', body: { enabled: true, certificatePem: certificatePem, privateKeyPem: privateKeyPem } });
      toast('已保存，容器重启中…', 4000);
    } catch (e) { toast('保存失败：' + e.message); }
  });
  on('httpsDisable', 'click', async () => {
    if (!confirm('关闭 HTTPS 并重启容器？')) return;
    try {
      await api('/api/https/config', { method: 'POST', body: { enabled: false } });
      toast('已关闭，容器重启中…', 4000);
    } catch (e) { toast('操作失败：' + e.message); }
  });

  window.addEventListener('error', (e) => {
    const msg = (e && e.message) ? e.message : '页面脚本异常';
    showAlert('页面脚本异常：' + msg);
  });

  (async () => {
    if (token) {
      try { await enterApp(); return; } catch (e) { /* fall through */ }
    }
    await detectSetup();
    showLogin();
  })();
});
