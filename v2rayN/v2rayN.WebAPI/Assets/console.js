'use strict';

const TOKEN_KEY = 'v2nd_token';
const NAV_KEY = 'v2nd_nav_collapsed';
const THEME_KEY = 'v2nd_theme';
let token = localStorage.getItem(TOKEN_KEY) || '';
let setupRequired = false;
let lastStatus = null;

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
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), ms || 2600);
}

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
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
  if (res.status === 401) {
    token = '';
    localStorage.removeItem(TOKEN_KEY);
    showLogin();
    throw new Error('unauthorized');
  }
  if (!res.ok) {
    const msg = (data && (data.error || data.code || data.message)) || ('HTTP ' + res.status);
    throw new Error(msg);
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
    setupRequired = !!(st && st.setupRequired);
  } catch (e) {
    setupRequired = false;
  }
  $('confirmWrap').classList.toggle('hidden', !setupRequired);
  $('loginTitle').textContent = setupRequired ? '初始化管理密码' : 'v2rayND 控制台';
  $('loginHint').textContent = setupRequired
    ? '首次使用，请设置管理密码（至少 6 位）'
    : '请输入管理密码登录';
  $('loginBtn').textContent = setupRequired ? '设置并登录' : '登录';
  $('keyInput').setAttribute('autocomplete', setupRequired ? 'new-password' : 'current-password');
}

async function doLogin() {
  const key = $('keyInput').value;
  const msg = $('loginMsg');
  msg.className = 'msg';
  if (!key || key.length < 6) {
    msg.textContent = '密码至少 6 位';
    msg.classList.add('err');
    return;
  }
  $('loginBtn').disabled = true;
  try {
    let data;
    if (setupRequired) {
      const confirmKey = $('keyConfirm').value;
      if (confirmKey !== key) throw new Error('两次输入的密码不一致');
      data = await api('/api/setup', { method: 'POST', body: { key, confirmKey } });
    } else {
      data = await api('/api/auth/login', { method: 'POST', body: { key } });
    }
    const t = data && data.data && data.data.token;
    if (!t) throw new Error('登录响应缺少 token');
    token = t;
    localStorage.setItem(TOKEN_KEY, t);
    await enterApp();
  } catch (e) {
    msg.textContent = e.message === 'management_key_invalid' ? '密码错误' : e.message;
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
  showLogin();
}

/* ---------- 主界面 ---------- */

async function enterApp() {
  $('loginView').classList.add('hidden');
  $('appView').classList.remove('hidden');
  await Promise.all([loadStatus(), loadProfiles(), loadHttps()]);
}

function switchView(name) {
  ['dashboard', 'profiles', 'https', 'about'].forEach((v) => {
    $('view-' + v).classList.toggle('hidden', v !== name);
  });
  document.querySelectorAll('aside a').forEach((a) => {
    a.classList.toggle('active', a.dataset.view === name);
  });
  document.body.classList.remove('nav-open');
  closeMenus();
  window.scrollTo(0, 0);
  if (name === 'dashboard') loadStatus();
  if (name === 'profiles') loadProfiles();
  if (name === 'https') loadHttps();
  if (name === 'about') loadAbout();
}

function openMenu(panelId) {
  const target = $(panelId);
  const willOpen = !target.classList.contains('open');
  closeMenus();
  if (willOpen) target.classList.add('open');
}

function closeMenus() {
  ['bellPanel', 'userPanel'].forEach((id) => $(id).classList.remove('open'));
}

const STAT_ICONS = {
  core: '<circle cx="12" cy="12" r="3.4"/><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4M5.2 5.2l2.8 2.8M16 16l2.8 2.8M18.8 5.2L16 8M8 16l-2.8 2.8"/>',
  node: '<circle cx="12" cy="12" r="2.8"/><path d="M12 3v6M12 15v6M3 12h6M15 12h6"/>',
  port: '<rect x="3.5" y="8.5" width="17" height="7" rx="2"/><path d="M8 15.5v4M16 15.5v4"/>',
  sub: '<rect x="4" y="4" width="16" height="5" rx="1.5"/><rect x="4" y="13" width="16" height="7" rx="1.5"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  down: '<path d="M12 5v14M6 13l6 6 6-6"/>'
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
  if (s.coreRunning) {
    notices.push({ tone: 'ok', text: '内核运行中' + (s.coreType ? ' · ' + s.coreType : '') });
  } else {
    notices.push({ tone: 'warn', text: '内核已停止，代理服务未生效' });
  }
  if (!s.currentProfileName) {
    notices.push({ tone: 'warn', text: '尚未选择节点配置' });
  }
  listeners.forEach((l) => {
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
    $('statGrid').innerHTML = [
      statCard({ icon: 'core', k: '内核状态', v: running ? '运行中' : '已停止', tone: running ? 'ok' : 'warn', sub: running ? (s.coreType || '') : '点击下方按钮启动' }),
      statCard({ icon: 'node', k: '当前节点', v: s.currentProfileName || '未选择', sub: s.coreType ? '内核 ' + s.coreType : '请选择节点' }),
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
      : '<div class="muted" style="font-size:13px;padding:6px 2px">暂无监听信息</div>';

    $('infoCoreType').textContent = s.coreType || '-';
    $('infoVersion').textContent = s.webVersion || '-';
    $('infoRuntime').textContent = String(s.runtime || '-').split('|')[0].trim();
    $('sideVersion').textContent = s.webVersion || '—';
    $('aboutRuntime').textContent = s.runtime || '-';

    renderNotices(s, listeners);
  } catch (e) {
    if (e.message !== 'unauthorized') toast('状态获取失败：' + e.message);
  }
}

async function loadProfiles() {
  const body = $('profileBody');
  const empty = $('profileEmpty');
  body.innerHTML = '<tr><td colspan="6" class="muted">加载中…</td></tr>';
  try {
    const res = await api('/api/profiles');
    const list = res.data || [];
    empty.classList.toggle('hidden', list.length > 0);
    if (!list.length) {
      body.innerHTML = '';
      return;
    }
    body.innerHTML = list.map((p) =>
      '<tr><td class="name-cell">' + escapeHtml(p.remarks || p.indexId) + '</td>' +
      '<td class="mono">' + escapeHtml(p.protocol || '-') + '</td>' +
      '<td class="mono">' + escapeHtml(p.address || '-') + '</td>' +
      '<td class="mono">' + escapeHtml(p.port || '-') + '</td>' +
      '<td>' + (p.isCurrent ? '<span class="badge ok">当前</span>' : '<span class="muted">-</span>') + '</td>' +
      '<td>' + (p.isCurrent
        ? '<button disabled>使用中</button>'
        : '<button data-select="' + escapeHtml(p.indexId) + '">使用</button>') + '</td></tr>').join('');
  } catch (e) {
    body.innerHTML = '';
    empty.classList.remove('hidden');
    empty.textContent = '加载失败：' + e.message;
  }
}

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
    if (e.message !== 'unauthorized') toast('HTTPS 状态读取失败：' + e.message);
  }
}

async function loadAbout() {
  try {
    const a = await api('/api/about');
    $('aboutSource').textContent = a.sourceVersion || '-';
    $('aboutBuild').textContent = a.buildVersion || '-';
    if (lastStatus) $('aboutRuntime').textContent = lastStatus.runtime || '-';
  } catch (e) {
    /* 非关键 */
  }
}

/* ---------- 事件绑定 ---------- */

document.addEventListener('DOMContentLoaded', () => {
  applyTheme(localStorage.getItem(THEME_KEY) || 'light');
  $('themeBtn').addEventListener('click', toggleTheme);

  if (!isMobile() && localStorage.getItem(NAV_KEY) === '1') {
    document.body.classList.add('nav-collapsed');
  }

  $('loginBtn').addEventListener('click', doLogin);
  $('keyInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });
  $('keyConfirm').addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });

  $('menuBtn').addEventListener('click', () => {
    if (isMobile()) {
      document.body.classList.toggle('nav-open');
    } else {
      const collapsed = document.body.classList.toggle('nav-collapsed');
      localStorage.setItem(NAV_KEY, collapsed ? '1' : '0');
    }
  });
  $('overlay').addEventListener('click', () => document.body.classList.remove('nav-open'));

  $('bellBtn').addEventListener('click', (e) => { e.stopPropagation(); openMenu('bellPanel'); });
  $('avatarBtn').addEventListener('click', (e) => { e.stopPropagation(); openMenu('userPanel'); });
  $('bellPanel').addEventListener('click', (e) => e.stopPropagation());
  $('userPanel').addEventListener('click', (e) => {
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
    }
  });

  document.querySelectorAll('aside a').forEach((a) => {
    a.addEventListener('click', () => switchView(a.dataset.view));
  });

  $('refreshBtn').addEventListener('click', () => { loadStatus(); loadProfiles(); toast('已刷新'); });

  $('startCore').addEventListener('click', async () => {
    try { const r = await api('/api/core/start', { method: 'POST' }); toast(r.messageKey || '已启动'); loadStatus(); }
    catch (e) { toast('启动失败：' + e.message); }
  });
  $('stopCore').addEventListener('click', async () => {
    try { const r = await api('/api/core/stop', { method: 'POST' }); toast(r.messageKey || '已停止'); loadStatus(); }
    catch (e) { toast('停止失败：' + e.message); }
  });
  $('restartCore').addEventListener('click', async () => {
    try { const r = await api('/api/core/restart', { method: 'POST' }); toast(r.messageKey || '已重启'); loadStatus(); }
    catch (e) { toast('重启失败：' + e.message); }
  });

  $('profileBody').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-select]');
    if (!btn) return;
    btn.disabled = true;
    try {
      await api('/api/profiles/' + encodeURIComponent(btn.dataset.select) + '/select', { method: 'POST' });
      toast('已切换配置');
      loadProfiles();
      loadStatus();
    } catch (err) {
      toast('切换失败：' + err.message);
      btn.disabled = false;
    }
  });

  $('httpsEnable').addEventListener('click', async () => {
    const certificatePem = $('certPem').value.trim();
    const privateKeyPem = $('keyPem').value.trim();
    if (!certificatePem || !privateKeyPem) {
      toast('请填写证书与私钥（或先关闭 HTTPS）');
      return;
    }
    if (!confirm('保存后容器会自动重启以生效，确定继续？')) return;
    try {
      await api('/api/https/config', {
        method: 'POST',
        body: { enabled: true, certificatePem, privateKeyPem },
      });
      toast('已保存，容器重启中…', 4000);
    } catch (e) {
      toast('保存失败：' + e.message);
    }
  });
  $('httpsDisable').addEventListener('click', async () => {
    if (!confirm('关闭 HTTPS 并重启容器？')) return;
    try {
      await api('/api/https/config', { method: 'POST', body: { enabled: false } });
      toast('已关闭，容器重启中…', 4000);
    } catch (e) {
      toast('操作失败：' + e.message);
    }
  });

  setInterval(() => {
    if (token && !$('appView').classList.contains('hidden') && !$('view-dashboard').classList.contains('hidden')) {
      loadStatus();
    }
  }, 15000);

  (async () => {
    if (token) {
      try {
        await enterApp();
        return;
      } catch (e) {
        /* fall through to login */
      }
    }
    await detectSetup();
    showLogin();
  })();
});
