'use strict';

const TOKEN_KEY = 'v2nd_token';
let token = localStorage.getItem(TOKEN_KEY) || '';
let setupRequired = false;

const $ = (id) => document.getElementById(id);

function toast(text, ms) {
  const el = $('toast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), ms || 2600);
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
      if (confirmKey !== key) {
        throw new Error('两次输入的密码不一致');
      }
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
  $('sidebar').classList.remove('open');
  if (name === 'dashboard') loadStatus();
  if (name === 'profiles') loadProfiles();
  if (name === 'https') loadHttps();
  if (name === 'about') loadAbout();
}

function stat(k, v) {
  return '<div class="stat"><div class="k">' + k + '</div><div class="v">' + v + '</div></div>';
}

async function loadStatus() {
  try {
    const res = await api('/api/status');
    const s = res.data || {};
    const running = !!s.coreRunning;
    $('coreDot').className = 'dot ' + (running ? 'on' : 'off');
    $('coreText').textContent = running ? ('运行中 · ' + (s.coreType || '')) : '已停止';

    const traffic = s.traffic || {};
    const fmt = (n) => {
      n = Number(n || 0);
      if (n < 1024) return n + ' B';
      if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
      if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
      return (n / 1073741824).toFixed(2) + ' GB';
    };
    $('statGrid').innerHTML = [
      stat('内核状态', running ? '运行中' : '已停止'),
      stat('当前配置', s.currentProfileName || '-'),
      stat('代理端口', s.runningProxyPort || s.configuredProxyPort || '-'),
      stat('订阅 / 配置', (s.subscriptionCount || 0) + ' / ' + (s.profileCount || 0)),
      stat('上传', fmt(traffic.proxyUp)),
      stat('下载', fmt(traffic.proxyDown)),
      stat('运行环境', String(s.runtime || '-').split('|')[0].trim()),
      stat('版本', s.webVersion || '-'),
    ].join('');

    const listeners = s.listeners || [];
    $('listeners').innerHTML = listeners.length
      ? listeners.map((l) =>
          '<div class="item"><div class="main-col"><div class="name">' + (l.name || '') +
          '</div><div class="sub mono">' + (l.listenAddress || '') + ':' + (l.port || '') +
          '</div></div><span class="badge ' + (l.listening ? 'ok' : '') + '">' +
          (l.listening ? '监听中' : '未监听') + '</span></div>').join('')
      : '<div class="sub">暂无监听信息</div>';

    $('aboutRuntime').textContent = s.runtime || '-';
  } catch (e) {
    if (e.message !== 'unauthorized') toast('状态获取失败：' + e.message);
  }
}

async function loadProfiles() {
  const box = $('profileList');
  box.innerHTML = '<div class="sub">加载中…</div>';
  try {
    const res = await api('/api/profiles');
    const list = res.data || [];
    if (!list.length) {
      box.innerHTML = '<div class="sub">还没有配置。可先添加订阅或导入节点。</div>';
      return;
    }
    box.innerHTML = list.map((p) => {
      const sub = (p.protocol || '') + ' · ' + (p.address || '') + ':' + (p.port || '');
      return '<div class="item"><div class="main-col"><div class="name">' + escapeHtml(p.remarks || p.indexId) +
        '</div><div class="sub mono">' + escapeHtml(sub) + '</div></div>' +
        (p.isCurrent ? '<span class="badge ok">当前</span>' : '') +
        '<button data-select="' + escapeHtml(p.indexId) + '">使用</button></div>';
    }).join('');
  } catch (e) {
    box.innerHTML = '<div class="sub">加载失败：' + escapeHtml(e.message) + '</div>';
  }
}

async function loadHttps() {
  try {
    const c = await api('/api/https/config');
    $('httpsState').textContent = c.enabled ? '已启用' : '已关闭';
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
  } catch (e) {
    /* 非关键 */
  }
}

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/* ---------- 事件绑定 ---------- */

document.addEventListener('DOMContentLoaded', () => {
  $('loginBtn').addEventListener('click', doLogin);
  $('keyInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });
  $('keyConfirm').addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });
  $('logoutBtn').addEventListener('click', async () => {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
    token = '';
    localStorage.removeItem(TOKEN_KEY);
    showLogin();
  });
  $('hamburger').addEventListener('click', () => $('sidebar').classList.toggle('open'));
  document.querySelectorAll('aside a').forEach((a) => {
    a.addEventListener('click', () => switchView(a.dataset.view));
  });
  $('refreshBtn').addEventListener('click', () => { loadStatus(); toast('已刷新'); });
  $('startCore').addEventListener('click', async () => {
    try { const r = await api('/api/core/start', { method: 'POST' }); toast(r.messageKey || '已启动'); loadStatus(); }
    catch (e) { toast('启动失败：' + e.message); }
  });
  $('stopCore').addEventListener('click', async () => {
    try { const r = await api('/api/core/stop', { method: 'POST' }); toast(r.messageKey || '已停止'); loadStatus(); }
    catch (e) { toast('停止失败：' + e.message); }
  });
  $('profileList').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-select]');
    if (!btn) return;
    try {
      await api('/api/profiles/' + encodeURIComponent(btn.dataset.select) + '/select', { method: 'POST' });
      toast('已切换配置');
      loadProfiles();
      loadStatus();
    } catch (err) {
      toast('切换失败：' + err.message);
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
