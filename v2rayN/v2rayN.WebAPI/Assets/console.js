'use strict';

const TOKEN_KEY = 'v2nd_token';
const NAV_KEY = 'v2nd_nav_collapsed';
const THEME_KEY = 'v2nd_theme';

let token = localStorage.getItem(TOKEN_KEY) || '';
let setupInfo = { setupRequired: false, setupAllowedFromThisRequest: false, environmentKeyConfigured: false };
let lastStatus = null;
let subsCache = [];
let profilesCache = [];
let logsTimer = null;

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
  if (data && data.data && typeof data.data.detail === 'string' && data.data.detail) {
    return data.data.detail;
  }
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
  if (!res.ok) {
    throw new Error(errText(data, res));
  }
  return data;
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
    $('loginHint').textContent = '当前访问来源不允许在网页内初始化密码';
    $('loginBtn').textContent = '设置并登录';
    $('loginHint').textContent += '。请在容器环境变量设置 V2RAYN_WEB_API_KEY 后重启（本镜像默认 123456）。';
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
  showLogin();
}

/* ---------- 视图切换 ---------- */

const VIEWS = ['dashboard', 'subscriptions', 'profiles', 'settings', 'logs', 'about'];

async function enterApp() {
  $('loginView').classList.add('hidden');
  $('appView').classList.remove('hidden');
  await Promise.all([loadStatus(), loadSubscriptions(), loadProfiles(), loadSettings()]);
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
  if (name === 'dashboard') loadStatus();
  if (name === 'subscriptions') loadSubscriptions();
  if (name === 'profiles') { loadProfileGroups(); loadProfiles(); }
  if (name === 'settings') loadSettings();
  if (name === 'about') loadAbout();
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
  modalHandler = handler;
  const card = document.querySelector('#modal .modal-card');
  if (card) card.classList.toggle('wide', !!wide);
  $('modal').classList.remove('hidden');
}

function closeModal() {
  $('modal').classList.add('hidden');
  $('modalBody').innerHTML = '';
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
  core: '<circle cx="12" cy="12" r="3.4"/><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4M5.2 5.2l2.8 2.8M16 16l2.8 2.8M18.8 5.2L16 8M8 16l-2.8 2.8"/>',
  node: '<circle cx="12" cy="12" r="2.8"/><path d="M12 3v6M12 15v6M3 12h6M15 12h6"/>',
  port: '<rect x="3.5" y="8.5" width="17" height="7" rx="2"/><path d="M8 15.5v4M16 15.5v4"/>',
  sub: '<rect x="4" y="4" width="16" height="5" rx="1.5"/><rect x="4" y="13" width="16" height="7" rx="1.5"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  exit: '<circle cx="12" cy="12" r="9"/><path d="M3.5 12h17M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/>'
};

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
  return (n / 1073741824).toFixed(2) + ' GB';
}

function renderNotices(s, listeners) {
  const notices = [];
  if (s.coreRunning) notices.push({ tone: 'ok', text: '内核运行中' + (s.coreType ? ' · ' + s.coreType : '') });
  else notices.push({ tone: 'warn', text: '内核已停止，代理服务未生效' });
  if (!s.currentProfileName) notices.push({ tone: 'warn', text: '尚未选择节点配置' });
  (listeners || []).forEach((l) => {
    if (!l.listening) notices.push({ tone: 'err', text: (l.name || '监听器') + ' 未监听 ' + (l.listenAddress || '') + ':' + (l.port || '') });
  });
  $('bellDot').classList.toggle('hidden', notices.every((n) => n.tone === 'ok'));
  $('bellList').innerHTML = notices.map((n) =>
    '<div class="notice ' + n.tone + '">' + escapeHtml(n.text) + '</div>').join('');
}

async function loadStatus() {
  try {
    const res = await api('/api/status');
    const s = res.data || {};
    lastStatus = s;
    const running = !!s.coreRunning;
    $('coreDot').className = 'dot ' + (running ? 'on' : 'off');
    $('coreText').textContent = running ? ('运行中 · ' + (s.coreType || '')) : '已停止';

    const traffic = s.traffic || {};
    const proxyPort = s.runningProxyPort || s.configuredProxyPort || '-';
    let exitIp = '';
    let exitSub = '当前节点出口';
    const exitProfileId = s.runningProfileId || s.currentProfileId;
    if (exitProfileId) {
      try {
        const detail = await api('/api/profiles/' + encodeURIComponent(exitProfileId));
        const ipInfo = (detail.data && detail.data.ipInfo) || '';
        const match = /^(.*?)\(([^)]*)\)\s*(.*)$/.exec(ipInfo);
        if (match) {
          exitIp = match[3] || match[2] || '';
          exitSub = (match[1] || '') + (match[2] || '');
        } else {
          exitIp = ipInfo;
          exitSub = '当前节点出口';
        }
      } catch (e) { /* 出口信息非关键 */ }
    }
    $('statGrid').innerHTML = [
      statCard({ icon: 'core', k: '内核状态', v: running ? '运行中' : '已停止', tone: running ? 'ok' : 'warn', sub: running ? (s.coreType || '') : '点击下方按钮启动' }),
      statCard({ icon: 'node', k: '当前节点', v: s.currentProfileName || '未选择', sub: s.currentProfileName ? (s.coreType ? '内核 ' + s.coreType : '已选择节点') : '请选择节点' }),
      statCard({ icon: 'exit', k: '出口', v: exitIp || '未测', sub: exitSub, tone: exitIp ? 'ok' : '' }),
      statCard({ icon: 'port', k: '代理端口', v: proxyPort, sub: 'SOCKS / HTTP 代理' }),
      statCard({ icon: 'sub', k: '订阅 / 节点', v: (s.subscriptionCount || 0) + ' / ' + (s.profileCount || 0), sub: '已添加的订阅与节点' }),
      statCard({ icon: 'up', k: '上传流量', v: fmtBytes(traffic.proxyUp), sub: '本次运行累计' }),
      statCard({ icon: 'down', k: '下载流量', v: fmtBytes(traffic.proxyDown), sub: '本次运行累计' }),
    ].join('');

    const listeners = s.listeners || [];
    $('listenerCount').textContent = listeners.length ? listeners.length + ' 项' : '';
    $('listeners').innerHTML = listeners.length
      ? listeners.map((l) =>
          '<div class="item"><span class="dot ' + (l.listening ? 'on' : 'off') + '"></span>' +
          '<div class="main-col"><div class="name">' + escapeHtml(l.name || '监听器') +
          '</div><div class="sub mono">' + escapeHtml(l.listenAddress || '') + ':' + escapeHtml(l.port || '') +
          '</div></div><span class="badge ' + (l.listening ? 'ok' : '') + '">' +
          (l.listening ? '监听中' : '未监听') + '</span></div>').join('')
      : '<div class="empty-state">暂无监听信息</div>';

    $('infoCoreType').textContent = s.coreType || '-';
    $('infoVersion').textContent = s.webVersion || '-';
    $('infoRuntime').textContent = String(s.runtime || '-').split('|')[0].trim();
    $('sideVersion').textContent = s.webVersion || '—';
    $('aboutRuntime').textContent = s.runtime || '-';

    renderNotices(s, listeners);
  } catch (e) {
    if (e.message.indexOf('重新登录') === -1) toast('状态获取失败：' + e.message);
  }
}

/* ---------- 订阅 ---------- */

function intervalLabel(min) {
  const m = Number(min || 0);
  if (!m) return '手动';
  if (m < 60) return m + ' 分钟';
  if (m % 60 === 0) return (m / 60) + ' 小时';
  return m + ' 分钟';
}

function updateTimeParts(value) {
  const ts = Number(value || 0);
  if (!ts) return { date: '—', time: '' };
  const d = new Date(ts * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return {
    date: d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()),
    time: pad(d.getHours()) + ':' + pad(d.getMinutes()),
  };
}

async function loadSubscriptions() {
  const list = $('subList');
  const empty = $('subEmpty');
  if (!list) return;
  list.innerHTML = '<div class="muted" style="padding:8px">加载中…</div>';
  try {
    const res = await api('/api/subscriptions');
    subsCache = (res.data || []).filter((s) => s.id !== 'local');
    empty.classList.toggle('hidden', subsCache.length > 0);
    list.innerHTML = subsCache.map((s) => {
      const localMode = !s.url;
      const time = updateTimeParts(s.updateTime);
      return '<article class="sub-card">' +
        '<div class="card-top">' +
        '<div class="card-name">' + escapeHtml(s.remarks || s.id) + '</div>' +
        '<span class="badge' + (localMode ? '' : ' ok') + '">' + (localMode ? '本地模式' : '在线订阅') + '</span>' +
        '</div>' +
        '<div class="sub-url mono">' + escapeHtml(localMode ? '本地模式：不参与在线更新，作为独立订阅使用' : s.url) + '</div>' +
        '<div class="sub-metrics">' +
        '<div class="sm-item"><div class="k">自动更新</div><div class="v">' +
        (localMode ? '不更新' : escapeHtml(intervalLabel(s.autoUpdateInterval))) + '</div></div>' +
        '<div class="sm-item"><div class="k">上次更新</div><div class="v">' +
        '<span class="time">' + escapeHtml(time.date) + '</span>' +
        '<span class="time">' + escapeHtml(time.time) + '</span></div></div>' +
        '</div>' +
        '<div class="card-actions">' +
        (localMode ? '' : '<button class="sm ghost" data-sub-action="update" data-id="' + escapeHtml(s.id) + '">更新</button>') +
        '<button class="sm" data-sub-action="edit" data-id="' + escapeHtml(s.id) + '">编辑</button>' +
        '<button class="sm danger" data-sub-action="delete" data-id="' + escapeHtml(s.id) + '">删除</button>' +
        '</div></article>';
    }).join('');
  } catch (e) {
    list.innerHTML = '';
    empty.classList.remove('hidden');
    empty.textContent = '订阅加载失败：' + e.message;
  }
}

function subModal(s) {
  const editing = !!s;
  openModal(editing ? '编辑订阅' : '添加订阅',
    '<div class="field"><label for="f_remarks">名称</label>' +
    '<input id="f_remarks" placeholder="例如：机场 A" value="' + escapeHtml(editing ? s.remarks : '') + '"></div>' +
    '<div class="field"><label for="f_url">订阅链接</label>' +
    '<input id="f_url" placeholder="留空则创建本地模式订阅" value="' + escapeHtml(editing ? s.url : '') + '">' +
    '<p class="note" style="margin:6px 0 0">留空表示「本地模式」：作为独立订阅使用，不参与在线更新。</p></div>' +
    '<div class="field"><label for="f_memo">备注（可选）</label>' +
    '<input id="f_memo" value="' + escapeHtml(editing ? (s.memo || '') : '') + '"></div>',
    editing ? '保存' : '添加',
    async () => {
      const remarks = $('f_remarks').value.trim();
      const url = $('f_url').value.trim();
      const memo = $('f_memo').value.trim();
      if (!remarks) { toast('请填写名称'); return false; }
      if (editing) {
        const payload = Object.assign({}, {
          remarks: remarks,
          url: url,
          moreUrl: s.moreUrl,
          enabled: s.enabled,
          userAgent: s.userAgent,
          requestHeaders: s.requestHeaders,
          filter: s.filter,
          autoUpdateInterval: s.autoUpdateInterval,
          convertTarget: s.convertTarget,
          memo: memo,
          sort: s.sort,
          prevProfile: s.prevProfile,
          nextProfile: s.nextProfile,
          preSocksPort: s.preSocksPort,
          customCoreType: s.customCoreType,
          preResolver: s.preResolver,
        });
        await api('/api/subscriptions/' + encodeURIComponent(s.id), { method: 'PUT', body: payload });
        toast('订阅已保存');
      } else {
        const r = await api('/api/subscriptions', {
          method: 'POST',
          body: { remarks: remarks, url: url, memo: memo || null, enabled: true },
        });
        toast(url ? '订阅已添加，正在拉取节点…' : '已添加本地模式订阅');
        const newId = r && r.data && (r.data.id || (r.data.data && r.data.data.id));
        if (newId && url) triggerSubUpdate(newId);
      }
      loadSubscriptions();
      if (!editing && url) setTimeout(() => { loadProfiles(); loadStatus(); loadSubscriptions(); }, 5000);
    });
}

async function triggerSubUpdate(id) {
  try {
    await api('/api/subscriptions/' + encodeURIComponent(id) + '/update', { method: 'POST' });
    setTimeout(() => { loadProfiles(); loadStatus(); loadSubscriptions(); }, 5000);
  } catch (e) {
    toast('更新失败：' + e.message);
  }
}

async function updateAllSubscriptions() {
  try {
    await api('/api/subscriptions/update', { method: 'POST', body: { subscriptionId: null, useProxy: false } });
    toast('已开始更新全部订阅，稍后自动刷新…', 3600);
    setTimeout(() => { loadProfiles(); loadStatus(); loadSubscriptions(); }, 6000);
  } catch (e) {
    toast('更新失败：' + e.message);
  }
}

async function deleteSubscription(id) {
  const s = subsCache.find((x) => x.id === id);
  if (!confirm('删除订阅「' + (s ? s.remarks : id) + '」？')) return;
  try {
    await api('/api/subscriptions/' + encodeURIComponent(id), { method: 'DELETE' });
    toast('已删除');
    loadSubscriptions();
    loadStatus();
  } catch (e) {
    toast('删除失败：' + e.message);
  }
}

/* ---------- 节点 ---------- */

function delayLabel(p) {
  if (!p || p.delay === undefined || p.delay === null || p.delay <= 0) return '—';
  return p.delay + ' ms';
}

async function loadProfileGroups() {
  try {
    const res = await api('/api/profile-groups');
    renderProfileGroups(res.data || []);
  } catch (e) { /* 分组非关键 */ }
}

async function changeProfileGroup(id) {
  try {
    await api('/api/profile-groups/current', { method: 'PUT', body: { subscriptionId: id } });
    await loadProfiles();
  } catch (e) {
    toast('切换订阅失败：' + e.message);
  }
}

let selectedProfileId = null;

function visibleProfiles() {
  const q = (($('profileSearch') && $('profileSearch').value) || '').trim().toLowerCase();
  let list = profilesCache.filter((p) =>
    !q || (p.remarks || '').toLowerCase().includes(q) || (p.address || '').toLowerCase().includes(q));
  const sort = ($('profileSort') && $('profileSort').value) || 'default';
  if (sort === 'delay') {
    list = list.slice().sort((a, b) => (a.delay > 0 ? a.delay : 1e12) - (b.delay > 0 ? b.delay : 1e12));
  } else if (sort === 'speed') {
    list = list.slice().sort((a, b) => Number(b.speed || 0) - Number(a.speed || 0));
  }
  return list;
}

function renderProfiles() {
  const wrap = $('profileCards');
  const empty = $('profileEmpty');
  if (!wrap) return;
  const list = visibleProfiles();
  empty.classList.toggle('hidden', list.length > 0);
  empty.textContent = profilesCache.length ? '没有匹配的节点' : '还没有节点。请先在「订阅」中添加订阅并更新，或使用「导入节点」粘贴分享链接。';
  wrap.innerHTML = list.map((p) => {
    const selected = selectedProfileId === p.indexId;
    const speed = Number(p.speed || 0) > 0 ? Number(p.speed).toFixed(2) + ' MB/s' : '—';
    return '<article class="profile-card' + (selected ? ' selected' : '') + (p.isCurrent ? ' current' : '') +
      '" data-prof-card="' + escapeHtml(p.indexId) + '">' +
      '<div class="card-top"><span class="proto">' + escapeHtml(p.protocol || 'node') + '</span>' +
      (p.isCurrent ? '<span class="badge ok" style="margin-left:auto">使用中</span>' : '') + '</div>' +
      '<div class="card-name">' + escapeHtml(p.remarks || p.indexId) + '</div>' +
      '<div class="card-addr mono">' + escapeHtml(p.address || '') +
      (p.port ? ':' + escapeHtml(p.port) : '') + '</div>' +
      '<div class="metrics">' +
      '<div class="metric"><div class="k">出口 IP</div><div class="v" title="' +
      escapeHtml(p.ipInfo || '') + '">' + escapeHtml(p.ipInfo || '—') + '</div></div>' +
      '<div class="metric"><div class="k">下载速度</div><div class="v">' + escapeHtml(speed) + '</div></div>' +
      '<div class="metric"><div class="k">延迟</div><div class="v">' + escapeHtml(delayLabel(p)) + '</div></div>' +
      '</div>' +
      '<div class="card-actions">' +
      (p.isCurrent ? '' : '<button class="sm primary" data-prof-action="select" data-id="' + escapeHtml(p.indexId) + '">使用</button>') +
      '<button class="sm ghost" data-prof-action="latency" data-id="' + escapeHtml(p.indexId) + '">测延迟</button>' +
      '<button class="sm" data-prof-action="edit" data-id="' + escapeHtml(p.indexId) + '">编辑</button>' +
      '<button class="sm danger" data-prof-action="delete" data-id="' + escapeHtml(p.indexId) + '">删除</button>' +
      '</div></article>';
  }).join('');
}

async function loadProfiles() {
  try {
    const res = await api('/api/profiles');
    profilesCache = res.data || [];
    renderProfiles();
  } catch (e) {
    $('profileCards').innerHTML = '';
    $('profileEmpty').classList.remove('hidden');
    $('profileEmpty').textContent = '节点加载失败：' + e.message;
  }
}

function openImportModal() {
  openModal('导入节点',
    '<div class="field"><label for="f_content">粘贴分享链接或订阅内容</label>' +
    '<textarea id="f_content" style="min-height:180px" placeholder="支持每行一个 vmess:// / vless:// / trojan:// / ss:// 链接，或 Base64 订阅内容"></textarea></div>',
    '导入',
    async () => {
      const content = $('f_content').value.trim();
      if (!content) { toast('请粘贴内容'); return false; }
      await api('/api/profiles/import', {
        method: 'POST',
        body: { content: content, subscriptionId: null, isSubscription: false },
      });
      toast('导入完成');
      loadProfiles();
      loadStatus();
    });
}

async function selectProfile(id) {
  try {
    await api('/api/profiles/' + encodeURIComponent(id) + '/select', { method: 'POST' });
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
    toast('已开始真实连接测试，完成后自动刷新…', 3200);
    let tries = 0;
    const timer = setInterval(async () => {
      tries++;
      try {
        const detail = await api('/api/profiles/' + encodeURIComponent(id));
        const p = (detail && detail.data) || {};
        if ((p.ipInfo && p.ipInfo.length > 0) || (p.delay && p.delay > 0 && tries >= 4)) {
          clearInterval(timer);
          loadProfiles();
          loadStatus();
          return;
        }
      } catch (e) { /* 继续等待 */ }
      if (tries >= 15) {
        clearInterval(timer);
        loadProfiles();
      }
    }, 1500);
  } catch (e) {
    toast('测速失败：' + e.message);
  }
}

let profileEditorOptions = null;

async function getProfileEditorOptions() {
  if (profileEditorOptions) return profileEditorOptions;
  try {
    const res = await api('/api/editor-options');
    profileEditorOptions = (res && res.data && res.data.profiles) || {};
  } catch (e) {
    profileEditorOptions = {};
  }
  return profileEditorOptions;
}

function inputValue(id) {
  const el = $(id);
  return el ? String(el.value || '').trim() : '';
}

function jsonObject(value) {
  try {
    const parsed = JSON.parse(value || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (e) {
    return {};
  }
}

function jsonGet(obj, key) {
  const found = Object.keys(obj).find((k) => k.toLowerCase() === key.toLowerCase());
  return found ? obj[found] : '';
}

function jsonSet(obj, key, value) {
  const found = Object.keys(obj).find((k) => k.toLowerCase() === key.toLowerCase());
  obj[found || key] = value;
}

function selectOptions(values, selected, emptyLabel) {
  const list = [];
  const seen = new Set();
  const add = (value, label) => {
    const key = String(value == null ? '' : value);
    if (seen.has(key)) return;
    seen.add(key);
    const isSelected = key === String(selected == null ? '' : selected);
    list.push('<option value="' + escapeHtml(key) + '"' + (isSelected ? ' selected' : '') + '>' +
      escapeHtml(label) + '</option>');
  };
  if (emptyLabel !== undefined) add('', emptyLabel);
  (values || []).forEach((value) => add(value, value == null || value === '' ? (emptyLabel || '无') : value));
  if (selected != null && selected !== '' && !seen.has(String(selected))) add(selected, selected);
  return list.join('');
}

function profileEditHtml(item, opts) {
  const networks = opts.networks || ['tcp', 'kcp', 'ws', 'http', 'h2', 'quic', 'grpc', 'httpupgrade', 'xhttp', 'raw'];
  const securities = opts.streamSecurityTypes || ['', 'tls', 'reality'];
  const fingerprints = opts.fingerprints || ['chrome', 'firefox', 'safari', 'random', 'randomized', 'edge'];
  const flows = opts.flows || ['xtls-rprx-vision'];
  const grpcModes = opts.grpcModes || ['gun', 'multi'];
  const vmessSecurities = opts.vmessSecurities || ['auto', 'aes-128-gcm', 'chacha20-poly1305', 'none'];
  const proto = jsonObject(item.protoExtra);
  const transport = jsonObject(item.transportExtra);
  const allowInsecure = String(item.allowInsecure || '').toLowerCase() === 'true';
  return `
    <div class="edit-section">
      <div class="edit-section-head">基础</div>
      <div class="form-grid">
        <div class="field"><label for="f_remark">别名 (remarks)</label><input id="f_remark" value="${escapeHtml(item.remarks || '')}"></div>
        <div class="field"><label>协议</label><input disabled value="${escapeHtml(String(item.configType || '').toUpperCase())}"></div>
        <div class="field"><label for="f_address">地址 (address)</label><input id="f_address" value="${escapeHtml(item.address || '')}"></div>
        <div class="field"><label for="f_port">端口 (port)</label><input id="f_port" type="number" min="1" max="65535" value="${escapeHtml(item.port || '')}"></div>
        <div class="field"><label for="f_password">密码 / 用户 ID (id)</label><input id="f_password" value="${escapeHtml(item.password || '')}"></div>
        <div class="field"><label for="f_username">用户名</label><input id="f_username" value="${escapeHtml(item.username || '')}"></div>
      </div>
    </div>
    <div class="edit-section">
      <div class="edit-section-head">底层传输</div>
      <div class="form-grid">
        <div class="field"><label for="f_network">传输协议 (network)</label><select id="f_network">${selectOptions(networks, item.network || 'tcp')}</select></div>
        <div class="field"><label for="f_security">传输层安全 (TLS)</label><select id="f_security">${selectOptions(securities, item.streamSecurity || '', '无')}</select></div>
        <div class="field"><label for="f_sni">SNI</label><input id="f_sni" value="${escapeHtml(item.sni || '')}"></div>
        <div class="field"><label for="f_alpn">ALPN</label><input id="f_alpn" value="${escapeHtml(item.alpn || '')}" placeholder="h2,http/1.1"></div>
        <div class="field"><label for="f_fingerprint">指纹 (Fingerprint)</label><select id="f_fingerprint">${selectOptions(fingerprints, item.fingerprint || '', '默认')}</select></div>
        <div class="field" id="f_hostField"><label for="f_host">Host / 伪装域名</label><input id="f_host" value="${escapeHtml(jsonGet(transport, 'Host'))}"></div>
        <div class="field" id="f_pathField"><label for="f_path">路径 Path</label><input id="f_path" value="${escapeHtml(jsonGet(transport, 'Path'))}"></div>
        <div class="field" id="f_grpcAuthorityField"><label for="f_grpcAuthority">gRPC Authority</label><input id="f_grpcAuthority" value="${escapeHtml(jsonGet(transport, 'GrpcAuthority') || jsonGet(transport, 'Host'))}"></div>
        <div class="field" id="f_grpcField"><label for="f_grpcServiceName">gRPC serviceName</label><input id="f_grpcServiceName" value="${escapeHtml(jsonGet(transport, 'GrpcServiceName'))}"></div>
        <div class="field" id="f_grpcModeField"><label for="f_grpcMode">gRPC 模式</label><select id="f_grpcMode">${selectOptions(grpcModes, jsonGet(transport, 'GrpcMode'), '默认')}</select></div>
      </div>
    </div>
    <div class="edit-section hidden" id="f_flowSection">
      <div class="form-grid">
        <div class="field"><label for="f_flow">流控 (flow)</label><select id="f_flow">${selectOptions(flows, jsonGet(proto, 'Flow'), '无')}</select></div>
        <div class="field"><label for="f_vlessEncryption">加密方式 (encryption)</label><input id="f_vlessEncryption" value="${escapeHtml(jsonGet(proto, 'VlessEncryption') || 'none')}" placeholder="none"></div>
      </div>
    </div>
    <div class="edit-section hidden" id="f_ssSection">
      <div class="field"><label for="f_ssMethod">加密方式</label><input id="f_ssMethod" value="${escapeHtml(jsonGet(proto, 'SsMethod'))}" placeholder="aes-256-gcm"></div>
    </div>
    <div class="edit-section hidden" id="f_vmessSection">
      <div class="form-grid">
        <div class="field"><label for="f_vmessSecurity">VMess 加密</label><select id="f_vmessSecurity">${selectOptions(vmessSecurities, jsonGet(proto, 'VmessSecurity'), '自动')}</select></div>
        <div class="field"><label for="f_alterId">AlterId</label><input id="f_alterId" type="number" min="0" value="${escapeHtml(jsonGet(proto, 'AlterId') || '0')}"></div>
      </div>
    </div>
    <div class="edit-section hidden" id="f_realitySection">
      <div class="edit-section-head">Reality</div>
      <div class="form-grid">
        <div class="field"><label for="f_publicKey">公钥 PublicKey</label><input id="f_publicKey" value="${escapeHtml(item.publicKey || '')}"></div>
        <div class="field"><label for="f_shortId">ShortId</label><input id="f_shortId" value="${escapeHtml(item.shortId || '')}"></div>
        <div class="field"><label for="f_spiderX">SpiderX</label><input id="f_spiderX" value="${escapeHtml(item.spiderX || '')}"></div>
      </div>
    </div>
    <div class="edit-section hidden" id="f_tlsSection">
      <div class="edit-section-head">证书</div>
      <label class="check-row">
        <input type="checkbox" id="f_allowInsecure"${allowInsecure ? ' checked' : ''}>
        <span class="check-text"><strong>跳过证书验证</strong><small>对应 AllowInsecure，仅在自签证书或测试环境使用，会降低安全性。</small></span>
      </label>
      <div class="cert-actions">
        <button type="button" class="sm ghost" data-cert-action="leaf">获取证书</button>
        <button type="button" class="sm ghost" data-cert-action="chain">获取证书链</button>
        <span class="badge" id="f_certState">${item.cert ? '已设置证书' : '未设置证书'}</span>
      </div>
      <div class="field"><label for="f_echConfigList">EchConfigList</label><input id="f_echConfigList" value="${escapeHtml(item.echConfigList || '')}"></div>
      <div class="field"><label for="f_verifyPeerCertByName">Verify Peer Cert By Name（可选，逗号分隔）</label><input id="f_verifyPeerCertByName" value="${escapeHtml(item.verifyPeerCertByName || '')}"></div>
      <div class="field"><label for="f_cert">固定证书 PEM</label><textarea id="f_cert" placeholder="-----BEGIN CERTIFICATE-----">${escapeHtml(item.cert || '')}</textarea></div>
      <div class="field"><label for="f_certSha">证书 SHA256（保存时自动计算）</label><input id="f_certSha" class="mono" readonly value="${escapeHtml(item.certSha || '')}"></div>
    </div>
    <div class="edit-section">
      <div class="edit-section-head">高级</div>
      <div class="field"><label for="f_finalmask">Finalmask（JSON，可留空）</label><textarea id="f_finalmask" class="mono" placeholder='{"tcp":[{"type":"fragment"}]}'>${escapeHtml(item.finalmask || '')}</textarea></div>
    </div>
    <div class="edit-section">
      <label class="check-row">
        <input type="checkbox" id="f_muxEnabled"${item.muxEnabled === true ? ' checked' : ''}>
        <span class="check-text"><strong>开启 Mux 多路复用</strong><small>部分协议或内核组合不支持，按需开启。</small></span>
      </label>
    </div>`;
}

function syncProfileEditor(configType) {
  const security = inputValue('f_security');
  const network = inputValue('f_network') || 'tcp';
  const show = (id, visible) => {
    const el = $(id);
    if (el) el.classList.toggle('hidden', !visible);
  };
  const isWebLike = ['ws', 'httpupgrade', 'xhttp', 'splithttp', 'raw'].includes(network);
  show('f_tlsSection', security === 'tls');
  show('f_realitySection', security === 'reality');
  show('f_flowSection', configType === 'vless');
  show('f_ssSection', configType === 'shadowsocks');
  show('f_vmessSection', configType === 'vmess');
  show('f_hostField', isWebLike || network === 'h2' || network === 'http');
  show('f_pathField', isWebLike || network === 'h2' || network === 'http');
  show('f_grpcField', network === 'grpc');
  show('f_grpcAuthorityField', network === 'grpc');
  show('f_grpcModeField', network === 'grpc');
}

function attachProfileEditor(configType) {
  syncProfileEditor(configType);
  const onChange = () => syncProfileEditor(configType);
  ['f_security', 'f_network'].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener('change', onChange);
  });
  document.querySelectorAll('#modalBody [data-cert-action]').forEach((btn) => {
    btn.addEventListener('click', () => fetchProfileCertificate(btn.dataset.certAction === 'chain'));
  });
}

async function fetchProfileCertificate(chain) {
  const address = inputValue('f_address');
  const port = parseInt(inputValue('f_port'), 10);
  if (!address || !port || port < 1 || port > 65535) {
    toast('请先填写有效的地址和端口');
    return;
  }
  const buttons = document.querySelectorAll('#modalBody [data-cert-action]');
  buttons.forEach((btn) => { btn.disabled = true; });
  try {
    const res = await api('/api/profiles/certificate', {
      method: 'POST',
      body: {
        address: address,
        port: port,
        sni: inputValue('f_sni') || inputValue('f_host') || address,
        verifyPeerCertByName: inputValue('f_verifyPeerCertByName'),
        chain: !!chain,
      },
    });
    const data = (res && res.data) || {};
    const certEl = $('f_cert');
    if (certEl) certEl.value = data.certificatePem || '';
    const shaEl = $('f_certSha');
    if (shaEl) shaEl.value = data.certSha256 || '';
    const state = $('f_certState');
    if (state) {
      state.textContent = chain ? '已获取证书链' : '已获取证书';
      state.className = 'badge ok';
    }
    toast(chain ? '已获取证书链' : '已获取证书');
  } catch (e) {
    toast('获取证书失败：' + e.message);
  } finally {
    buttons.forEach((btn) => { btn.disabled = false; });
  }
}

async function editProfile(id) {
  try {
    const res = await api('/api/profiles/' + encodeURIComponent(id));
    const item = res.data || {};
    const opts = await getProfileEditorOptions();
    const configType = String(item.configType || '').toLowerCase();
    openModal('编辑节点', profileEditHtml(item, opts), '保存', async () => {
      const remarks = inputValue('f_remark');
      const address = inputValue('f_address');
      const port = parseInt(inputValue('f_port'), 10);
      if (!remarks) { toast('请填写名称'); return false; }
      if (!address || !port || port < 1 || port > 65535) {
        toast('请填写有效的地址和端口');
        return false;
      }

      item.remarks = remarks;
      item.address = address;
      item.port = port;
      item.password = inputValue('f_password');
      item.username = inputValue('f_username');
      item.network = inputValue('f_network');
      item.streamSecurity = inputValue('f_security');
      item.sni = inputValue('f_sni');
      item.alpn = inputValue('f_alpn');
      item.fingerprint = inputValue('f_fingerprint');
      item.muxEnabled = !!($('f_muxEnabled') && $('f_muxEnabled').checked);

      if (item.streamSecurity === 'tls') {
        item.allowInsecure = ($('f_allowInsecure') && $('f_allowInsecure').checked) ? 'true' : 'false';
        item.cert = inputValue('f_cert');
        item.certSha = inputValue('f_certSha');
        item.verifyPeerCertByName = inputValue('f_verifyPeerCertByName');
        item.echConfigList = inputValue('f_echConfigList');
      }
      if (item.streamSecurity === 'reality') {
        item.publicKey = inputValue('f_publicKey');
        item.shortId = inputValue('f_shortId');
        item.spiderX = inputValue('f_spiderX');
      }

      const finalmask = inputValue('f_finalmask');
      if (finalmask) {
        try {
          JSON.parse(finalmask);
        } catch (e) {
          toast('Finalmask 必须是有效的 JSON');
          return false;
        }
      }
      item.finalmask = finalmask;

      const proto = jsonObject(item.protoExtra);
      const transport = jsonObject(item.transportExtra);
      if (configType === 'vless') {
        jsonSet(proto, 'Flow', inputValue('f_flow'));
        jsonSet(proto, 'VlessEncryption', inputValue('f_vlessEncryption'));
      }
      if (configType === 'shadowsocks') jsonSet(proto, 'SsMethod', inputValue('f_ssMethod'));
      if (configType === 'vmess') {
        jsonSet(proto, 'VmessSecurity', inputValue('f_vmessSecurity'));
        jsonSet(proto, 'AlterId', inputValue('f_alterId'));
      }
      if (['ws', 'httpupgrade', 'xhttp', 'splithttp', 'raw', 'h2', 'http'].includes(item.network)) {
        jsonSet(transport, 'Host', inputValue('f_host'));
      }
      if (['ws', 'httpupgrade', 'xhttp', 'splithttp', 'raw', 'h2', 'http'].includes(item.network)) {
        jsonSet(transport, 'Path', inputValue('f_path'));
      }
      if (item.network === 'grpc') {
        jsonSet(transport, 'GrpcAuthority', inputValue('f_grpcAuthority'));
        jsonSet(transport, 'GrpcServiceName', inputValue('f_grpcServiceName'));
        jsonSet(transport, 'GrpcMode', inputValue('f_grpcMode'));
      }
      item.protoExtra = JSON.stringify(proto);
      item.transportExtra = JSON.stringify(transport);

      await api('/api/profiles/' + encodeURIComponent(id), { method: 'PUT', body: item });
      toast('已保存');
      loadProfiles();
    }, true);
    attachProfileEditor(configType);
  } catch (e) {
    toast('读取节点失败：' + e.message);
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

/* ---------- 设置 ---------- */

let settingsState = null;
let routingProfilesCache = [];

function fillDatalist(id, values) {
  const el = $(id);
  if (!el) return;
  el.innerHTML = (values || []).map((v) => '<option value="' + escapeHtml(v) + '"></option>').join('');
}

function renderDestOverride(options, selected) {
  const box = $('setDestOverride');
  if (!box) return;
  const chosen = selected || [];
  box.innerHTML = (options || []).map((p) =>
    '<label class="check" style="margin:0"><input type="checkbox" value="' + escapeHtml(p) + '"' +
    (chosen.indexOf(p) >= 0 ? ' checked' : '') + '> ' + escapeHtml(p) + '</label>').join('');
}

function updateSecondPortPreview() {
  const port = Number($('setLocalPort').value || 0);
  const value = $('setSecondPortValue');
  if (value) value.value = port > 0 && port < 65535 ? String(port + 1) : '—';
}

function renderSettings(s) {
  if (!s) return;
  const inbound = s.inbound || {};
  $('setLocalPort').value = inbound.localPort || '';
  $('setUdp').checked = !!inbound.udpEnabled;
  $('setSniffing').checked = !!inbound.sniffingEnabled;
  $('setRouteOnly').checked = !!inbound.routeOnly;
  $('setSecondPort').checked = !!inbound.secondLocalPortEnabled;
  $('setSecondUser').value = inbound.secondLocalPortUserName || '';
  $('setSecondPass').value = inbound.secondLocalPortPassword || '';
  $('secondPortBox').classList.toggle('hidden', !inbound.secondLocalPortEnabled);
  updateSecondPortPreview();

  const options = s.options || {};
  renderDestOverride(options.destOverrideProtocols, inbound.destOverride);

  const strategy = $('setDomainStrategy');
  strategy.innerHTML = (options.routingBasicDomainStrategies || []).map((v) =>
    '<option value="' + escapeHtml(v) + '"' + (v === s.domainStrategy ? ' selected' : '') + '>' + escapeHtml(v) + '</option>').join('');
  const strategySbox = $('setDomainStrategySbox');
  strategySbox.innerHTML = (options.routingBasicDomainStrategies4Singbox || []).map((v) =>
    '<option value="' + escapeHtml(v) + '"' + (v === s.domainStrategy4Singbox ? ' selected' : '') + '>' + escapeHtml(v) + '</option>').join('');

  const speed = s.speedTest || {};
  $('setSpeedTestUrl').value = speed.speedTestUrl || '';
  $('setSpeedPingUrl').value = speed.speedPingTestUrl || '';
  $('setIpApiUrl').value = speed.ipapiUrl || '';
  $('setSpeedTimeout').value = speed.speedTestTimeout || '';
  $('setMixedConcurrency').value = speed.mixedConcurrencyCount || '';
  $('setUdpTarget').value = speed.udpTestTarget || '';
}

async function loadSettings() {
  try {
    const [res, routing] = await Promise.all([
      api('/api/settings'),
      api('/api/settings/routing-profiles'),
    ]);
    settingsState = res.data || null;
    routingProfilesCache = routing.data || [];
    renderSettings(settingsState);
    const options = (settingsState && settingsState.options) || {};
    fillDatalist('speedTestUrlList', options.speedTestUrls);
    fillDatalist('speedPingUrlList', options.speedPingTestUrls);
    fillDatalist('ipApiUrlList', options.ipapiUrls);
    fillDatalist('udpTargetList', options.udpTestTargets);
    const select = $('setRoutingProfile');
    select.innerHTML = routingProfilesCache.map((item) =>
      '<option value="' + escapeHtml(item.id) + '"' + (item.isActive ? ' selected' : '') + '>' +
      escapeHtml(item.remarks || item.id) + '</option>').join('');
    await loadHttps();
  } catch (e) {
    toast('设置加载失败：' + e.message);
  }
}

function renderProfileGroups(groups) {
  const select = $('profileGroupSelect');
  if (!select) return;
  const current = groups.find((g) => g.isCurrent) || groups[0];
  select.innerHTML = groups.map((g) => {
    const label = !g.id ? '全部' : (g.id === 'local' ? '本地订阅' : (g.name || g.messageKey || g.id));
    return '<option value="' + escapeHtml(g.id) + '"' + (g.isCurrent ? ' selected' : '') + '>' +
      escapeHtml(label) + '（' + (g.profileCount || 0) + '）</option>';
  }).join('');
  return current;
}

async function saveSettings() {
  if (!settingsState) {
    toast('设置尚未加载');
    return;
  }
  const secondEnabled = $('setSecondPort').checked;
  const secondUser = $('setSecondUser').value.trim();
  const secondPass = $('setSecondPass').value.trim();
  if (secondEnabled && ((secondUser.length === 0) !== (secondPass.length === 0))) {
    toast('第二端口的用户名和密码需同时填写或同时留空');
    return;
  }
  const inbound = Object.assign({}, settingsState.inbound, {
    localPort: Number($('setLocalPort').value),
    udpEnabled: $('setUdp').checked,
    sniffingEnabled: $('setSniffing').checked,
    routeOnly: $('setRouteOnly').checked,
    secondLocalPortEnabled: secondEnabled,
    secondLocalPortUserName: secondUser,
    secondLocalPortPassword: secondPass,
    allowLANConn: true,
    destOverride: Array.prototype.map.call(
      document.querySelectorAll('#setDestOverride input:checked'), (el) => el.value),
  });
  const speedTest = Object.assign({}, settingsState.speedTest, {
    speedTestUrl: $('setSpeedTestUrl').value.trim(),
    speedPingTestUrl: $('setSpeedPingUrl').value.trim(),
    ipAPIUrl: $('setIpApiUrl').value.trim(),
    speedTestTimeout: Number($('setSpeedTimeout').value),
    mixedConcurrencyCount: Number($('setMixedConcurrency').value),
    udpTestTarget: $('setUdpTarget').value.trim(),
  });
  const body = {
    inbound: inbound,
    core: settingsState.core,
    application: settingsState.application,
    speedTest: speedTest,
    coreTypes: settingsState.coreTypes,
    domainStrategy: $('setDomainStrategy').value,
    domainStrategy4Singbox: $('setDomainStrategySbox').value,
  };
  $('saveSettingsBtn').disabled = true;
  try {
    await api('/api/settings/apply', { method: 'PUT', body: body });
    toast('设置已保存并应用');
    loadStatus();
  } catch (e) {
    toast('保存失败：' + e.message);
  } finally {
    $('saveSettingsBtn').disabled = false;
  }
}

async function applyRoutingMode() {
  const id = $('setRoutingProfile').value;
  if (!id) return;
  try {
    await api('/api/settings/routing-profiles/' + encodeURIComponent(id) + '/activate', { method: 'POST' });
    toast('路由模式已应用');
    loadStatus();
  } catch (e) {
    toast('应用失败：' + e.message);
  }
}

async function refreshRoutingRules() {
  $('refreshRoutingBtn').disabled = true;
  try {
    const res = await api('/api/settings/routing/refresh', { method: 'POST' });
    const updated = res && res.data && res.data.updated;
    toast('规则已更新' + (updated ? '（' + updated + ' 项）' : ''));
  } catch (e) {
    toast('更新失败：' + e.message);
  } finally {
    $('refreshRoutingBtn').disabled = false;
  }
}

async function loadAbout() {
  try {
    const a = await api('/api/about');
    $('aboutSource').textContent = a.sourceVersion || '-';
    $('aboutBuild').textContent = a.buildVersion || '-';
    if (lastStatus) $('aboutRuntime').textContent = lastStatus.runtime || '-';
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

  on('bellBtn', 'click', (e) => { e.stopPropagation(); openMenu('bellPanel'); });
  on('avatarBtn', 'click', (e) => { e.stopPropagation(); openMenu('userPanel'); });
  on('bellPanel', 'click', (e) => e.stopPropagation());
  on('userPanel', 'click', (e) => {
    e.stopPropagation();
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'about') switchView('about');
    if (btn.dataset.action === 'logout') doLogout();
  });
  document.addEventListener('click', closeMenus);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeMenus();
      document.body.classList.remove('nav-open');
      closeModal();
    }
  });

  document.querySelectorAll('aside a').forEach((a) => {
    a.addEventListener('click', () => switchView(a.dataset.view));
  });

  on('refreshBtn', 'click', () => { loadStatus(); loadSubscriptions(); loadProfiles(); toast('已刷新'); });
  on('refreshProfilesBtn', 'click', () => { loadProfileGroups(); loadProfiles(); toast('已刷新'); });
  on('profileGroupSelect', 'change', (e) => changeProfileGroup(e.target.value));
  on('toTopBtn', 'click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

  on('startCore', 'click', async () => {
    try { await api('/api/core/start', { method: 'POST' }); toast('已启动'); loadStatus(); }
    catch (e) { toast('启动失败：' + e.message); }
  });
  on('stopCore', 'click', async () => {
    try { await api('/api/core/stop', { method: 'POST' }); toast('已停止'); loadStatus(); }
    catch (e) { toast('停止失败：' + e.message); }
  });
  on('restartCore', 'click', async () => {
    try { await api('/api/core/restart', { method: 'POST' }); toast('已重启'); loadStatus(); }
    catch (e) { toast('重启失败：' + e.message); }
  });

  /* 订阅事件 */
  on('addSubBtn', 'click', () => subModal(null));
  on('updateAllSubs', 'click', updateAllSubscriptions);
  on('dashUpdateSubs', 'click', updateAllSubscriptions);
  on('subList', 'click', (e) => {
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

  /* 节点事件 */
  on('importProfilesBtn', 'click', openImportModal);
  on('dashImport', 'click', openImportModal);
  on('profileSearch', 'input', renderProfiles);
  on('profileSort', 'change', renderProfiles);
  on('profileCards', 'click', (e) => {
    const btn = e.target.closest('button[data-prof-action]');
    if (btn) {
      const id = btn.dataset.id;
      const action = btn.dataset.profAction;
      if (action === 'select') selectProfile(id);
      if (action === 'latency') testLatency(id);
      if (action === 'edit') editProfile(id);
      if (action === 'delete') deleteProfile(id);
      return;
    }
    const card = e.target.closest('[data-prof-card]');
    if (card) {
      selectedProfileId = selectedProfileId === card.dataset.profCard ? null : card.dataset.profCard;
      renderProfiles();
    }
  });

  /* 日志事件 */
  on('refreshLogsBtn', 'click', loadLogs);
  on('clearLogsBtn', 'click', clearLogs);

  /* 设置事件 */
  on('saveSettingsBtn', 'click', saveSettings);
  on('applyRoutingBtn', 'click', applyRoutingMode);
  on('refreshRoutingBtn', 'click', refreshRoutingRules);
  on('setLocalPort', 'input', updateSecondPortPreview);
  on('setSecondPort', 'change', () => {
    $('secondPortBox').classList.toggle('hidden', !$('setSecondPort').checked);
  });

  /* 弹窗事件 */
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

  setInterval(() => {
    if (token && !$('appView').classList.contains('hidden') && !$('view-dashboard').classList.contains('hidden')) {
      loadStatus();
    }
  }, 15000);

  (async () => {
    if (token) {
      try { await enterApp(); return; } catch (e) { /* fall through */ }
    }
    await detectSetup();
    showLogin();
  })();
});
