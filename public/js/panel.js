/* 星港中枢 · 前端核心（登录 / 侧栏 / 节点切换 / 命令面板 / 路由 / 弹窗） */
(function () {
  'use strict';

  const BRAND = { name: '星港中枢', en: 'STELLAR PORT', tag: '公测版 1.2.2' };
  const LOGO_SVG = `<svg viewBox="0 0 64 64" fill="none" aria-hidden="true"><path d="M32 4.5 54.5 17.3v29.4L32 59.5 9.5 46.7V17.3Z" stroke="currentColor" stroke-width="2.3" stroke-linejoin="round"/><ellipse cx="32" cy="32" rx="23.5" ry="8.6" transform="rotate(-28 32 32)" stroke="currentColor" stroke-width="1.8" opacity=".8"/><path d="M32 16.5l4.4 11.1L47.5 32l-11.1 4.4L32 47.5l-4.4-11.1L16.5 32l11.1-4.4Z" fill="currentColor"/><circle cx="52" cy="19.5" r="2.7" fill="currentColor"/><circle cx="12.5" cy="43.5" r="2.2" fill="currentColor" opacity=".8"/><circle cx="49" cy="46" r="1.8" fill="currentColor" opacity=".65"/></svg>`;
  const brandMark = () => LOGO_SVG;

  // ---------- 图标（统一线性 SVG） ----------
  const ICONS = {
    home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M9.5 21v-6h5v6"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c2.6 2.6 4 5.7 4 9s-1.4 6.4-4 9c-2.6-2.6-4-5.7-4-9s1.4-6.4 4-9Z"/>',
    db: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v7c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 12v7c0 1.7 3.6 3 8 3s8-1.3 8-3v-7"/>',
    box: '<path d="M21 8 12 3 3 8v8l9 5 9-5V8Z"/><path d="m3 8 9 5 9-5"/><path d="M12 13v8"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/><path d="m3 17.5 9 5 9-5" opacity=".55"/>',
    pulse: '<path d="M3 12h4l2.5-7 4.5 14 2.5-7H21"/>',
    shield: '<path d="M12 3 4 6v6c0 4.6 3.4 7.8 8 9 4.6-1.2 8-4.4 8-9V6l-8-3Z"/><path d="m9 12 2 2 4-4"/>',
    lock: '<rect x="4" y="10" width="16" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/>',
    file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Z"/><path d="M14 3v6h6"/><path d="M8 13h8M8 17h6"/>',
    cert: '<circle cx="12" cy="9" r="5"/><path d="m8.5 13.5-1.5 7 5-3 5 3-1.5-7"/>',
    terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3"/><path d="M12 15h5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.7-4L3 9"/><path d="M3 4v5h5"/><path d="M4 13a8 8 0 0 0 14.7 4L21 15"/><path d="M21 20v-5h-5"/>',
    play: '<path d="M7 5v14l12-7L7 5Z"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
    restart: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
    menu: '<path class="m1" d="M4 7h16"/><path class="m2" d="M4 12h16"/><path class="m3" d="M4 17h16"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 20h16"/>',
    upload: '<path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M4 20h16"/>',
    trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="m6 7 1 13h10l1-13"/><path d="M10 11v6M14 11v6"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5Z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    check: '<path d="m5 12 5 5L20 7"/>',
    alert: '<path d="M12 3 2.5 20h19L12 3Z"/><path d="M12 10v5"/><circle cx="12" cy="17.5" r=".9" fill="currentColor"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><circle cx="12" cy="8" r=".9" fill="currentColor"/>',
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="m3 3 18 18"/><path d="M10.6 5.2A10.7 10.7 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 3.9"/><path d="M6.2 6.3A17 17 0 0 0 2 12s3.6 7 10 7a10 10 0 0 0 4-.8"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
    chevronRight: '<path d="m9 6 6 6-6 6"/>',
    chevronLeft: '<path d="m15 6-6 6 6 6"/>',
    external: '<path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M20 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h5"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 0 1 1-1h10"/>',
    cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/><rect x="10" y="10" width="4" height="4"/>',
    mem: '<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M7 11v2M11 11v2M15 11v2M19 11v2"/>',
    disk: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
    net: '<path d="M8 15V5"/><path d="m4 9 4-4 4 4"/><path d="M16 9v10"/><path d="m12 15 4 4 4-4"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9"/><path d="m17 6 3 3"/><path d="m14 9 2 2"/>',
    server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
    orbit: '<circle cx="12" cy="12" r="2.4"/><ellipse cx="12" cy="12" rx="9.5" ry="4.2" transform="rotate(-28 12 12)"/><circle cx="19.5" cy="6.6" r="1.2" fill="currentColor"/><circle cx="5" cy="17" r="1" fill="currentColor"/>',
    satellite: '<path d="m13 11 4-4"/><rect x="3.5" y="12.5" width="6" height="6" rx="1" transform="rotate(-45 6.5 15.5)"/><path d="M14 3a7 7 0 0 1 7 7"/><path d="M14 7a3 3 0 0 1 3 3"/><circle cx="10" cy="15" r="1" fill="currentColor"/>',
    nodes: '<circle cx="12" cy="5" r="2.3"/><circle cx="5" cy="18" r="2.3"/><circle cx="19" cy="18" r="2.3"/><path d="M12 7.5v4.2M10.2 12.2 6.4 16M13.8 12.2l3.8 3.8"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/>',
    command: '<path d="M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6Z"/>',
    wifi: '<path d="M2.5 8.5a15 15 0 0 1 19 0"/><path d="M5.5 12a10.5 10.5 0 0 1 13 0"/><path d="M8.5 15.5a6 6 0 0 1 7 0"/><circle cx="12" cy="19" r="1.2" fill="currentColor"/>',
    phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.4"/><path d="M10 18.5h4"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1.1 1.1"/><path d="M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1.1-1.1"/>',
    share: '<circle cx="6" cy="12" r="2.2"/><circle cx="17.5" cy="6" r="2.2"/><circle cx="17.5" cy="18" r="2.2"/><path d="m8 11 7.5-4M8 13l7.5 4"/>',
  };

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const svg = (name, cls) => `<svg class="${cls || ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.info}</svg>`;
  const ic = (name, cls) => `<span class="ic ${cls || ''}">${svg(name)}</span>`;

  // ---------- 格式化 ----------
  function fmtBytes(n) {
    n = Number(n) || 0;
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return (i === 0 ? n : n.toFixed(n >= 100 ? 0 : 1)) + ' ' + u[i];
  }
  const fmtRate = (n) => fmtBytes(n) + '/s';
  function fmtUptime(sec) {
    sec = Math.max(0, Math.floor(Number(sec) || 0));
    const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
    if (d > 0) return `${d}天 ${h}小时`;
    if (h > 0) return `${h}小时 ${m}分`;
    return `${m}分 ${sec % 60}秒`;
  }
  const pad2 = (n) => String(n).padStart(2, '0');
  function fmtTime(iso) {
    const d = iso ? new Date(iso) : new Date();
    if (isNaN(d.getTime())) return String(iso || '');
    return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }
  function fmtDate(iso) {
    const d = iso ? new Date(iso) : new Date();
    if (isNaN(d.getTime())) return String(iso || '');
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }
  function pctClass(p) { p = Number(p) || 0; return p >= 90 ? 'danger' : p >= 75 ? 'warn' : ''; }
  function badge(text, cls) { return `<span class="badge ${cls || 'muted'}">${esc(text)}</span>`; }
  const stateBadge = (active) => active ? '<span class="badge ok"><span class="dot ok"></span>运行中</span>' : '<span class="badge muted"><span class="dot"></span>未运行</span>';

  // ---------- API（v4.3.0：按当前节点自动走本机或节点代理） ----------
  // 星港矩阵/后台总控/数据互通是「跨节点总控页」，始终请求主面板；
  // 其余页面（本地总览、监控、网站、数据库、服务、安全、文件…）请求当前所选节点的真实数据。
  const LOCAL_ONLY_API = /^\/(fleet|access|auth|transfer|node-proxy|settings|sitemigrate|mobile)(\/|$)/;
  function apiUrl(path) {
    const nodeId = A.nodeId;
    const localOnly = LOCAL_ONLY_API.test(path || '');
    if (!nodeId || nodeId === 'local' || nodeId === 'all' || localOnly) return '/api' + path;
    return '/api/node-proxy/' + encodeURIComponent(nodeId) + path;
  }
  async function api(path, opts) {
    opts = opts || {};
    const method = opts.method || 'GET';
    const headers = Object.assign({}, opts.headers || {});
    const init = { method, credentials: 'same-origin', headers };
    if (method !== 'GET') headers['X-XY'] = '1';
    if (opts.body !== undefined) {
      if (opts.raw) init.body = opts.body;
      else { headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
    }
    let res;
    try { res = await fetch(apiUrl(path), init); }
    catch (e) { throw new Error('无法连接面板服务（网络错误）'); }
    let j = null;
    try { j = await res.json(); } catch (_) {}
    if (res.status === 401 && !opts.allow401 && path !== '/auth/login' && !/^\/node-proxy\//.test(apiUrl(path))) {
      A.user = null;
      clearTimers();
      renderLogin('登录已过期，请重新登录');
      throw new Error((j && j.error) || '请先登录');
    }
    if (!res.ok || (j && j.ok === false)) {
      const msg = (j && (j.error || j.message)) || ('请求失败（HTTP ' + res.status + '）');
      const err = new Error(msg);
      err.data = j; err.status = res.status;
      throw err;
    }
    return j;
  }

  // ---------- 提示 / 弹窗 ----------
  // toast(msg, type, ms, { label, onClick }) — 支持「撤销」操作条（视频 7：轻提示 + 撤回）
  function toast(msg, type, ms, opts) {
    const root = $('#toast-root');
    if (!root) return null;
    const t = document.createElement('div');
    t.className = 'toast ' + (type === 'err' ? 'err' : 'ok');
    const span = document.createElement('span');
    span.textContent = msg;
    t.appendChild(span);
    let closed = false;
    const dismiss = () => { if (closed) return; closed = true; t.classList.add('out'); setTimeout(() => t.remove(), 260); };
    if (opts && opts.label && typeof opts.onClick === 'function') {
      const act = document.createElement('button');
      act.type = 'button'; act.className = 'toast-act'; act.textContent = opts.label;
      act.addEventListener('click', async () => {
        act.disabled = true; dismiss();
        try { await opts.onClick(); } catch (e) { toast(e.message || '操作失败', 'err'); }
      });
      t.appendChild(act);
    }
    root.appendChild(t);
    setTimeout(dismiss, ms || (opts && opts.label ? 6500 : 3400));
    return t;
  }

  function openModal(opts) {
    const root = $('#modal-root');
    const mask = document.createElement('div');
    mask.className = 'modal-mask';
    const locked = !!opts.lock;
    mask.innerHTML = `<div class="modal ${opts.wide ? 'wide' : ''}" role="dialog" aria-modal="true">
      <div class="modal-h"><h3>${esc(opts.title || '')}</h3>${locked ? '' : `<button class="modal-x" data-close aria-label="关闭">${svg('x')}</button>`}</div>
      <div class="modal-b">${opts.html || ''}</div>
      ${opts.footer ? `<div class="modal-f">${opts.footer.map((b, i) => `<button class="btn ${b.cls || ''}" data-fbtn="${i}">${esc(b.label)}</button>`).join('')}</div>` : ''}
    </div>`;
    const onKey = (e) => { if (e.key === 'Escape' && !locked) close(); };
    let closed = false;
    function close(force) {
      if (closed) return;
      if (locked && force !== true) return;
      closed = true;
      mask.remove();
      document.removeEventListener('keydown', onKey);
      if (opts.onClose) opts.onClose();
    }
    mask.addEventListener('click', e => { if (e.target === mask && !locked) close(); });
    const xBtn = mask.querySelector('[data-close]');
    if (xBtn) xBtn.addEventListener('click', () => close());
    if (opts.footer) opts.footer.forEach((b, i) => {
      const btn = mask.querySelector(`[data-fbtn="${i}"]`);
      btn.addEventListener('click', async () => {
        if (!b.onClick) { close(true); return; }
        try {
          const r = await b.onClick(btn, close);
          if (b.closeAfter !== false && r !== false) close(true);
        } catch (e) { /* 由 onClick 自己 toast */ }
      });
    });
    root.appendChild(mask);
    const bodyEl = mask.querySelector('.modal-b');
    if (opts.onMount) opts.onMount(bodyEl, close, mask);
    document.addEventListener('keydown', onKey);
    return { mask, close, bodyEl };
  }

  function confirmBox(title, html, opts) {
    opts = opts || {};
    return new Promise(resolve => {
      let done = false;
      openModal({
        title,
        lock: true, // 不可逆操作：遮罩与 ESC 不生效，必须明确点「取消 / 确定」（视频 7）
        html: `<div class="note ${opts.danger ? 'danger' : ''}">${ic(opts.danger ? 'alert' : 'info')}<div>${html}</div></div>`,
        footer: [
          { label: '取消', cls: 'btn-ghost', onClick: () => { done = true; resolve(false); } },
          { label: opts.okText || '确定', cls: opts.danger ? 'btn-danger' : 'btn-primary', onClick: () => { done = true; resolve(true); } },
        ],
        onClose: () => { if (!done) resolve(false); },
      });
    });
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text);
      else {
        const ta = document.createElement('textarea');
        ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-999px';
        document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
      }
      toast('已复制到剪贴板', 'ok');
      return true;
    } catch (_) { toast('复制失败，请手动选中复制', 'err'); return false; }
  }

  // ---------- 状态 / 菜单 ----------
  const MENU = [
    { grp: '星港', items: [
      { key: 'matrix', label: '星港矩阵', icon: 'orbit', sub: '切换服务器节点，管理所有网站与应用' },
      { key: 'connect', label: '连接管理', icon: 'phone', sub: '手机怎么连这台主机：地址、步骤、复制连接指引，手机端登录后自动登记到「已接入的手机」' },
      { key: 'onboard', label: '新服务器 · 一键部署', icon: 'layers', sub: '未部署的新机器接入 · cpolar / Cloudflare / Tailscale / 已有个人域名 一键部署' },
      { key: 'pkgdeploy', label: 'ZIP 包 · 一键部署', icon: 'box', sub: '上传 GitHub 等 ZIP 包，自动识别并一键部署到主机 / 虚拟机' },
      { key: 'access', label: '访问与部署', icon: 'globe', sub: '一键部署扫描到的应用 · 本地 / 公网两种访问方式' },
      { key: 'adminhub', label: '后台总控', icon: 'key', sub: '所有应用的后台管理入口，一键来回切换' },
      { key: 'transfer', label: '数据互通', icon: 'net', sub: 'Windows 与主机 / 虚拟机之间上传下载，SHA-256 校验' },
      { key: 'remote', label: '外网通道', icon: 'satellite', sub: 'Tailscale / cpolar / Cloudflare：从外面连回家里的服务器' },
    ] },
    { grp: '总览', items: [
      { key: 'ubuntu', label: 'Ubuntu 管家', icon: 'cpu', sub: '可视化 Ubuntu：磁盘 / 网站 / 应用 / 全盘文件 / 终端 / 文件摆渡' },
      { key: 'overview', label: '本地总览', icon: 'home', sub: '当前所选服务器的真实状态、应用、端口与网卡' },
      { key: 'lan', label: '局域网扫描', icon: 'wifi', sub: '扫描同一 Wi-Fi / 局域网内在线设备，直接显示 IP；设备名扫不到不影响识别' },
    ] },
    { grp: '运维', items: [
      { key: 'sites', label: '网站全盘识别', icon: 'globe', sub: '自动识别所有网站、Web 服务器、非网站应用与未接入目录' },
      { key: 'db', label: '数据库', icon: 'db', sub: '小缘总管 SQLite 数据文件、表与备份' },
      { key: 'docker', label: 'Docker', icon: 'box', sub: '安装 Docker · 导入镜像 tar · 创建与启停容器' },
      { key: 'services', label: '服务', icon: 'layers', sub: 'systemd 服务状态与启动 / 停止 / 重启' },
      { key: 'monitor', label: '监控', icon: 'pulse', sub: 'CPU / 内存 / 网络 / 负载实时曲线' },
    ] },
    { grp: '安全', items: [
      { key: 'security', label: '安全中心', icon: 'shield', sub: '安全研判、抗攻击加固、SSH、防火墙、封禁 IP' },
      { key: 'waf', label: 'WAF 防护', icon: 'lock', sub: 'Nginx 访问日志分析，一键封禁可疑 IP' },
    ] },
    { grp: '资源', items: [
      { key: 'files', label: '全盘文件', icon: 'folder', sub: 'Ubuntu 全盘浏览 / 修改 / 重命名 / 移动 / 复制 / 强删除保护' },
      { key: 'logs', label: '日志', icon: 'file', sub: '网站运行日志与 Nginx 日志' },
      { key: 'ssl', label: 'SSL', icon: 'cert', sub: 'HTTPS 证书状态与到期提醒' },
      { key: 'terminal', label: '终端', icon: 'terminal', sub: '可切换主机 / 虚拟机的网页终端，cd 目录持久保存' },
    ] },
    { grp: '系统', items: [
      { key: 'cron', label: '任务计划', icon: 'clock', sub: '定时任务：每日备份等' },
      { key: 'settings', label: '设置', icon: 'gear', sub: '账号密码、面板信息与登录记录' },
    ] },
  ];

  // 每个页面的“本页说明”（大白话，显示在页面顶部，可展开操作提示）
  const PAGE_HELP = {
    matrix: { short: '星港矩阵 = 所有服务器和应用的统一入口；在这里切换服务器、看节点 IP、进入应用前台或后台。',
      tips: ['「主控服务器」指运行这块面板的 Ubuntu 服务器（例如 192.168.1.50），不是你手上的 Windows 电脑；节点卡上的小字是主机名和 IP。',
        '点「一键连接新设备」：目标 IP 可以留空，让新机器安装后自动上报主机名和 IP；也可以手动填 Tailscale 100.x 或局域网 IP。',
        '删除节点：点节点卡右下角红色垃圾桶图标（只从矩阵移除记录，不卸载软件）；删除应用：手动应用点「删除」，自动发现应用点「隐藏」可恢复。页面最底部有彻底卸载的一键命令。',
        '选任意节点卡会直接进入这台机器的「本地总览」；应用卡有「进入前台」和「后台管理」两个入口；后台地址没识别出来时，点「配置后台」填写，例如 https://你的域名/admin。',
        '从外网访问时如果按钮仍指向 192.168.x.x，请点应用卡「定制」把前台/后台地址改成公网域名；自动发现的小缘总管会优先使用 Nginx 里绑定的域名。'] },
    connect: { short: '连接管理 = 把「手机怎么连到这台主机」讲明白：主机有哪些连接地址、手机端每一步点哪里，一键复制连接指引；手机端装公测版 1.2.2 并登录后，会自动登记到主主机「已接入的手机」。',
      tips: ['手机和主机在同一个 Wi-Fi / 路由器下：优先用「同一个 Wi-Fi」里的局域网地址（形如 http://192.168.x.x:8787）。',
        '不在同一个 Wi-Fi（在外面用流量）：手机和主机都登录同一个 Tailscale 账号，再用 Tailscale 地址；或者使用页面里列出的公网域名 / 隧道地址。',
        '手机端操作：打开星港中枢 → 底部「设备」→ 点「添加新设备」→ 粘贴或手填面板地址 → 点「测试连接」→ 成功后「保存设备」→ 回首页点「进入主控」，再用主机面板账号密码登录。',
        '手机接入主主机（公测版 1.2.2）：手机装新版 APK 并登录进入主控后，APP 自动把手机型号、Android 版本、局域网 IP、电量、APP 版本上报给这台主机，首页「我的设备」下面的「已接入的手机」会出现它；手机上线时电脑端立刻弹出「手机已上线」提醒并刷新卡片，关闭约 30 秒后显示离线。不需要 root，也不用额外给手机安装服务器。',
        '手机连不上时按顺序查：手机是否连同一个 Wi-Fi、主机是否开机且面板在线、地址里的端口是否和主机一致、主机防火墙是否放行面板端口。',
        '地址、IP、端口在连接管理页仍按小眼睛规则显示：点单行小眼睛或卡片右上角大眼睛查看；点复制按钮会直接复制原始地址，不会把明文展开。'] },
    lan: { short: '局域网扫描 = 扫描这台主机所在的 Wi-Fi / 局域网，直接列出在线设备的 IP、能扫到的设备名、MAC 和类型（本机 / 路由器 / 手机 / 电脑）。',
      tips: ['前提：手机或电脑和这台主机连的是同一个路由器 / 同一个 Wi-Fi；星港中枢只能扫描主机自己所在的那个网段，扫不到别的网络。',
        '点「重新扫描」会主动 ping 当前网段（常见是 192.168.1.x，最多 254 台），再读 ARP 邻居表和 DHCP 租约；一次大约几秒，不需要登录路由器。',
        '设备名字扫不到就算了：列表第一列固定显示 IP，名称列写「未获取名称」不影响使用；拿 IP 对照手机「设置 → WLAN → 当前网络」里的 IP 就能认出是哪台手机。',
        '手机装了星港中枢手机端（公测版 1.2.2）并登录过这台主机后，会自动上报型号和 IP：局域网扫描能直接把 IP 识别成手机型号，首页「我的设备」下面也会显示「已接入的手机」。',
        '本页不启用小眼睛数字遮罩，IP、MAC 和数量直接显示，方便对照手机；其他页面仍按各自规则遮罩。'] },
    onboard: { short: '新服务器 · 一键部署 = 已部署的继续用矩阵总控；还没部署的服务器，这里先教你步骤，再一键装星港中枢 / cpolar / Cloudflare Tunnel / Tailscale；也可以把 GitHub 下载的 ZIP 包丢进来一键部署。',
      tips: ['上方两张分区：左边「已有服务器 · 总控」进入星港矩阵；右边「未部署服务器 · 一键部署」就是本页。',
        '新机器接入：在本页填个节点名称 → 生成一次性安装命令 → 到新 Ubuntu 机器上粘贴执行，安装完会自动出现在矩阵里。',
        '隧道一键部署：先选目标节点（主机或虚拟机），再填 Token（cpolar authtoken 或 Cloudflare Tunnel token）。没填 Token 或格式不对时会逐步报错并告诉你怎样修正；Cloudflare 没有域名可勾选临时试用隧道。',
        '所有步骤都会显示成功或失败原因，失败时把日志尾部一起列出来；主机 cpolar 正在使用时不要重复点部署，避免短暂断线。',
        '想部署自己下载的网站或应用：点顶部「ZIP 包 · 一键部署」，或在页面里的「上传 ZIP 包」入口进入，选主机还是虚拟机后上传 .zip 包，先识别再一键部署。'] },
    pkgdeploy: { short: 'ZIP 包 · 一键部署 = 把从 GitHub 等下载的 ZIP 包上传进来，先识别项目类型、生成报告和注意事项，确认后一键部署到主机或虚拟机并得到可打开网址。',
      tips: ['先在顶部下拉框选目标机器（主机或虚拟机），再拖入或选择 .zip 压缩包；上传后只做安全解压和识别，不会自动安装或启动。',
        '支持自动部署：静态 HTML / 已构建的 dist、build / Vite·React·Vue 前端源码构建 / Node.js 后端 / Flask·FastAPI / PHP 单入口（服务器需装 php-cli）。Docker Compose、Next.js、Nuxt、Django、NestJS 等只识别并说明原因。',
        '看清楚识别报告里的类型、步骤和注意事项，可以改应用名称；点「一键部署」后会自动安装依赖、创建 systemd 服务、启动并接入访问网关，得到形如 http://你的服务器IP:40001 的网址。',
        '删除部署必须先输入「删除」两个字，一旦删除无法恢复：会停掉并删除 systemd 服务、应用目录和网关入口。上传上限 120MB，解压上限 500MB，拒绝路径穿越和符号链接。',
        '应用只监听 127.0.0.1 的内部端口（17000–17999），外部通过星港中枢网关访问；部署前请只选你信任的 ZIP 包，因为应用代码会以服务器权限运行。'] },
    ubuntu: { short: 'Ubuntu 管家 = 把当前所选 Ubuntu（主机或虚拟机）的磁盘、网站、应用、全盘文件、终端、文件摆渡集中到一页，像管理助手一样一眼看清。',
      tips: ['在左侧「当前节点」点主机或虚拟机，本页所有数据都会跟着切换成那台机器的真实内容；不管哪台 Ubuntu 都能自动识别，属于星港中枢自有代码。',
        '「网站」区自动区分真正的网站、Web 服务器、非网站应用（数据库、模型服务、隧道等）和未接入的站点目录；「应用清单」支持启动 / 停止 / 重启识别到的应用服务。',
        '「全盘文件」可进入 /（Ubuntu 根目录），支持修改、重命名、移动、复制与上传；删除必须手动输入「删除」两字，一旦删除不可恢复；系统关键目录和 /proc 等只读区受保护。',
        '「终端」同样跟随节点切换，输入 cd /var/www 后下次命令就在那个目录执行；「文件摆渡」把 Windows 文件传到主机或虚拟机，SHA-256 校验一致才算无损。'] },
    access: { short: '访问与部署 = 把扫描到的应用一键接入矩阵，并给每个应用配一个 Windows 本机浏览器直接能打开的入口。',
      tips: ['先选节点（主机或虚拟机），点「一键部署」：主机会自动分配本机网关端口（40000–44999 段），虚拟机自动分配 45000 起的高位端口并更新 SSH 反向隧道，同一台机器的多个端口不会冲突，也不用改应用本身。',
        '访问方式分「本地」和「公网」：本地适合在同一个 Wi-Fi / Tailscale 下直接打开；公网默认关闭，开启后优先使用 cpolar 已映射的域名，也可以在下方填写自己的公网域名。',
        '部署后回到「星港矩阵」或「本地总览」，应用卡片的「打开」按钮会直接指向可访问的网关地址；单条部署可以点「移除部署」，全部清空点「清空全部配置」。',
        '彻底卸载星港中枢（含网关、隧道、数据）的命令在本页底部，同时覆盖 Ubuntu 主机 / 虚拟机和 Windows 桌面端。'] },
    adminhub: { short: '后台总控 = 把每个网站/应用的后台管理页面集中到一页，点一下就打开，浏览器多标签来回切换。',
      tips: ['小缘总管默认后台是「前台地址 + /admin」；其它应用可以在应用卡的「配置后台」里填后台地址。', '这里只是统一入口，不代理、不保存其它后台的账号密码；每个后台仍按它自己的登录方式登录。', '顶部的下拉框选择任意一个后台即可直接打开，适合同时管理多个网站。'] },
    transfer: { short: '数据互通（星桥摆渡）= 以星港中枢为中转，在「你的电脑 ↔ 服务器」和「服务器 A ↔ 服务器 B」之间双向传文件。',
      tips: ['每个节点收到的文件都保存在 /opt/xy-panel/data/transfer/inbox（本机是面板数据目录下的 transfer/inbox），不会覆盖系统文件。',
        '远程节点必须已接入、在线，且双方网络互通（局域网或 Tailscale）；单文件上限见页面顶部。',
        '想同步小缘总管：先在源服务器做完整备份，把备份压缩包传到目标节点收件箱，再到目标服务器解压恢复。'] },
    remote: { short: '外网通道 = 让你在外面也能连回家里的服务器，包含 Tailscale 组网和 cpolar 隧道。',
      tips: ['Tailscale 负责“组网”：在手机/电脑登录同一个 Tailscale 账号后，用 100.x 地址访问；Machines 只是设备列表，不是星港节点。',
        '子网路由 192.168.1.0/24 要在 Tailscale 后台 Machines → 对应设备 → Edit route settings 里批准后才生效。',
        'cpolar 负责“把面板/网站直接映射到公网域名”；隧道挂了先看这里的日志，authtoken 失效可在本页更新。'] },
    overview: { short: '本地总览 = 当前所选服务器（主控主机或虚拟机）的真实状态、应用、端口对应网址和网卡 IP。',
      tips: ['在左侧「当前节点」选中哪台机器，本页就读取哪台机器的真实数据；页面顶部会显示「正在查看远程节点 / 主控节点」和这台机器的 IP。',
        '「这台机器在运行哪些应用」按进程、systemd 服务、Nginx 站点和 Docker 容器自动识别；「打开」直接进入对应网址，数据库 / 缓存这类只在本机内部用的服务不会伪造外部网址。',
        '「端口 → 应用 → 网址 对照表」列出每个监听端口属于哪个应用、监听地址和访问方式；标「仅本机」的端口只能本机访问，外部请走 Nginx 域名。',
        '切换节点后，监控、网站、数据库、服务、安全、文件等其他页面也会跟着读取所选节点的数据。'] },
    sites: { short: '网站全盘识别 = 自动识别当前节点上安装的所有网站、Web 服务器、非网站应用与未接入的网站目录。',
      tips: ['「网站」列表 = Nginx 中配置的站点 + 识别为网站类的独立应用，可直接访问、看配置文件或进入后台。', '「其他应用」= 数据库、缓存、模型服务、隧道、面板、后台服务——它们不是网站页面，但会单独列出来避免混淆。', '改 Nginx 配置前先在页面里点「测试」，通过后再「重载」；配置有错时不要强行重载。'] },
    db: { short: '数据库 = 查看小缘总管 SQLite 数据和备份，支持单库备份与完整备份。',
      tips: ['备份文件保存在 /var/backups/cloudnest；下载可在「文件 → 备份目录」里操作。', '恢复数据库前先停 cloudnest 服务，并保留一份当前备份以防出错。'] },
    docker: { short: 'Docker = 容器管理页：一键安装、上传镜像 tar 包导入，填端口/目录后创建并启动容器。',
      tips: ['小缘总管本身是零依赖 Node 项目，不需要 Docker；只有你明确要跑其它容器时才用。',
        '镜像 tar 包可以先用 docker save -o 镜像.tar 镜像名 导出，再在这里上传导入。',
        '端口映射写 宿主机端口:容器端口（如 8080:80）；数据卷写 /服务器目录:/容器目录（如 /srv/nginx/html:/usr/share/nginx/html）。'] },
    services: { short: '服务 = 管理系统服务（systemd）的启动、停止、重启和日志。',
      tips: ['停止 nginx 会让网站打不开；xy-panel 是面板自己，不在这里停。', '重启小缘总管前确认没有正在写入的重要数据；重启只影响 cloudnest。'] },
    monitor: { short: '监控 = 查看 CPU、内存、网络和负载的实时变化。', tips: ['负载持续高于 CPU 核数说明机器偏忙；内存接近红色要看是哪个进程占用。'] },
    security: { short: '安全中心 = 安全体检、抗攻击加固、监听端口、SSH 登录、封禁 IP 和防火墙状态。',
      tips: ['安全研判只提供参考建议，不会自动改防火墙或擅自封禁；封禁仍需你点击确认。',
        '「一键抗攻击加固」写入内核参数缓解 SYN Flood/连接耗尽；大流量 DDoS 仍需云厂商清洗或关源站，面板无法单靠软件硬抗。',
        '「安装并启用 fail2ban」会自动封禁频繁试 SSH 密码的 IP；改防火墙规则请到终端操作。'] },
    waf: { short: 'WAF 防护 = 分析 Nginx 访问日志，找出请求最多的 IP 和报错最多的路径，一键封禁/解封。',
      tips: ['封禁是写入 Nginx deny 名单并重载，不会改其它 Nginx 配置；解封在同一页。', '需要安全体检时去「安全中心」点「开始安全体检」。'] },
    files: { short: '全盘文件 = 浏览和管理当前节点 Ubuntu 的全盘目录（/、/opt、/var/www、/etc、/home 等），支持编辑、重命名、移动、复制、上传、下载。', tips: ['删除必须手动输入「删除」两个字，一旦删除无法恢复；/proc /sys /dev /run 只读，系统关键顶层目录和面板自身目录受保护。', '移动 / 重命名 / 复制都在「相同根」内进行；跨分区移动会自动复制后删除源文件。修改 /etc 下的配置前建议先复制一份备份。', '单文件编辑上限 1MB，上传上限 100MB；更大的文件请走「数据互通」或终端。'] },
    logs: { short: '日志 = 查看小缘总管、Nginx 等服务的最近日志，排查网站报错。', tips: ['先看最后 100 行；报错时间点附近的记录最有价值。'] },
    ssl: { short: 'SSL = 查看 HTTPS 证书到期时间和 certbot 证书列表。', tips: ['证书快到期时在终端运行 certbot renew --dry-run 检查自动续期。'] },
    terminal: { short: '终端 = 在浏览器里执行当前所选节点（主机或虚拟机）的 Ubuntu 命令；顶部可切换目标节点，cd 切换目录会持久保存。', tips: ['顶部下拉框选主机或虚拟机，再输入命令，选哪台就在哪台上执行；提示符会显示真实当前目录。', '输入 cd /var/www 或 cd /opt && ls 会在新目录执行并记住位置；支持 cd ~、cd ..、cd -。', '删除文件、改配置、装软件前先确认命令；不确定的命令不要直接回车。'] },
    cron: { short: '任务计划 = 管理服务器上的定时任务（例如每天自动备份）。', tips: ['改完定时任务后留意下次执行时间；日志和备份位置要确认有写入权限。'] },
    settings: { short: '设置 = 统一管理主机与虚拟机的面板登录密码，查看面板地址、互联密钥、初始密码文件状态与登录审计。', tips: ['主机和虚拟机是两套独立账号，改一边不会自动改另一边；在主机密码表单里勾选「同时修改虚拟机」，就能一次把两边设成同一个新密码。', '在主机设置里可以直接重置虚拟机/远程节点的面板密码，不需要知道它的旧密码；改完后该节点其他已登录设备会自动退出。', '互联密钥相当于节点之间的通行证，不要发给不可信的人。'] },
    _default: { short: '按页面上的按钮操作即可；不确定时先看页面顶部提示或右上角「说明」。', tips: [] },
  };
  function guideHtml(key) {
    const g = PAGE_HELP[key] || PAGE_HELP._default;
    return `<details class="page-guide"><summary><span class="pg-ic">${svg('info')}</span><b>本页说明</b><span class="pg-lead">${esc(g.short)}</span><span class="pg-toggle">展开提示</span></summary>${g.tips && g.tips.length ? `<div class="pg-body"><ul>${g.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}</details>`;
  }
  const flatMenu = () => MENU.flatMap(g => g.items);

  const A = { user: null, version: '', page: '', timer: null, clockTimer: null, timers: [], pageToken: 0, nodeId: 'local', fleet: null };
  const NAV = { stack: [], lastHash: '', booted: false };
  function loadNavStack() {
    try {
      const arr = JSON.parse(sessionStorage.getItem('xy_nav_stack') || '[]');
      NAV.stack = Array.isArray(arr) ? arr.filter(x => x && typeof x.hash === 'string').slice(-30) : [];
    } catch (_) { NAV.stack = []; }
  }
  function saveNavStack() {
    try { sessionStorage.setItem('xy_nav_stack', JSON.stringify(NAV.stack.slice(-30))); } catch (_) {}
  }
  function clearNavStack() {
    NAV.stack = []; saveNavStack(); updateBackUI();
  }
  function updateBackUI() {
    const btn = $('#btn-back'); if (!btn) return;
    const prev = NAV.stack[NAV.stack.length - 1];
    btn.hidden = !prev;
    if (prev) {
      const it = flatMenu().find(i => i.key === prev.key);
      btn.title = '返回上一步' + (it ? '：' + it.label : '') + '（Alt + ←）';
    }
  }
  function pushNavSnapshot(snap) {
    if (!snap || !snap.hash) return;
    const last = NAV.stack[NAV.stack.length - 1];
    if (last && last.hash === snap.hash && last.nodeId === snap.nodeId) {
      last.scroll = snap.scroll; last.key = snap.key;
    } else {
      NAV.stack.push(snap);
    }
    if (NAV.stack.length > 30) NAV.stack.shift();
    saveNavStack(); updateBackUI();
  }
  function restoreScroll(y) {
    const top = Math.max(0, Number(y) || 0);
    const go = () => { try { window.scrollTo(0, top); } catch (_) {} };
    requestAnimationFrame(() => { go(); requestAnimationFrame(go); });
    setTimeout(go, 80); setTimeout(go, 240);
  }
  async function goBack() {
    if (!A.user || !NAV.stack.length) return;
    const t = NAV.stack.pop(); saveNavStack(); updateBackUI();
    if (t.nodeId && t.nodeId !== A.nodeId) {
      A.nodeId = t.nodeId;
      try { localStorage.setItem('xy_node', t.nodeId); } catch (_) {}
      updateNodeUI();
      window.dispatchEvent(new CustomEvent('xy-node-changed', { detail: { id: t.nodeId } }));
    }
    const curHash = location.hash || '#/matrix';
    if (t.hash !== curHash) {
      try { history.replaceState(null, '', t.hash); } catch (_) { location.hash = t.hash; }
    }
    await route(true, { backTarget: t });
  }
  // v4.4.0：一键回首页（星港矩阵），不用一层层点返回
  function goHome() {
    if (!A.user) return;
    NAV.stack = []; saveNavStack(); updateBackUI();
    if ((location.hash || '#/matrix') === '#/matrix') { route(true); try { window.scrollTo(0, 0); } catch (_) {} }
    else { location.hash = '#/matrix'; }
  }

  // ---------- v4.4.0 访问网关缓存（供矩阵、总览、后台总控统一解析本地/公网入口） ----------
  const ACCESS_CACHE = { at: 0, data: null };
  async function refreshAccess(force) {
    if (!A.user) return null;
    if (!force && ACCESS_CACHE.data && Date.now() - ACCESS_CACHE.at < 4000) return ACCESS_CACHE.data;
    try {
      const j = await api('/access');
      if (j && j.ok) { ACCESS_CACHE.data = j; ACCESS_CACHE.at = Date.now(); }
    } catch (_) {}
    return ACCESS_CACHE.data;
  }
  function invalidateAccess() { ACCESS_CACHE.data = null; ACCESS_CACHE.at = 0; }
  function gatewayHostFix(u) {
    try {
      const x = new URL(u);
      const p = Number(x.port || 0);
      if (p >= 40000 && p < 60000) {
        const h = location.hostname || '';
        if (h && !/^(localhost|127\.)/i.test(h)) x.hostname = h;
      }
      return x.toString().replace(/\/$/, '');
    } catch (_) { return u || ''; }
  }
  function accessHitFor(app) {
    if (!app || !ACCESS_CACHE.data) return null;
    const key = (app.nodeId || 'local') + ':' + Number(app.port || app.localPort || 0);
    return (ACCESS_CACHE.data.byNodePort || {})[key] || null;
  }
  function accessUrlFor(app) {
    const hit = accessHitFor(app);
    if (!hit) return '';
    return gatewayHostFix(hit.url || hit.localUrl || '');
  }
  function accessLocalUrlFor(app) {
    const hit = accessHitFor(app);
    return hit ? gatewayHostFix(hit.localUrl || '') : '';
  }
  function accessPublicUrlFor(app) {
    const hit = accessHitFor(app);
    return hit && hit.publicUrl ? hit.publicUrl : '';
  }
  function clearTimers() {
    if (A.timer) { clearInterval(A.timer); A.timer = null; }
    A.timers.forEach(t => clearInterval(t));
    A.timers = [];
  }
  function every(fn, ms) { const t = setInterval(fn, ms); A.timers.push(t); return t; }

  // ---------- 登录页 ----------
  function renderLogin(notice) {
    document.title = '登录 · ' + BRAND.name;
    const app = $('#app');
    app.className = '';
    app.innerHTML = `<div class="login-wrap">
      <canvas id="lg-stars" class="lg-stars" aria-hidden="true"></canvas>
      <div class="lg-orbit" aria-hidden="true"><i></i><i></i><i></i></div>
      <div class="login-card" data-tilt>
        <div class="login-holo" aria-hidden="true"></div>
        <div class="login-topline"><span class="live-dot"></span><span>STELLAR PORT · 公测版 1.2.2</span><span class="login-code">小缘专属</span></div>
        <div class="login-logo"><span class="mk">${brandMark()}</span><div><b>${BRAND.name}</b><small>${BRAND.en} · ${BRAND.tag}</small></div></div>
        <h1 class="login-title">登录星港中枢</h1>
        <div class="login-desc">登录后即可管理你的服务器、网站和应用。</div>
        <form id="lg-form" autocomplete="off">
          <div class="field"><label for="lg-user">账号</label><input class="input" id="lg-user" name="user" placeholder="admin" autocomplete="username" required></div>
          <div class="field"><label for="lg-pass">登录密码</label><div class="pw-wrap"><input class="input" id="lg-pass" name="password" type="password" placeholder="输入登录密码" autocomplete="current-password" required><button type="button" class="pw-eye" id="lg-eye" aria-label="显示密码">${svg('eye')}</button></div></div>
          <div class="login-err" id="lg-err">${notice ? esc(notice) : ''}</div>
          <button class="btn btn-primary login-btn" id="lg-btn" type="submit" data-magnetic><span>登录</span><span class="btn-arrow">→</span></button>
        </form>
        <div class="login-foot"><span>${esc(BRAND.name + ' · ' + (A.version || '公测版 1.2.2'))}</span><span>© 小缘专属</span></div>
      </div>
    </div>`;
    const form = $('#lg-form'), err = $('#lg-err'), btn = $('#lg-btn'), pass = $('#lg-pass');
    $('#lg-eye').addEventListener('click', () => {
      const on = pass.type === 'password';
      pass.type = on ? 'text' : 'password';
      $('#lg-eye').innerHTML = svg(on ? 'eyeOff' : 'eye');
      pass.focus();
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const user = $('#lg-user').value.trim(), password = pass.value;
      if (!user || !password) { err.textContent = '请填写账号和密码'; return; }
      btn.setAttribute('aria-busy', '1'); btn.classList.add('is-loading'); err.textContent = '';
      try {
        const r = await fetch('/api/auth/login', {
          method: 'POST', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-XY': '1' },
          body: JSON.stringify({ user, password }),
        });
        const j = await r.json().catch(() => null);
        if (!r.ok || !j || !j.ok) throw new Error((j && j.error) || '登录失败');
        A.user = j.user; if (j.version) A.version = j.version;
        if (!location.hash || location.hash === '#/' || location.hash === '#' || location.hash === '#/login') history.replaceState(null, '', '#/matrix');
        renderShell();
        startMobileReport();
        route();
      } catch (ex) {
        err.textContent = ex.message || '登录失败';
        err.classList.remove('shake'); void err.offsetWidth; err.classList.add('shake');
        btn.removeAttribute('aria-busy'); btn.classList.remove('is-loading');
        pass.select();
      }
    });
    if (window.XY_FX) window.XY_FX.refresh();
    const u = $('#lg-user'); if (u) u.focus();
  }

  // ---------- 外壳 ----------
  function renderShell() {
    const app = $('#app');
    app.className = '';
    app.innerHTML = `<div class="layout">
      <canvas class="starfield" id="starfield" aria-hidden="true"></canvas>
      <aside class="side" id="side">
        <div class="logo"><span class="mk">${brandMark()}</span><div class="logo-txt"><b>${BRAND.name}</b><small>${BRAND.en} · ${BRAND.tag}</small></div><button class="side-toggle" id="side-toggle" aria-label="打开菜单">${svg('menu')}</button></div>
        <button class="node-capsule" id="node-capsule" type="button" title="点击切换服务器节点">
          <span class="node-orb"><i></i></span>
          <span class="node-meta"><small>当前设备</small><b id="node-current">本机</b></span>
          <span class="node-chev">${svg('chevronRight')}</span>
        </button>
        <div class="side-search">${svg('search')}<input id="side-filter" placeholder="搜索菜单…" aria-label="搜索菜单"></div>
        <nav id="nav" aria-label="主菜单"><button class="sheet-grab" id="sheet-grab" type="button" aria-label="拉高或降低菜单"></button><span class="nav-pill" id="nav-pill"></span></nav>
        <div class="side-foot">
          <div class="side-user"><span class="ava">${esc(String(A.user || 'A').slice(0, 1).toUpperCase())}</span><div><b>${esc(A.user || 'admin')}</b><small>管理员 · ${esc(A.version || '公测版 1.2.2')}</small></div></div>
          <button class="btn btn-sm" id="btn-logout">${ic('logout')}退出登录</button>
          <div style="font-size:11px;color:var(--muted);text-align:center;padding:8px 0 0;letter-spacing:.04em">© 小缘专属</div>
        </div>
      </aside>
      <div class="side-backdrop" id="side-backdrop"></div>
      <main class="main">
        <div class="hudline">
          <span class="live-dot"></span><span id="hud-host" class="hud-host">星港中枢</span>
          <span class="hud-dot">/</span><span id="hud-clock" class="hud-clock">--:--:--</span>
          <span class="spacer"></span>
          <span class="hud-chip" id="hud-tag">本机</span>
        </div>
        <div class="topline">
          <div class="pg-head">
            <div class="pg-title-row">
              <button class="home-btn" id="btn-home" type="button" title="一键回到首页（星港矩阵）">${svg('home')}<span>首页</span></button>
              <button class="back-btn" id="btn-back" type="button" hidden aria-label="返回上一步">${svg('chevronLeft')}<span class="back-label">返回</span></button>
              <h1 id="pg-title">概览</h1>
            </div>
            <div class="sub" id="pg-sub"></div>
          </div>
          <div class="top-act">
            <button class="cmd-trigger" id="btn-palette" type="button" title="快速切换页面 / 节点 / 应用前台与后台（Ctrl+K）"><span class="cmd-ic">${svg('search')}</span><span>快速切换</span><kbd>Ctrl K</kbd></button>
            <button class="cmd-trigger" id="btn-help" type="button" title="打开使用说明：每个页面是干什么的"><span class="cmd-ic">${svg('info')}</span><span>说明</span></button>
            <button class="cmd-trigger" id="btn-settings" type="button" title="打开设置"><span class="cmd-ic">${svg('gear')}</span><span>设置</span></button>
            <button class="btn btn-sm" id="btn-refresh">${ic('refresh')}刷新</button>
          </div>
        </div>
        <div id="node-context" class="node-context" hidden></div>
        <div id="view"></div>
      </main>
      <nav class="m-dock" id="m-dock" aria-label="手机底部导航">
        <div class="m-dock-inner" id="m-dock-inner">
          <span class="m-dock-glow" aria-hidden="true"></span>
          <span class="m-dock-lens" aria-hidden="true"></span>
          <a class="m-dock-item" href="#/matrix" data-dock="matrix" data-match="matrix" draggable="false"><span class="m-dock-ic">${svg('home')}</span><span class="m-dock-label">首页</span></a>
          <a class="m-dock-item" href="#/onboard" data-dock="onboard" data-match="onboard,pkgdeploy" draggable="false"><span class="m-dock-ic">${svg('layers')}</span><span class="m-dock-label">部署</span></a>
          <a class="m-dock-item" href="#/transfer" data-dock="transfer" data-match="transfer" draggable="false"><span class="m-dock-ic">${svg('net')}</span><span class="m-dock-label">互通</span></a>
          <button class="m-dock-item" type="button" data-dock="more" id="dock-more" aria-label="打开更多菜单" draggable="false"><span class="m-dock-ic">${svg('menu')}</span><span class="m-dock-label">更多</span></button>
        </div>
      </nav>
    </div>`;

    // 菜单
    const nav = $('#nav');
    let html = '';
    MENU.forEach(g => {
      html += `<div class="grp" data-grp>${esc(g.grp)}</div>`;
      g.items.forEach(it => {
        const badgeHtml = it.key === 'matrix' ? '<span class="nav-badge" id="nav-matrix-count" title="已接入应用数量">0</span>' : '';
        html += `<a href="#/${it.key}" data-key="${it.key}" title="${esc(it.label)}"><span class="ic">${svg(it.icon)}</span><span class="lbl">${esc(it.label)}</span>${badgeHtml}</a>`;
      });
    });
    nav.insertAdjacentHTML('beforeend', html);

    // 菜单过滤
    const filter = $('#side-filter');
    filter.addEventListener('input', () => {
      const q = filter.value.trim().toLowerCase();
      $$('#nav a').forEach(a => {
        const txt = (a.textContent + ' ' + a.dataset.key).toLowerCase();
        a.classList.toggle('hidden', !!q && !txt.includes(q));
      });
      $$('#nav [data-grp]').forEach(g => {
        let n = g.nextElementSibling; let any = false;
        while (n && !n.hasAttribute('data-grp')) {
          if (n.tagName === 'A' && !n.classList.contains('hidden')) any = true;
          n = n.nextElementSibling;
        }
        g.style.display = any ? '' : 'none';
      });
      slidePill();
    });

    // 手机底部抽屉：半屏 62vh 停一下，可点把手拉到 88vh（视频 7）
    const side = $('#side'), backdrop = $('#side-backdrop'), toggleBtn = $('#side-toggle');
    const closeDrawer = () => { side.classList.remove('open', 'sheet-full'); backdrop.classList.remove('on'); if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'false'); $('#m-dock') && $('#m-dock').classList.remove('is-more-open'); setTimeout(() => { slidePill(); syncDock(); }, 20); };
    const openDrawer = () => { side.classList.add('open'); backdrop.classList.add('on'); if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'true'); if ($('#m-dock')) $('#m-dock').classList.add('is-more-open'); if (window.innerWidth <= 860) setTimeout(slidePill, 280); else slidePill(); syncDock(); };
    window.XY_closeDrawer = closeDrawer;
    toggleBtn.addEventListener('click', () => {
      if (side.classList.contains('open')) closeDrawer(); else openDrawer();
    });
    // v4.8.0 手机底部导航：磨砂透镜高亮、更多菜单、点击已选中的 Tab 回到顶部
    function slideDockLens(instant) {
      const inner = $('#m-dock-inner'); if (!inner) return;
      const act = inner.querySelector('.m-dock-item.active'); if (!act) return;
      const lensEl = inner.querySelector('.m-dock-lens');
      const lensW = (lensEl && lensEl.offsetWidth) || 42;
      const x = act.offsetLeft + act.offsetWidth / 2 - lensW / 2;
      if (instant) { inner.classList.add('is-resetting'); }
      inner.style.setProperty('--lens-x', x.toFixed(1) + 'px');
      if (instant) { void inner.offsetWidth; inner.classList.remove('is-resetting'); }
    }
    function syncDock(pageKey) {
      const dock = $('#m-dock'); if (!dock) return;
      const key = pageKey || A.page || 'matrix';
      if (dock.classList.contains('is-more-open')) { /* 更多抽屉打开时，透镜停在「更多」 */ }
      const items = $$('.m-dock-item', dock);
      const moreOpen = dock.classList.contains('is-more-open');
      let matched = false;
      items.forEach(it => {
        if (it.dataset.dock === 'more') return;
        const keys = String(it.dataset.match || '').split(',').filter(Boolean);
        const on = !moreOpen && keys.includes(key);
        if (on) matched = true;
        it.classList.toggle('active', on);
        it.setAttribute('aria-current', on ? 'page' : 'false');
      });
      const more = dock.querySelector('[data-dock="more"]');
      if (more) { const on = moreOpen || !matched; more.classList.toggle('active', on); more.setAttribute('aria-expanded', moreOpen ? 'true' : 'false'); }
      requestAnimationFrame(() => slideDockLens(true));
    }
    window.XY_syncDock = syncDock;
    window.XY_slideDockLens = slideDockLens;
    const dockEl = $('#m-dock');
    if (dockEl) {
      const dockMore = $('#dock-more', dockEl);
      if (dockMore) dockMore.addEventListener('click', (e) => { e.preventDefault(); if (side.classList.contains('open')) closeDrawer(); else openDrawer(); });
      $$('.m-dock-item', dockEl).forEach(it => {
        it.addEventListener('click', () => {
          if (navigator.vibrate) { try { navigator.vibrate(8); } catch (_) {} }
          const href = it.getAttribute('href');
          if (href && location.hash === href) { window.scrollTo({ top: 0, behavior: 'smooth' }); closeDrawer(); }
          else if (href) { closeDrawer(); }
        });
      });
      if (window.ResizeObserver) {
        try { new ResizeObserver(() => slideDockLens(true)).observe(dockEl); } catch (_) {}
      }
    }
    const grab = $('#sheet-grab');
    if (grab) grab.addEventListener('click', () => { side.classList.toggle('sheet-full'); setTimeout(slidePill, 340); });
    backdrop.addEventListener('click', closeDrawer);
    window.addEventListener('resize', debounce(() => { if (window.innerWidth > 860) { side.classList.remove('open', 'sheet-full'); backdrop.classList.remove('on'); $('#m-dock') && $('#m-dock').classList.remove('is-more-open'); } slidePill(); syncDock(); slideDockLens(true); }, 120));

    // 节点胶囊
    $('#node-capsule').addEventListener('click', () => {
      if (window.XY_FLEET && window.XY_FLEET.openNodeSwitcher) window.XY_FLEET.openNodeSwitcher();
      else toast('节点模块尚未加载', 'err');
    });

    // 刷新 / 指令面板 / 退出
    const helpBtn = $('#btn-help');
    if (helpBtn) helpBtn.addEventListener('click', openHelpModal);
    $('#btn-refresh').addEventListener('click', () => { route(true); if (window.XY_FLEET && window.XY_FLEET.refreshNav) window.XY_FLEET.refreshNav(); toast('已刷新', 'ok', 1200); });
    $('#btn-back').addEventListener('click', goBack);
    const homeBtn = $('#btn-home');
    if (homeBtn) homeBtn.addEventListener('click', goHome);
    $('#btn-settings').addEventListener('click', () => { if (A.page === 'settings') route(true); else location.hash = '#/settings'; });
    $('#btn-palette').addEventListener('click', openPalette);
    $('#btn-logout').addEventListener('click', async () => {
      try { await api('/auth/logout', { method: 'POST', body: {} }); } catch (_) {}
      A.user = null; A.fleet = null; ACCESS_CACHE.data = null; ACCESS_CACHE.at = 0; clearTimers(); clearNavStack(); renderLogin('已断开星港连接');
    });

    // HUD 时钟 + 节点信息
    const tickClock = () => { const d = new Date(); const el = $('#hud-clock'); if (el) el.textContent = `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}:${String(d.getSeconds()).padStart(2,'0')}`; };
    if (A.clockTimer) clearInterval(A.clockTimer);
    A.clockTimer = setInterval(tickClock, 1000); tickClock();
    try { const saved = localStorage.getItem('xy_node'); if (saved) A.nodeId = saved; } catch (_) {}
    updateNodeUI();
    refreshFleetNav();
    updateBackUI();
    if (window.XY_FX) window.XY_FX.refresh();
  }

  function updateMatrixBadge() {
    const el = $('#nav-matrix-count'); if (!el) return;
    const n = String(((A.fleet && Array.isArray(A.fleet.apps)) ? A.fleet.apps : []).length);
    if (el.textContent !== n) {
      el.textContent = n;
      el.classList.remove('roll'); void el.offsetWidth; el.classList.add('roll');
    }
  }

  // 这些页面是跨节点总控页，不显示「数据来源」条
  const LOCAL_SCOPE_PAGES = ['matrix', 'connect', 'lan', 'access', 'adminhub', 'transfer', 'settings'];
  function nodeDisplayIp(n) {
    if (!n) return '';
    if (n.host) return n.host;
    const ips = (n.ips || []).map(x => (typeof x === 'object' ? x.ip : x)).filter(Boolean);
    return ips.find(x => /^192\.168\.|^10\.|^172\.(1[6-9]|2\d|3[01])\./.test(x)) || ips.find(x => !/^100\.|^127\./.test(x)) || ips[0] || '';
  }
  function renderNodeContext() {
    const bar = $('#node-context');
    if (!bar) return;
    if (!A.user || A.nodeId === 'all' || LOCAL_SCOPE_PAGES.includes(A.page)) { bar.hidden = true; bar.innerHTML = ''; return; }
    const nodes = (A.fleet && Array.isArray(A.fleet.nodes)) ? A.fleet.nodes : [];
    const node = nodes.find(n => n.id === A.nodeId);
    if (!node) { bar.hidden = true; return; }
    const isRemote = node.id !== 'local';
    const role = node.roleLabel || (node.role === 'vm' ? '虚拟机' : '物理主机');
    const ip = nodeDisplayIp(node);
    const hostname = node.hostname || node.host || '';
    bar.hidden = false;
    bar.className = 'node-context' + (isRemote ? ' is-remote' : ' is-local') + (node.role === 'vm' ? ' is-vm' : '');
    bar.innerHTML = `<span class="nc-dot" aria-hidden="true"></span>
      <div class="nc-main"><b>${isRemote ? '正在查看远程节点' : '正在查看主控节点'}：${esc(node.name || '')}</b><span class="role-badge ${node.role === 'vm' ? 'role-vm' : 'role-host'}">${esc(role)}</span><span class="nc-meta">${esc(hostname)}${ip ? ' · ' + esc(ip) : ''} · 本页数据来自这台机器</span></div>
      <div class="nc-actions"><button type="button" class="btn btn-xs" data-nc-switch>切换节点</button><button type="button" class="btn btn-xs btn-ghost" data-nc-matrix>星港矩阵</button></div>`;
    const sw = bar.querySelector('[data-nc-switch]');
    if (sw) sw.addEventListener('click', () => { if (window.XY_FLEET && window.XY_FLEET.openNodeSwitcher) window.XY_FLEET.openNodeSwitcher(); });
    const mx = bar.querySelector('[data-nc-matrix]');
    if (mx) mx.addEventListener('click', () => { location.hash = '#/matrix'; });
  }

  function updateNodeUI() {
    if (!A.user) return;
    updateMatrixBadge();
    renderNodeContext();
    const nodes = (A.fleet && Array.isArray(A.fleet.nodes)) ? A.fleet.nodes : [];
    const hudHostAll = $('#hud-host');
    if (A.nodeId === 'all') {
      if (hudHostAll) hudHostAll.textContent = `星港中枢 · 全部设备 · ${nodes.length} 台`;
      const curAll = $('#node-current'); if (curAll) curAll.textContent = '全部节点';
      const capAll = $('#node-capsule'); if (capAll) { capAll.classList.add('is-remote'); capAll.classList.remove('is-offline'); }
      const tagAll = $('#hud-tag'); if (tagAll) tagAll.textContent = '全部设备 · 总览';
      return;
    }
    let node = nodes.find(n => n.id === A.nodeId);
    if (!node) {
      if (A.nodeId !== 'local' && A.fleet) { A.nodeId = 'local'; try { localStorage.setItem('xy_node', 'local'); } catch (_) {} }
      node = nodes.find(n => n.id === A.nodeId) || { id: 'local', name: '本机', kind: 'local', status: 'online', host: '' };
    }
    const cur = $('#node-current');
    if (cur) cur.textContent = node.name || '本机';
    const cap = $('#node-capsule');
    if (cap) { cap.classList.toggle('is-remote', node.id !== 'local'); cap.classList.toggle('is-offline', node.status === 'offline'); }
    const hudHost = $('#hud-host');
    if (hudHost) {
      const hn = node.hostname || node.host || '';
      const nip = nodeDisplayIp(node);
      const bits = [hn, nip && nip !== hn ? nip : ''].filter(Boolean).join(' · ');
      hudHost.textContent = bits ? `星港中枢 · ${bits}` : `星港中枢 · ${node.name || '待探测'}`;
    }
    const tag = $('#hud-tag');
    if (tag) tag.textContent = node.id === 'local' ? '本机 · 主控' : (node.status === 'online' ? '远程 · 在线' : (node.status === 'offline' ? '远程 · 离线' : '远程 · 待探测'));
  }

  function setNode(id) {
    if (!id) return;
    const prevNode = A.nodeId || 'local';
    if (prevNode !== id && A.page === 'matrix') {
      pushNavSnapshot({ hash: location.hash || '#/matrix', key: 'matrix', scroll: Math.round(window.scrollY || 0), nodeId: prevNode });
    }
    A.nodeId = id;
    try { localStorage.setItem('xy_node', id); } catch (_) {}
    updateNodeUI();
    window.dispatchEvent(new CustomEvent('xy-node-changed', { detail: { id } }));
    if (id === 'all') {
      if (A.page !== 'matrix') location.hash = '#/matrix';
      else route(true, { skipPush: true });
      return;
    }
    // v4.3.0：选中某台机器后，自动进入它的「本地总览」；如果已经在某个数据页，就原地换成这台机器的数据。
    const stay = !!(A.page && !LOCAL_SCOPE_PAGES.includes(A.page));
    if (stay) {
      if (location.hash) route(true, { skipPush: true });
      else location.hash = '#/overview';
    } else {
      if (location.hash === '#/overview') route(true, { skipPush: true });
      else location.hash = '#/overview';
    }
  }

  async function refreshFleetNav() {
    if (!A.user) return null;
    try {
      const res = await fetch('/api/fleet', { credentials: 'same-origin' });
      const j = await res.json().catch(() => null);
      if (res.ok && j && j.ok) {
        A.fleet = j; updateNodeUI();
        window.dispatchEvent(new CustomEvent('xy-fleet-loaded', { detail: j }));
        return j;
      }
    } catch (_) {}
    return null;
  }

  // ---------- 加载骨架 / 命令面板 ----------
  function skeletonHtml(label) {
    return `<div class="page-skeleton" aria-label="正在加载${esc(label)}">
      <div class="sk-top"><div class="sk-line w40"></div><div class="sk-line w22"></div></div>
      <div class="sk-grid"><div class="sk-card"></div><div class="sk-card"></div><div class="sk-card"></div><div class="sk-card"></div></div>
      <div class="sk-panel"></div>
      <div class="sk-status"><span class="radar-spin"></span><span>正在加载「${esc(label)}」…</span></div>
    </div>`;
  }

  function paletteMark(it) {
    const style = `style="--pc:${esc(it.color || '#ff8a3d')}"`;
    const glyph = (it.icon && ICONS[it.icon]) ? svg(it.icon) : esc(it.icon || (it.type === 'page' ? '◈' : it.type === 'node' ? '▣' : '●'));
    return `<span class="pal-ico ${ICONS[it.icon] ? '' : 'glyph'}" ${style}>${glyph}</span>`;
  }

  function openHelpModal() {
    if (!A.user) return;
    const cur = A.page || 'matrix';
    const curG = PAGE_HELP[cur] || PAGE_HELP._default;
    const groups = MENU.map(g => `<div class="help-grp"><div class="help-grp-t">${esc(g.grp)}</div>${g.items.map(it => {
      const h = PAGE_HELP[it.key] || PAGE_HELP._default;
      return `<button type="button" class="help-row ${it.key === cur ? 'active' : ''}" data-help-go="${esc(it.key)}"><span class="help-ico">${svg(it.icon)}</span><span class="help-main"><b>${esc(it.label)}</b><small>${esc(h.short)}</small></span><span class="help-go">${it.key === cur ? '当前页' : '前往 →'}</span></button>`;
    }).join('')}</div>`).join('');
    openModal({
      title: '使用说明 · STELLAR PORT GUIDE', wide: true,
      html: `<div class="help-modal">
        <div class="help-cur"><div class="help-cur-h">${svg('info')}当前页面：${esc((flatMenu().find(x => x.key === cur) || {}).label || '')}</div><p>${esc(curG.short)}</p>${curG.tips && curG.tips.length ? `<ul>${curG.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}</div>
        <div class="help-catalog">${groups}</div>
        <div class="small muted">提示：页面顶部的「本页说明」可展开；快速切换支持直接打开应用前台 / 后台管理。</div>
      </div>`,
      footer: [{ label: '知道了', cls: 'btn-primary' }],
      onMount(body, close) {
        $$('[data-help-go]', body).forEach(b => b.addEventListener('click', () => { close(); location.hash = '#/' + b.dataset.helpGo; }));
      },
    });
  }

  function openPalette() {
    if (!A.user) return;
    const items = [];
    flatMenu().forEach(it => items.push({ type: 'page', id: 'p:' + it.key, label: it.label, sub: it.sub, icon: it.icon, action: () => { location.hash = '#/' + it.key; } }));
    const openUrl = (u) => { if (u) window.open(u, '_blank', 'noopener'); else toast('还没有配置这个地址，请先到应用卡点「定制 / 配置后台」', 'err'); };
    ((A.fleet && A.fleet.nodes) || []).forEach(n => {
      const ips = (n.ips || []).map(x => x.ip || x).filter(Boolean).slice(0, 3);
      const hostline = [n.hostname || '', ...ips].filter(Boolean).join(' · ') || n.host || '未填地址';
      items.push({ type: 'node', id: 'n:' + n.id, label: n.name, sub: (n.id === 'local' ? '主控服务器（面板所在机器）' : '服务器节点') + ' · ' + hostline + ' · ' + (n.status === 'online' ? '在线' : n.status === 'offline' ? '离线' : '待探测'), icon: 'server', color: n.color, action: () => setNode(n.id) });
    });
    ((A.fleet && A.fleet.apps) || []).forEach(a => {
      const F = window.XY_FLEET || {};
      const appIcon = a.icon && a.icon.length <= 2 ? a.icon : 'globe';
      const front = F.resolveAppUrl ? F.resolveAppUrl(a, 'front') : (a.url || '');
      const admin = F.resolveAdminUrl ? F.resolveAdminUrl(a) : '';
      const baseSub = (a.desc || '应用入口') + ' · ' + (a.kindLabel || '应用') + ' · ' + (a.status === 'online' ? '在线' : '离线');
      items.push({ type: 'app', id: 'a:front:' + a.id, label: a.name + ' · 前台', sub: baseSub + ' · ' + (front || '未配置前台地址'), icon: appIcon, color: a.color, action: () => openUrl(front) });
      if (admin) items.push({ type: 'app', id: 'a:admin:' + a.id, label: a.name + ' · 后台管理', sub: '直接进入后台管理 · ' + admin, icon: 'lock', color: '#ffbf8a', action: () => openUrl(admin) });
    });

    const html = `<div class="palette">
      <div class="palette-in"><span class="pal-ic">${svg('search')}</span><input id="pal-input" placeholder="搜索你要切换的页面、服务器节点、网站或应用…" autocomplete="off"></div>
      <div class="palette-hint"><span><kbd>↑</kbd><kbd>↓</kbd> 选择</span><span><kbd>Enter</kbd> 进入</span><span><kbd>Esc</kbd> 关闭</span><span class="pal-tip">应用分「前台」和「后台管理」；从外网打不开内网地址时，到应用「定制」填写公网域名</span><span id="pal-count"></span></div>
      <div class="palette-list" id="pal-list"></div>
    </div>`;
    let activeIdx = 0, filtered = items;
    const modal = openModal({
      title: '快捷搜索',
      wide: true,
      html,
      onMount(body, close) {
        const input = body.querySelector('#pal-input'), list = body.querySelector('#pal-list'), cnt = body.querySelector('#pal-count');
        const groups = { page: '页面', node: '服务器设备', app: '网站与应用（前台 / 后台管理）' };
        function draw() {
          if (!filtered.length) { list.innerHTML = '<div class="pal-empty">没有匹配的页面、节点或应用</div>'; cnt.textContent = '0 项'; return; }
          if (activeIdx >= filtered.length) activeIdx = 0;
          let last = '', h = '';
          filtered.forEach((it, i) => {
            if (it.type !== last) { h += `<div class="pal-grp">${groups[it.type]}</div>`; last = it.type; }
            h += `<button type="button" class="pal-row ${i === activeIdx ? 'active' : ''}" data-pal-i="${i}">${paletteMark(it)}<span class="pal-main"><b>${esc(it.label)}</b><small>${esc(it.sub || '')}</small></span><span class="pal-go">${it.type === 'app' ? 'OPEN ↗' : it.type === 'node' ? 'SWITCH →' : 'GO →'}</span></button>`;
          });
          list.innerHTML = h;
          cnt.textContent = filtered.length + ' 项';
          const act = list.querySelector('.pal-row.active'); if (act && act.scrollIntoView) act.scrollIntoView({ block: 'nearest' });
        }
        function apply() {
          const q = input.value.trim().toLowerCase();
          filtered = !q ? items : items.filter(it => (it.label + ' ' + (it.sub || '') + ' ' + it.type).toLowerCase().includes(q));
          activeIdx = 0; draw();
        }
        input.addEventListener('input', apply);
        input.addEventListener('keydown', e => {
          // 中文输入法组合输入时不抢占方向键与回车（视频 6：命令面板 IME 兼容）
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === 'ArrowDown') { e.preventDefault(); activeIdx = Math.min(filtered.length - 1, activeIdx + 1); draw(); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); activeIdx = Math.max(0, activeIdx - 1); draw(); }
          else if (e.key === 'Enter') { e.preventDefault(); const it = filtered[activeIdx]; if (it) { close(); setTimeout(it.action, 20); } }
        });
        list.addEventListener('click', e => {
          const row = e.target.closest('[data-pal-i]'); if (!row) return;
          const it = filtered[Number(row.dataset.palI)]; if (!it) return;
          close(); setTimeout(it.action, 20);
        });
        draw();
        setTimeout(() => input.focus(), 40);
      },
    });
    return modal;
  }

  function debounce(fn, ms) { let t = null; return function () { clearTimeout(t); t = setTimeout(fn, ms); }; }

  let pillRaf = null;
  function slidePill() {
    const pill = $('#nav-pill'), nav = $('#nav'), side = $('#side');
    if (!pill || !nav) return;
    const act = nav.querySelector('a.active');
    if (!act || act.classList.contains('hidden') || (window.innerWidth <= 860 && side && !side.classList.contains('open'))) { pill.style.opacity = '0'; return; }
    const targetX = act.offsetLeft, targetY = act.offsetTop, targetW = act.offsetWidth, targetH = act.offsetHeight;
    pill.classList.add('is-moving');
    pill.style.opacity = '1';
    pill.style.width = targetW + 'px';
    pill.style.height = targetH + 'px';
    pill.style.transform = `translate(${targetX}px, ${targetY}px)`;
    clearTimeout(pillRaf);
    pillRaf = setTimeout(() => pill.classList.remove('is-moving'), 460);
  }

  // 文字解码入场：页面标题短促解码后定格（视频 5：Text Decode）
  let decodeTimer = null;
  function decodeTitle(el, text) {
    if (!el) return;
    clearTimeout(decodeTimer);
    const rm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const chars = Array.from(String(text || ''));
    if (rm || chars.length > 14) { el.textContent = text; return; }
    const glyphs = '◇◈▣░▒▓';
    const steps = 9;
    let i = 0;
    const paint = () => {
      const settled = Math.floor(i / steps * chars.length);
      el.textContent = chars.map((ch, idx) => idx < settled || /\s/.test(ch) ? ch : glyphs[Math.floor(Math.random() * glyphs.length)]).join('');
      i++;
      if (i <= steps) decodeTimer = setTimeout(paint, 30);
      else el.textContent = text;
    };
    paint();
  }

  async function route(force, opts) {
    opts = opts || {};
    if (!A.user) return;
    const curHash = location.hash || '#/matrix';
    const raw = curHash.replace(/^#\/?/, '');
    const key = raw.split('?')[0] || 'matrix';
    if (key === 'screen') { try { history.replaceState(null, '', '#/matrix'); } catch (_) { location.hash = '#/matrix'; } return route(force, opts); }
    const item = flatMenu().find(i => i.key === key) || flatMenu()[0];
    const view = $('#view');
    if (!view) return;
    const backTarget = opts.backTarget || null;
    const isNewPage = !!(NAV.lastHash && curHash !== NAV.lastHash && !backTarget);
    if (isNewPage && !opts.skipPush && A.page) {
      pushNavSnapshot({ hash: NAV.lastHash, key: A.page, scroll: Math.round(window.scrollY || 0), nodeId: A.nodeId || 'local' });
    }
    if (isNewPage) { try { window.scrollTo(0, 0); } catch (_) {} }
    A.page = item.key;
    clearTimers();
    const token = ++A.pageToken;
    updateNodeUI();
    document.title = item.label + ' · ' + BRAND.name;
    document.body.dataset.page = item.key;
    $('#pg-title').textContent = item.label;
    decodeTitle($('#pg-title'), item.label);
    const curNode = ((A.fleet && A.fleet.nodes) || []).find(n => n.id === A.nodeId);
    const scopeNote = (curNode && A.nodeId && A.nodeId !== 'all' && !LOCAL_SCOPE_PAGES.includes(item.key)) ? (' · 数据来源：' + curNode.name) : '';
    $('#pg-sub').textContent = item.sub + scopeNote + ' · ' + fmtDate(new Date().toISOString());
    $$('#nav a').forEach(a => a.classList.toggle('active', a.dataset.key === item.key));
    slidePill();
    if (window.XY_closeDrawer) window.XY_closeDrawer();
    if (window.XY_syncDock) window.XY_syncDock(item.key);
    view.innerHTML = skeletonHtml(item.label);
    try {
      const fn = window.XY_PAGES && window.XY_PAGES[item.key];
      if (!fn) throw new Error('页面脚本没有加载');
      if (['matrix', 'access', 'overview', 'adminhub'].includes(item.key)) {
        await refreshAccess(true);
        if (token !== A.pageToken) return;
      }
      view.innerHTML = '';
      const el = document.createElement('div');
      el.className = 'page';
      view.appendChild(el);
      await fn(el, A);
      if (token !== A.pageToken) return;
      try { el.insertAdjacentHTML('afterbegin', guideHtml(item.key)); } catch (_) {}
      if (window.XY_FX) window.XY_FX.refresh({ starfield: false });
      NAV.lastHash = location.hash || curHash;
      NAV.booted = true;
      updateBackUI();
      if (backTarget) restoreScroll(backTarget.scroll);
    } catch (e) {
      if (token !== A.pageToken) return;
      view.innerHTML = `<div class="card"><div class="empty"><div class="big">${svg('alert')}</div><div>加载失败：${esc(e.message || e)}</div><div class="mt12"><button class="btn btn-sm" id="retry-btn">重试</button></div></div></div>`;
      const rb = $('#retry-btn');
      if (rb) rb.addEventListener('click', () => route(true));
    }
  }

  // ---------- 服务操作（多处复用） ----------
  async function doServiceAction(name, action, btn, after) {
    if (btn) btn.setAttribute('aria-busy', '1');
    try {
      const r = await api('/services/action', { method: 'POST', body: { name, action } });
      toast(r.message || '已执行', r.ok === false ? 'err' : 'ok');
      if (typeof after === 'function') after(r);
    } catch (e) { toast(e.message || '操作失败', 'err'); }
    finally { if (btn) btn.removeAttribute('aria-busy'); }
  }

  // ---------- 启动 ----------
  function finishBoot() {
    const bs = document.getElementById('boot-screen');
    if (!bs || bs.classList.contains('done')) return;
    bs.classList.add('done');
    setTimeout(() => { try { bs.remove(); } catch (_) {} }, 560);
  }

  // ---------- 公测版 1.2.2：手机端接入主主机 + 电脑端实时感知上线/离线 ----------
  // 只在星港中枢 Android APP 的内置面板里生效：APP 通过 StellarPanelNative 桥接提供只读设备信息，
  // 这里把信息随登录会话上报给主主机，用于首页「已接入的手机」和局域网扫描识别；普通浏览器不会触发。
  let mobileReportTimer = null;
  function startMobileReport() {
    const bridge = window.StellarPanelNative;
    if (!bridge || typeof bridge.getDeviceInfo !== 'function') return;
    const safeStr = (v) => String(v == null ? '' : v).slice(0, 120);
    const send = async (force) => {
      if (!A.user) return;
      if (!force && document.visibilityState === 'hidden') return;
      let info = {};
      try { info = JSON.parse(bridge.getDeviceInfo() || '{}') || {}; } catch (_) { return; }
      let deviceId = '';
      try { if (typeof bridge.getDeviceId === 'function') deviceId = String(bridge.getDeviceId() || ''); } catch (_) {}
      const payload = {
        deviceId: safeStr(deviceId),
        name: safeStr(info.model || ''),
        brand: safeStr(info.brandRaw || info.brand || info.manufacturer || ''),
        model: safeStr(info.model || ''),
        android: safeStr(info.android || ''),
        sdk: info.sdk,
        appVersion: safeStr(info.appVersion || ''),
        ipv4: safeStr(info.ipv4 || ''),
        network: safeStr(info.network || ''),
        batteryLevel: info.batteryLevel,
        batteryCharging: !!info.batteryCharging,
        storageTotal: info.storageTotal,
        storageFree: info.storageFree,
        memTotal: info.memTotal,
        memAvail: info.memAvail,
        screenWidth: info.screenWidth,
        screenHeight: info.screenHeight,
        hostUrl: location.origin,
      };
      try {
        await fetch('/api/mobile/report', {
          method: 'POST', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-XY': '1' },
          body: JSON.stringify(payload),
        });
      } catch (_) {}
    };
    send(true);
    if (mobileReportTimer) clearInterval(mobileReportTimer);
    mobileReportTimer = setInterval(() => send(false), 8000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') send(true); });
    window.addEventListener('online', () => send(true));
    window.addEventListener('pageshow', () => send(true));
    window.XY_MOBILE = { report: () => send(true) };
  }

  // 公测版 1.2.2：电脑端通过 SSE 实时感知手机上线 / 离线，不用等轮询
  let mobileEventSource = null;
  function startMobileEvents() {
    if (!window.EventSource) return;
    try { if (mobileEventSource) mobileEventSource.close(); } catch (_) {}
    try {
      mobileEventSource = new EventSource('/api/mobile/events');
      mobileEventSource.addEventListener('mobile', (ev) => {
        let d = {};
        try { d = JSON.parse(ev.data || '{}') || {}; } catch (_) { return; }
        try { window.dispatchEvent(new CustomEvent('xy-mobile-change', { detail: d })); } catch (_) {}
        const nm = (d.device && (d.device.name || d.device.model)) || 'Android 手机';
        if (d.type === 'online') toast((d.isNew ? '新手机已接入：' : '手机已上线：') + nm, 'ok', 4200);
        else if (d.type === 'offline') toast('手机已离线：' + nm, 'ok', 3600);
      });
    } catch (_) {}
  }

  async function boot() {
    const started = Date.now();
    const phaseEl = document.getElementById('boot-phase');
    const bar = document.getElementById('boot-bar');
    const phases = ['正在加载面板…', '正在读取数据…', '正在准备界面…', '加载完成'];
    let pi = 0;
    const setPhase = () => {
      if (phaseEl) phaseEl.textContent = phases[Math.min(pi, phases.length - 1)];
      if (bar) bar.style.width = [24, 52, 78, 100][Math.min(pi, 3)] + '%';
      pi++;
    };
    setPhase();
    const phaseTimer = setInterval(() => { if (pi <= 3) setPhase(); else clearInterval(phaseTimer); }, 460);
    let res = null, j = null, netErr = null;
    try {
      res = await fetch('/api/auth/me', { credentials: 'same-origin' });
      j = await res.json().catch(() => null);
    } catch (e) { netErr = e; }
    const remain = Math.max(0, 1550 - (Date.now() - started));
    await new Promise(r => setTimeout(r, remain));
    clearInterval(phaseTimer);
    if (phaseEl) phaseEl.textContent = phases[3];
    if (bar) bar.style.width = '100%';
    await new Promise(r => setTimeout(r, 140));
    finishBoot();
    if (netErr) {
      $('#app').className = 'boot';
      $('#app').innerHTML = `<div style="text-align:center"><div>无法连接星港中枢服务：${esc(netErr.message || netErr)}</div><div class="mt12"><button class="btn btn-sm" id="boot-retry">重新加载</button></div></div>`;
      const br = document.getElementById('boot-retry');
      if (br) br.addEventListener('click', () => location.reload());
      return;
    }
    if (res && res.ok && j && j.ok) {
      A.user = j.user; A.version = j.version || '';
      loadNavStack();
      renderShell();
      startMobileReport();
      startMobileEvents();
      if (!location.hash) history.replaceState(null, '', '#/matrix');
      route();
    } else {
      try {
        const hr = await fetch('/api/health', { credentials: 'same-origin' });
        const hj = await hr.json().catch(() => null);
        if (hj && hj.version) A.version = hj.version;
      } catch (_) {}
      renderLogin('');
    }
  }

  document.addEventListener('keydown', e => {
    const tag = String((e.target && e.target.tagName) || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target && e.target.isContentEditable);
    if ((e.ctrlKey || e.metaKey) && String(e.key || '').toLowerCase() === 'k') {
      if (A.user) { e.preventDefault(); openPalette(); }
    }
    if (e.altKey && e.key === 'ArrowLeft' && A.user && !typing) { e.preventDefault(); goBack(); }
  });
  window.addEventListener('hashchange', () => { if (A.user) route(); });
  window.addEventListener('DOMContentLoaded', boot);

  window.XY = {
    state: A, BRAND, brandMark, goBack, goHome, $, $$, esc, svg, ic, api, apiUrl, toast, openModal, confirmBox, copyText,
    fmtBytes, fmtRate, fmtUptime, fmtTime, fmtDate, pctClass, badge, stateBadge,
    every, clearTimers, doServiceAction, debounce,
    refreshAccess, invalidateAccess, accessUrlFor, accessLocalUrlFor, accessPublicUrlFor,
    MENU, flatMenu, PAGE_HELP, updateNodeUI, setNode, refreshFleetNav, openPalette, openHelpModal, skeletonHtml,
  };
})();
