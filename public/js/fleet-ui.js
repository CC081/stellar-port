/* 星港中枢 · 星港矩阵 / 节点接入 / 外网通道 页面 */
(function () {
  'use strict';
  const X = window.XY;
  const { $, $$, esc, svg, ic, api, toast, openModal, confirmBox, copyText, fmtBytes, fmtUptime, fmtDate, fmtTime, doServiceAction } = X;
  const PAGES = window.XY_PAGES = window.XY_PAGES || {};
  const COLORS = ['#ff8a3d', '#e3b45c', '#8fb573', '#5aa6a0', '#5b93d6', '#d9775f', '#c97b8e', '#9a8f7e'];
  const DEF_COLOR = '#ff8a3d';
  const DEF_NODE_COLOR = '#ff8a3d';
  let lastFleet = null;

  const nodeOf = (fleet, id) => ((fleet && fleet.nodes) || []).find(n => n.id === id) || null;
  function nodeName(id) {
    if (id === 'local') { const n = (X.state.fleet && nodeOf(X.state.fleet, 'local')) || lastFleet && nodeOf(lastFleet, 'local'); return n ? (n.name || '零号星港') : '零号星港'; }
    const n = (X.state.fleet && nodeOf(X.state.fleet, id)) || (lastFleet && nodeOf(lastFleet, id));
    return n ? n.name : '远程节点';
  }
  function normalizeStatus(st) { return st === 'online' ? 'online' : st === 'offline' ? 'offline' : 'unknown'; }
  function statusLabel(st) { st = normalizeStatus(st); return st === 'online' ? '在线' : st === 'offline' ? '离线' : '待探测'; }
  function roleKind(n) { return n && n.role === 'vm' ? 'vm' : 'host'; }
  function roleText(n) { if (!n) return '物理主机'; if (n.roleLabel) return n.roleLabel; return n.role === 'vm' ? '虚拟机' : '物理主机'; }
  function roleShort(n) { return roleKind(n) === 'vm' ? '虚拟机' : '主机'; }
  function roleBadge(n) {
    if (!n) return '';
    const lab = n.id === 'local' ? `${roleShort(n)} · 总控` : roleText(n);
    return `<em class="role-${roleKind(n)}">${esc(lab)}</em>`;
  }

  function viaIpHost() { return /^(localhost|127\.|192\.168\.|10\.|100\.|172\.)/.test(location.hostname || ''); }
  function swapLoopback(u) {
    if (!u || !viaIpHost()) return u || '';
    try {
      const x = new URL(u);
      if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0)$/.test(x.hostname)) {
        x.hostname = location.hostname;
        return x.toString().replace(/\/$/, '');
      }
    } catch (_) {}
    return u;
  }
  function frontUrlOf(app) {
    if (!app) return '';
    if (app.frontUrl) return app.frontUrl;
    // v4.4.0：一键部署后的应用统一走网关地址（Windows 本机直接可达；本地/公网方式由「访问与部署」控制）
    if (X.accessUrlFor) { const gw = X.accessUrlFor(app); if (gw) return gw; }
    let port = app.port;
    if (!port && app.url) { try { port = Number(new URL(app.url).port) || 0; } catch (_) {} }
    if (app.nodeId === 'local') {
      if (app.localUrl && port && viaIpHost()) return `${location.protocol}//${location.hostname}:${port}`;
      if (app.publicUrl) return app.publicUrl;
      if (app.localUrl && port) return swapLoopback(app.url || '');
      return swapLoopback(app.url || app.publicUrl || '');
    }
    return app.url || '';
  }
  function adminUrlOf(app) {
    if (!app) return '';
    if (X.accessUrlFor && app.adminUrl) {
      const gw = X.accessUrlFor(app);
      if (gw) {
        try {
          const au = new URL(app.adminUrl);
          const path = (au.pathname === '/' ? '' : au.pathname) + (au.search || '');
          return gw.replace(/\/+$/, '') + path;
        } catch (_) {}
      }
    }
    if (app.adminUrl) return swapLoopback(app.adminUrl);
    if (app.adminPath) { const f = frontUrlOf(app); return f ? f.replace(/\/+$/, '') + app.adminPath : ''; }
    return '';
  }
  function resolveAppUrl(app, mode) { return mode === 'admin' ? adminUrlOf(app) : frontUrlOf(app); }
  function resolveAdminUrl(app) { return adminUrlOf(app); }
  function ipsOf(n) { return ((n && n.ips) || []).map(x => (x && typeof x === 'object' ? x.ip : x)).filter(Boolean); }
  function nodeLine(n) {
    const ips = ipsOf(n).filter(ip => !/^127\./.test(ip));
    const h = n.hostname && n.hostname !== n.host ? n.hostname : '';
    return [h, ...(ips.length ? [ips.slice(0, 3).join(' / ')] : [n.host || '未填地址'])].filter(Boolean).join(' · ');
  }

  function statusPill(st, activeText) {
    st = normalizeStatus(st);
    return `<span class="status-pill ${st}"><i></i>${esc(st === 'online' ? (activeText || '在线') : st === 'offline' ? '离线' : '待探测')}</span>`;
  }

  // 表单原地报错（视频 7：Inline Alert，在出错的输入框下方直接说明，不再只弹全局提示）
  function setFieldError(input, msg) {
    if (!input) return;
    const field = input.closest('.field'); if (!field) return;
    let err = field.querySelector('.field-err');
    if (!err) { err = document.createElement('div'); err.className = 'field-err'; field.appendChild(err); }
    err.textContent = msg; err.classList.add('on');
    input.classList.add('is-invalid'); input.setAttribute('aria-invalid', 'true');
  }
  function clearFieldError(input) {
    if (!input) return;
    const field = input.closest('.field'); if (!field) return;
    const err = field.querySelector('.field-err'); if (err) { err.classList.remove('on'); err.textContent = ''; }
    input.classList.remove('is-invalid'); input.removeAttribute('aria-invalid');
  }
  function bindClearErrors(scope) {
    $$('.input', scope).forEach(inp => inp.addEventListener('input', () => clearFieldError(inp)));
  }

  // ---------- 节点切换器（侧栏胶囊 / 全局弹窗） ----------
  function openNodeSwitcher() {
    const fleet = X.state.fleet || lastFleet;
    if (!fleet || !Array.isArray(fleet.nodes)) { toast('节点数据还在同步，请稍候再点', 'err'); return; }
    const rows = fleet.nodes.map(n => {
      const st = normalizeStatus(n.status);
      const active = X.state.nodeId === n.id;
      return `<div class="node-switch-row-wrap ${active ? 'active' : ''}">
        <button type="button" class="node-switch-row ${active ? 'active' : ''}" data-node-id="${esc(n.id)}">
          <span class="ns-orb" style="--nc:${esc(n.color || DEF_COLOR)}">${n.id === 'local' ? ic('home') : ic('server')}</span>
          <span class="ns-main"><b>${esc(n.name)}</b><small>${esc(roleText(n))}${n.id === 'local' ? ' · 总控' : ' · 服务器节点'} · ${esc(nodeLine(n))}</small></span>
          <span class="ns-side">${statusPill(st)}<small>${n.onlineCount || 0}/${n.appCount || 0} 应用</small></span>
          ${active ? '<span class="ns-cur">当前</span>' : ''}
        </button>
        ${n.id !== 'local' ? `<button type="button" class="ns-del" data-ns-del="${esc(n.id)}" title="移除设备" aria-label="移除设备 ${esc(n.name)}">${ic('trash')}移除</button>` : ''}
      </div>`;
    }).join('');
    openModal({
      title: '切换节点 · NODE SWITCH',
      wide: true,
      html: `<div class="node-switcher">
        <div class="ns-tip">${ic('info')}点击任意节点即可切换服务器；这里显示的是每台机器的主机名和 IP。接入新虚拟机/云服务器在「我的设备 → 一键连接新设备」。</div>
        <div class="ns-list">${rows}</div>
        <div class="ns-foot"><button type="button" class="btn btn-primary btn-sm" id="ns-add">${ic('plus')}添加新设备</button><span class="muted small">互联密钥只保存在本机 data/fleet.json</span></div>
      </div>`,
      onMount(body, close) {
        $$('[data-node-id]', body).forEach(btn => btn.addEventListener('click', () => { close(); X.setNode(btn.dataset.nodeId); }));
        $$('[data-ns-del]', body).forEach(btn => btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const n = nodeOf(fleet, btn.dataset.nsDel);
          if (!n) return;
          const ok = await removeNodeConfirm(n, () => { close(); reloadMatrix(); });
          if (ok) return;
        }));
        const add = $('#ns-add', body);
        if (add) add.addEventListener('click', () => { close(); openNodeModal(null, fleet, () => reloadMatrix()); });
      },
    });
  }

  function reloadMatrix() {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  }

  // ---------- 节点编辑 / 接入弹窗 ----------
  function removeNodeConfirm(n, after) {
    return confirmBox('从矩阵移除节点', `确定把 <b>${esc(n.name)}</b> 从星港矩阵移除吗？<br><br><span class="small">只移除主面板里的这条节点记录和它的手动应用；<b>不会卸载这台机器里的星港中枢</b>，也不会删除它的网站或数据。</span>`, { danger: true, okText: '移除节点' }).then(async (ok) => {
      if (!ok) return false;
      try { const r = await api('/fleet/nodes/delete', { method: 'POST', body: { id: n.id } }); toast(r.message || '已移除', 'ok'); await X.refreshFleetNav(); if (after) after(); return true; }
      catch (e) { toast(e.message || '移除失败', 'err'); return false; }
    });
  }
  function openNodeModal(node, fleet, after) {
    const isLocal = !!(node && node.id === 'local');
    const isEdit = !!node;
    const n = node || { id: '', name: '', kind: 'lan', host: '', panelUrl: '', remoteKey: '', desc: '', color: DEF_NODE_COLOR };
    const color = n.color || DEF_COLOR;
    const kindOptions = [['lan', '虚拟机 / 局域网设备'], ['remote', '远程面板设备（已装星港中枢）'], ['cloud', '云服务器设备']];
    const myAddrHtml = !isEdit ? `<div class="myaddr-box" id="nf-myaddr-box">
      <div class="myaddr-box-head">${ic('globe')}<div><b>我的面板地址（发给对方）</b><small>对方打开星港中枢 →「我的设备」→「添加新设备」→ 粘贴这个地址即可连接你。公网地址来自你自己配置的隧道。</small></div></div>
      <div class="myaddr-box-list" id="nf-myaddr-list"><span class="small muted">正在读取本机 / 局域网 / Tailscale / 公网地址…</span></div>
      <div class="myaddr-box-foot"><button type="button" class="btn btn-sm btn-ghost" id="nf-myaddr-refresh">${ic('refresh')}刷新地址</button><button type="button" class="btn btn-sm btn-ghost" id="nf-myaddr-help">不会配置公网？看如何配置 →</button><span class="small muted">只发给可信的人；下面还有本机互联密钥，不要一起发给陌生人。</span></div>
    </div>` : '';
    const nIps = ipsOf(n);
    const detectedHtml = (isEdit && !isLocal) ? `<div class="node-detected">
      <div class="nd-h">${ic('info')}自动识别到的机器信息 <span class="muted small">（在线探测 / 一键连接上报）</span></div>
      <div class="nd-grid">
        <div><small>机器类型（自动识别）</small><b>${esc(roleText(n))}${n.product ? ' · ' + esc(n.product) : ''}</b></div>
        <div><small>主机名</small><b>${esc(n.hostname || '尚未上报')}</b></div>
        <div><small>系统</small><b>${esc(n.os || '尚未上报')}</b></div>
        <div><small>登记的访问地址</small><b class="mono">${esc(n.host || '未填写')}</b></div>
        <div><small>面板版本</small><b>${esc(n.version || '—')}</b></div>
      </div>
      <div class="nd-ips"><small>全部 IPv4：</small>${nIps.length ? nIps.map(ip => `<span class="tag mono">${esc(ip)}</span>`).join('') : '<span class="muted small">暂无（节点离线或安装后还没上报）</span>'}</div>
      ${n.error ? `<div class="small" style="color:var(--danger);margin-top:6px">最近一次探测：${esc(n.error)}</div>` : ''}
    </div>` : '';
    const html = `<form id="nf" class="form-grid" autocomplete="off">
      <input type="hidden" id="nf-id" value="${esc(n.id || '')}">
      ${myAddrHtml}
      ${detectedHtml}
      ${isLocal ? `<input type="hidden" id="nf-kind" value="local"><div class="note info-note">${ic('info')}<div>这是运行面板的 <b>主主机</b>（自动识别为「${esc(roleText(n))}」，不是你手上的电脑）。可以给它改一个更好记的名字，例如「零号星港 · 主主机」；如果是虚拟机里运行的面板，则会自动标记为「虚拟机 · 总控」。</div></div>` : `
      <div class="field"><label>设备类型</label><select class="input" id="nf-kind">${kindOptions.map(([v, l]) => `<option value="${v}" ${n.kind === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>`}
      <div class="field"><label>设备名称 <span class="req">*</span></label><input class="input" id="nf-name" maxlength="40" value="${esc(n.name || '')}" placeholder="${isLocal ? '零号星港 · 主主机' : '例如：我的云服务器 / 办公室电脑'}" required></div>
      ${isLocal ? '' : `<div class="field"><label>主面板访问这台设备的地址 / IP（留空则用自动识别到的 IP）</label><input class="input" id="nf-host" maxlength="100" value="${esc(n.host || '')}" placeholder="192.168.1.38 或 100.x.x.x 或 vm.example.com"><div class="field-hint">这是主面板用来访问对方设备的地址；如果自动识别到的是内网/错误网卡 IP，在这里改成 Tailscale 100.x 或正确网段。</div></div>
      <div class="field"><label>对方面板地址（选填，对方发给你）</label><input class="input" id="nf-panelUrl" maxlength="200" value="${esc(n.panelUrl || '')}" placeholder="对方发来的面板地址，例如 http://192.168.10.38:8787 或他的公网 https 地址"><div class="field-hint">不知道对方地址？点上方「我的面板地址」里的复制按钮，把你这台主主机的地址发给对方；对方在他的面板「我的设备 → 添加新设备」里就能看到他的地址再发给你。</div></div>
      <div class="field"><label>对方互联密钥（选填）</label><input class="input mono" id="nf-key" maxlength="100" value="${esc(n.remoteKey || '')}" placeholder="对方的「设置 → 接入其他服务器 / 虚拟机」里复制互联密钥"><div class="small muted" style="margin-top:5px">互联密钥在对方星港中枢的「设置 → 接入其他服务器 / 虚拟机」中复制；只展示在线状态可以不填，填了会自动同步对方的应用列表。</div></div>`}
      <div class="field"><label>设备简介</label><input class="input" id="nf-desc" maxlength="160" value="${esc(n.desc || '')}" placeholder="这台设备是做什么的"></div>
      <div class="field"><label>设备主题色</label><div class="swatches" id="nf-colors">${COLORS.map(c => `<button type="button" class="swatch ${c === color ? 'active' : ''}" data-c="${c}" style="--c:${c}"></button>`).join('')}<input type="color" id="nf-color" value="${esc(color)}"></div></div>
      <div class="field"><label>本机互联密钥 <span class="muted small">（别的星港中枢接入本机时填这个）</span></label><div class="copy-row"><code class="code" id="nf-ownkey">${esc((fleet && fleet.remoteKey) || '—')}</code><button type="button" class="btn btn-sm btn-ghost" id="nf-copykey">${ic('copy')}复制</button></div></div>
    </form>`;
    const footer = [{ label: '取消', cls: 'btn-ghost' }];
    if (isEdit && !isLocal) footer.push({ label: '移除设备', cls: 'btn-danger', onClick: async () => { return await removeNodeConfirm(n, after); } });
    footer.push({ label: isEdit ? '保存设备' : '添加设备', cls: 'btn-primary', onClick: async (btn, close) => {
      const modal = btn.closest('.modal');
      const nameEl = $('#nf-name', modal);
      const name = nameEl.value.trim();
      if (!name) { setFieldError(nameEl, '请填写设备名称，例如「我的云服务器」'); nameEl.focus(); return false; }
      let panelUrl = '';
      if (!isLocal) {
        const pUrlEl = $('#nf-panelUrl', modal);
        panelUrl = pUrlEl.value.trim();
        if (panelUrl && !/^https?:\/\/[^\s]+$/i.test(panelUrl)) { setFieldError(pUrlEl, '对方面板地址需要以 http:// 或 https:// 开头'); pUrlEl.focus(); return false; }
      }
      const body = { id: $('#nf-id', modal).value || undefined, name, kind: isLocal ? 'local' : $('#nf-kind', modal).value, color: $('#nf-color', modal).value, desc: $('#nf-desc', modal).value.trim() };
      if (!isLocal) { body.host = $('#nf-host', modal).value.trim(); body.panelUrl = panelUrl; body.remoteKey = $('#nf-key', modal).value.trim(); }
      btn.setAttribute('aria-busy', '1');
      try { const r = await api('/fleet/nodes/save', { method: 'POST', body }); toast(r.message || '已保存', 'ok'); await X.refreshFleetNav(); if (after) after(); close(); }
      catch (e) { toast(e.message || '保存失败', 'err'); btn.removeAttribute('aria-busy'); return false; }
    } });
    openModal({
      title: isEdit ? ('编辑设备 · ' + (n.name || '未命名')) : '添加新设备 · ADD DEVICE',
      wide: true, html, footer,
      onMount(body, close) {
        $$('.swatch', body).forEach(b => b.addEventListener('click', () => { $$('.swatch', body).forEach(x => x.classList.remove('active')); b.classList.add('active'); $('#nf-color', body).value = b.dataset.c; }));
        $('#nf-color', body).addEventListener('input', () => $$('.swatch', body).forEach(x => x.classList.toggle('active', x.dataset.c.toLowerCase() === $('#nf-color', body).value.toLowerCase())));
        const ck = $('#nf-copykey', body); if (ck) ck.addEventListener('click', () => copyText((fleet && fleet.remoteKey) || ''));
        if (!isEdit) {
          const renderMy = (addr) => {
            const box = $('#nf-myaddr-list', body); if (!box) return;
            const items = collectMyAddresses(addr);
            if (!items.length) {
              box.innerHTML = `<div class="myaddr-empty">${ic('info')}<span>${addr && addr.error ? '读取地址失败：' + esc(addr.error) : '还没有检测到可分享的地址'}。外网访问请点下面「不会配置公网？看如何配置」。</span></div>`;
              return;
            }
            const hasPub = items.some(x => x.cls === 'pub');
            const row = (x, main) => `<div class="myaddr-row ${main ? 'is-main' : ''}"><span class="myaddr-tag ${esc(x.cls)}">${esc(x.label)}</span><code class="myaddr-url" title="${esc(x.url)}">${esc(x.url)}</code><button type="button" class="btn btn-sm ${main ? '' : 'btn-ghost'}" data-copy-url="${esc(x.url)}">${ic('copy')}复制</button></div>`;
            const first = items[0], rest = items.slice(1, 6);
            box.innerHTML = row(first, true)
              + (rest.length ? `<details class="myaddr-more"><summary><span>更多地址（含局域网 / 备用）</span><small>${rest.length} 个</small></summary><div class="myaddr-rest">${rest.map(x => row(x, false)).join('')}</div></details>` : '')
              + (hasPub ? `<div class="myaddr-hint">${ic('check')}<span>已检测到公网地址：把 https 开头的地址发给对方，对方在外面也能连你这台主主机。</span></div>` : `<div class="myaddr-hint">${ic('info')}<span>还没有检测到公网地址；外网连接请点「不会配置公网？看如何配置」按步骤配置 Tailscale / cpolar / Cloudflare。</span></div>`);
            bindMyAddressCopies(box);
          };
          const loadMy = (force) => {
            const box = $('#nf-myaddr-list', body); if (!box) return;
            box.innerHTML = '<span class="small muted">正在读取本机 / 局域网 / Tailscale / 公网地址…</span>';
            fetchMyAddresses(!!force).then(renderMy);
          };
          loadMy(false);
          const rf = $('#nf-myaddr-refresh', body); if (rf) rf.addEventListener('click', () => loadMy(true));
          const hpBtn = $('#nf-myaddr-help', body); if (hpBtn) hpBtn.addEventListener('click', () => { try { close(); } catch (_) {} location.hash = '#/onboard'; });
        }
        bindClearErrors(body);
      },
    });
  }

  // ---------- 应用编辑 / 接入弹窗 ----------
  function openAppModal(app, fleet, after) {
    const isEdit = !!app;
    const isAuto = !!(app && app.source === 'auto');
    const isRemote = !!(app && app.source === 'remote');
    if (isRemote) { toast('远程节点同步来的应用，请在对应节点自己的面板里修改', 'err'); return; }
    const a = app || { id: '', nodeId: X.state.nodeId === 'all' ? 'local' : (X.state.nodeId || 'local'), name: '', url: '', adminUrl: '', kind: 'website', icon: '', color: DEF_COLOR, desc: '', port: '', service: '' };
    const color = a.color || DEF_COLOR;
    const nodes = (fleet && fleet.nodes) || [];
    const kindOpts = [['website', '网站 / Web 应用'], ['service', '后台服务'], ['panel', '管理面板'], ['other', '其他']];
    const frontVal = isAuto ? (a.frontUrl || '') : (a.frontUrl || a.url || '');
    const adminVal = a.adminUrl || '';
    const autoFront = resolveAppUrl(a, 'front') || '保存后按服务端口自动生成';
    const autoAdmin = resolveAdminUrl(a) || '';
    const html = `<form id="af" class="form-grid" autocomplete="off">
      <input type="hidden" id="af-id" value="${esc(a.id || '')}">
      ${isAuto ? `<div class="note info-note">${ic('info')}<div>这是<b>自动发现</b>的本机服务：名称、图标、主题色、简介、前台与后台地址都可以在这里定制，不会影响服务本身。前台/后台地址留空 = 自动跟随（推荐）。</div></div>` : ''}
      <div class="grid g2 form-two">
        <div class="field"><label>应用名称 <span class="req">*</span></label><input class="input" id="af-name" maxlength="40" value="${esc(a.name || '')}" placeholder="例如：小缘总管 / 我的博客" required></div>
        <div class="field"><label>所属服务器节点</label><select class="input" id="af-node" ${isAuto ? 'disabled' : ''}>${nodes.map(n => `<option value="${esc(n.id)}" ${n.id === a.nodeId ? 'selected' : ''}>${esc(n.name)}${n.id === 'local' ? '（主控服务器）' : ''}</option>`).join('')}</select></div>
      </div>
      <div class="field"><label>${isAuto ? '前台 / 应用界面地址（选填，留空自动跟随）' : '前台 / 应用界面地址'}</label><input class="input mono" id="af-url" maxlength="300" value="${esc(frontVal)}" placeholder="${esc(isAuto ? ('自动：' + autoFront) : 'http://192.168.10.5:3001 或 https://你的域名')}"><div class="field-hint">前台就是给访客看的页面。自动发现的小缘总管在局域网/Tailscale 下会自动跟随当前访问地址；如果你用域名访问，请在这里填公网域名（例如 https://你的域名），否则容易跳到 192.168.x.x 内网地址。</div></div>
      <div class="field"><label>后台管理地址（选填）</label><input class="input mono" id="af-admin" maxlength="300" value="${esc(adminVal)}" placeholder="${esc(isAuto && autoAdmin ? ('当前自动：' + autoAdmin) : '例如 https://你的域名/admin 或 http://192.168.10.5:3001/admin')}"><div class="field-hint">填了之后，应用卡和「后台总控」会出现独立的「后台管理」按钮，前台和后台分开进入。小缘总管默认是「前台地址 + /admin」；其它后台按它自己的后台路径填写。</div></div>
      <div class="grid g2 form-two">
        <div class="field"><label>类型</label><select class="input" id="af-kind">${kindOpts.map(([v, l]) => `<option value="${v}" ${a.kind === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
        <div class="field"><label>端口（当前访问地址是 IP 时用于自动拼接）</label><input class="input" id="af-port" type="number" min="1" max="65535" value="${esc(a.port || '')}" placeholder="3001" ${isAuto ? 'disabled' : ''}></div>
      </div>
      <div class="grid g2 form-two">
        <div class="field"><label>图标字符（1–2 个字符）</label><input class="input" id="af-icon" maxlength="2" value="${esc(a.icon || '')}" placeholder="缘 / C / ★"></div>
        <div class="field"><label>关联本机 systemd 服务（选填，可一键重启）</label><input class="input mono" id="af-service" value="${esc(a.service || '')}" placeholder="cloudnest" ${isAuto ? 'disabled' : ''}></div>
      </div>
      <div class="field"><label>简介</label><input class="input" id="af-desc" maxlength="160" value="${esc(a.desc || '')}" placeholder="一句话介绍这个网站/服务"></div>
      <div class="field"><label>主题色</label><div class="swatches" id="af-colors">${COLORS.map(c => `<button type="button" class="swatch ${c === color ? 'active' : ''}" data-c="${c}" style="--c:${c}"></button>`).join('')}<input type="color" id="af-color" value="${esc(color)}"></div></div>
    </form>`;
    const footer = [{ label: '取消', cls: 'btn-ghost' }];
    if (isEdit) footer.push({ label: isAuto ? '隐藏此应用' : '删除此应用', cls: 'btn-danger', onClick: async () => {
      const ok = await confirmBox(isAuto ? '隐藏应用' : '删除应用', `确定${isAuto ? '隐藏' : '删除'} <b>${esc(a.name)}</b> 吗？${isAuto ? '隐藏后可在矩阵页点「恢复隐藏项」找回。' : '只会从星港矩阵移除这个应用入口，不会卸载服务器上的程序或删除网站数据。'}`, { danger: true, okText: isAuto ? '隐藏' : '删除' });
      if (!ok) return false;
      try { const r = await api('/fleet/apps/delete', { method: 'POST', body: { id: a.id } }); toast(r.message || (isAuto ? '已隐藏' : '已删除'), 'ok'); await X.refreshFleetNav(); if (after) after(); return true; }
      catch (e) { toast(e.message || '操作失败', 'err'); return false; }
    } });
    footer.push({ label: isEdit ? '保存定制' : '接入矩阵', cls: 'btn-primary', onClick: async (btn, close) => {
        const root = btn.closest('.modal');
        const nameEl = $('#af-name', root), urlEl = $('#af-url', root), adminEl = $('#af-admin', root), portEl = $('#af-port', root);
        const name = nameEl.value.trim();
        if (!name) { setFieldError(nameEl, '请填写应用名称，例如「小缘总管」'); nameEl.focus(); return false; }
        const front = urlEl.value.trim();
        if (front && !/^https?:\/\/[^\s]+$/i.test(front)) { setFieldError(urlEl, '前台地址需要以 http:// 或 https:// 开头'); urlEl.focus(); return false; }
        const admin = adminEl.value.trim();
        if (admin && !/^https?:\/\/[^\s]+$/i.test(admin)) { setFieldError(adminEl, '后台地址需要以 http:// 或 https:// 开头，例如 https://你的域名/admin'); adminEl.focus(); return false; }
        const port = Number(portEl.value) || 0;
        if (!isAuto && portEl.value.trim() && (port < 1 || port > 65535 || !Number.isInteger(port))) { setFieldError(portEl, '端口需要是 1–65535 之间的整数'); portEl.focus(); return false; }
        const body = { id: $('#af-id', root).value || undefined, nodeId: isAuto ? 'local' : $('#af-node', root).value, name, kind: $('#af-kind', root).value, icon: $('#af-icon', root).value.trim(), color: $('#af-color', root).value, desc: $('#af-desc', root).value.trim(), adminUrl: admin, port: isAuto ? 0 : port };
        if (isAuto) body.frontUrl = front; else { body.url = front; body.service = $('#af-service', root).value.trim(); }
        btn.setAttribute('aria-busy', '1');
        try { const r = await api('/fleet/apps/save', { method: 'POST', body }); toast(r.message || '已保存', 'ok'); await X.refreshFleetNav(); if (after) after(); close(); }
        catch (e) { toast(e.message || '保存失败', 'err'); btn.removeAttribute('aria-busy'); return false; }
      } });
    openModal({
      title: isEdit ? ('定制应用 · ' + (a.name || '')) : '接入新应用 · ADD APP',
      wide: true, html, footer,
      onMount(body) {
        $$('.swatch', body).forEach(b => b.addEventListener('click', () => { $$('.swatch', body).forEach(x => x.classList.remove('active')); b.classList.add('active'); $('#af-color', body).value = b.dataset.c; }));
        $('#af-color', body).addEventListener('input', () => $$('.swatch', body).forEach(x => x.classList.toggle('active', x.dataset.c.toLowerCase() === $('#af-color', body).value.toLowerCase())));
        bindClearErrors(body);
      },
    });
  }

  // ---------- 一键连接：输入 IP → 生成一条自动部署并接入的命令 ----------
  function openQuickConnect(fleet, after) {
    const loopback = /^(localhost|127\.|\[?::1\]?)$/i.test(location.hostname || '');
    const defBase = location.origin && location.origin !== 'null' ? location.origin : 'http://192.168.1.100:8787';
    let bodyEl = null;
    let qcTimer = null;
    let closeModal = null;
    const baselineIds = {};
    ((fleet && fleet.nodes) || []).forEach(n => { if (n && n.id) baselineIds[n.id] = 1; });
    const stopWatch = () => { if (qcTimer) { clearInterval(qcTimer); qcTimer = null; } };
    const startWatch = (root) => {
      stopWatch();
      const box = $('#qc-watch', root), txt = $('#qc-watch-text', root);
      if (box) box.hidden = false;
      const tick = async () => {
        try {
          const d = await api('/fleet');
          const n = ((d && d.nodes) || []).find(x => x && x.online && !baselineIds[x.id]);
          if (!n) return;
          stopWatch();
          if (txt) txt.textContent = '已检测到新节点「' + (n.name || n.hostname || n.id) + '」上线，正在进入星港矩阵…';
          toast('新节点已接入：' + (n.name || n.hostname || n.id) + '，正在进入主控', 'ok', 3200);
          setTimeout(() => {
            if (closeModal) closeModal(true);
            if (typeof after === 'function') { try { after(); } catch (_) {} }
            if ((location.hash || '#/matrix') === '#/matrix') location.reload();
            else location.hash = '#/matrix';
          }, 1200);
        } catch (_) {}
      };
      qcTimer = setInterval(tick, 4000);
      setTimeout(tick, 1200);
    };
    const html = `<div class="qc-wrap" id="qc-wrap">
      <div class="note info-note">${ic('info')}<div>点底部 <b>「生成一键部署命令」</b>，把生成的那一行命令复制到目标 Ubuntu 的终端执行。脚本会自动安装星港中枢、读取互联密钥、上报主机名与 IP 并回连本面板，完成后新节点会直接出现在「星港矩阵」里。目标 IP 可以留空，安装后自动识别。</div></div>
      <form id="qc-form" class="form-grid" autocomplete="off">
        <div class="grid g2 form-two">
          <div class="field"><label>目标主机 IP / 主机名（选填，留空 = 自动识别）</label><input class="input mono" id="qc-host" maxlength="100" placeholder="留空推荐；或填 192.168.10.38 / 100.x.x.x"><div class="field-hint">留空：目标机安装完成后把主机名和全部 IPv4 上报给主面板，自动登记可达 IP。如果它有多张网卡（例如 NAT 虚拟机），可手动填 Tailscale 100.x 或局域网 IP。</div></div>
          <div class="field"><label>节点名称（选填）</label><input class="input" id="qc-name" maxlength="40" placeholder="留空自动命名：新节点 · IP"></div>
        </div>
        <div class="grid g2 form-two">
          <div class="field"><label>节点类型</label><select class="input" id="qc-kind"><option value="lan">虚拟机 / 局域网服务器</option><option value="cloud">云服务器</option><option value="remote">远程面板（已装星港中枢）</option></select></div>
          <div class="field"><label>目标面板端口</label><input class="input" id="qc-port" type="number" min="1" max="65535" value="8787"><div class="field-hint">新装星港中枢监听的端口，默认 8787。</div></div>
        </div>
        <div class="grid g2 form-two">
          <div class="field"><label>主面板访问地址 <span class="req">*</span></label><input class="input mono" id="qc-base" maxlength="200" value="${esc(defBase)}" placeholder="http://192.168.1.100:8787"><div class="field-hint" id="qc-base-hint">${loopback ? '当前通过 127.0.0.1 访问，其他机器访问不到这个地址，请改成主面板的局域网 IP 或 Tailscale 地址。' : '目标机器要能用这个地址访问主面板；外网机器请填 Tailscale 地址。'}</div></div>
          <div class="field"><label>新机器登录账号</label><input class="input" id="qc-user" maxlength="32" value="admin"><div class="field-hint">仅字母、数字、下划线、点、短横线；初始密码自动随机生成并打印在对方终端里。</div></div>
        </div>
      </form>
      <div class="qc-result" id="qc-result" hidden>
        <div class="qc-result-head">${ic('check')}<span>部署命令已生成</span><span class="qc-expire" id="qc-expire"></span></div>
        <div class="qc-cmd"><code id="qc-cmd"></code><button class="btn btn-sm btn-primary" id="qc-copy" type="button">${ic('copy')}复制命令</button></div>
        <ol class="qc-steps">
          <li>点「复制命令」，粘贴到目标 Ubuntu 机器的终端，回车执行；</li>
          <li>等待 1–3 分钟，脚本会自动安装星港中枢、读取互联密钥、识别主机名与 IP 并回连本面板；</li>
          <li>回到「星港矩阵」点「刷新」，新节点就会出现并显示机器名与 IP；点击节点卡即可切换管理。</li>
        </ol>
        <div class="qc-waiting" id="qc-watch" hidden><span class="spinner"></span><span id="qc-watch-text">正在等待新节点上线，接入成功后会自动进入星港矩阵…</span></div>
        <div class="small muted">留空 IP 时由目标机自动上报 IP；如果自动选到的 IP 主面板访问不到，可以在节点卡点齿轮，把地址改成 Tailscale 100.x 或正确的局域网 IP。</div>
        <div class="small muted">提示：如果目标机器访问不了 <code id="qc-main-show"></code>，请改成内网或 Tailscale 地址后重新生成命令。连接码 2 小时内有效，可重复生成。</div>
      </div>
    </div>`;
    openModal({
      title: '一键连接新设备 · QUICK CONNECT',
      wide: true, html,
      footer: [
        { label: '关闭', cls: 'btn-ghost' },
        { label: '生成一键部署命令', cls: 'btn-primary', onClick: async (btn) => {
          const root = bodyEl || btn.closest('.modal');
          const hostEl = $('#qc-host', root), baseEl = $('#qc-base', root), portEl = $('#qc-port', root), userEl = $('#qc-user', root);
          let ok = true;
          const host = hostEl.value.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
          if (host && !/^[A-Za-z0-9._:-]+$/.test(host)) { setFieldError(hostEl, '只填 IP 或主机名，不要带端口、路径或空格；留空则自动识别'); ok = false; }
          const base = baseEl.value.trim().replace(/\/+$/, '');
          if (!/^https?:\/\/[^\s/]+$/i.test(base)) { setFieldError(baseEl, '主面板访问地址需要是 http:// 或 https:// 开头，例如 http://192.168.1.100:8787'); ok = false; }
          const port = Number(portEl.value);
          if (!Number.isInteger(port) || port < 1 || port > 65535) { setFieldError(portEl, '端口需要是 1–65535 的整数'); ok = false; }
          const username = userEl.value.trim() || 'admin';
          if (!/^[A-Za-z0-9_.-]{1,32}$/.test(username)) { setFieldError(userEl, '账号只能包含字母、数字、下划线、点和短横线'); ok = false; }
          if (!ok) return false;
          btn.setAttribute('aria-busy', '1');
          try {
            const r = await api('/fleet/join/create', { method: 'POST', body: { host, name: $('#qc-name', root).value.trim(), kind: $('#qc-kind', root).value, port, panelBase: base, username } });
            $('#qc-result', root).hidden = false;
            $('#qc-cmd', root).textContent = r.command || '';
            $('#qc-expire', root).textContent = '2 小时内有效';
            $('#qc-main-show', root).textContent = r.panelBase || base;
            $('#qc-copy', root).onclick = () => copyText(r.command || '');
            btn.textContent = '重新生成命令';
            const res = $('#qc-result', root);
            if (res && res.scrollIntoView) res.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            startWatch(root);
            toast('一键部署命令已生成，点「复制命令」即可；新节点上线后会自动进入主控', 'ok');
          } catch (e) {
            toast(e.message || '生成命令失败，请稍后再试', 'err');
          } finally { btn.removeAttribute('aria-busy'); }
          return false;
        } },
      ],
      onClose() { stopWatch(); },
      onMount(body, close) {
        bodyEl = body;
        closeModal = close;
        bindClearErrors(body);
        const hostEl = $('#qc-host', body); if (hostEl) setTimeout(() => hostEl.focus(), 60);
      },
    });
  }

  // ---------- 后台总控（所有应用后台管理入口集中切换） ----------
  PAGES.adminhub = async function (el) {
    const d = await api('/fleet');
    lastFleet = d; X.state.fleet = d;
    const apps = d.apps || [];
    const admins = apps.filter(a => resolveAdminUrl(a));
    const fronts = apps.filter(a => resolveAppUrl(a, 'front'));
    const reload = () => window.dispatchEvent(new HashChangeEvent('hashchange'));
    let q = '';
    el.innerHTML = `<div class="stack adminhub-page">
      <section class="hub-hero">
        <div class="hub-hero-main">
          <div class="hero-eyebrow"><span class="live-dot"></span>ADMIN HUB // 后台总控</div>
          <h2>所有网站后台，一处进入，来回切换</h2>
          <p>前台是给访客看的页面，后台是你管理网站的地方。这里集中列出每个应用的「进入前台」和「进入后台管理」按钮，浏览器新标签打开后可以随时切回本页再开另一个。</p>
          <div class="hero-stats">
            <div><b>${apps.length}</b><small>全部应用</small></div>
            <div><b>${admins.length}</b><small>已配置后台</small></div>
            <div><b>${fronts.length}</b><small>可进入前台</small></div>
          </div>
        </div>
        <div class="hub-jump-wrap field">
          <label>快速打开一个后台</label>
          <select class="input" id="hub-jump">
            <option value="">选择要打开的后台管理…</option>
            ${admins.map(a => `<option value="${esc(resolveAdminUrl(a))}">${esc(a.name)} — ${esc(resolveAdminUrl(a))}</option>`).join('')}
          </select>
          <div class="field-hint">选中后会在新标签页打开对应后台；没找到你的后台？在下面点「配置后台地址」填写即可。</div>
        </div>
      </section>
      <div class="hub-toolbar">
        <div class="matrix-search">${svg('search')}<input id="hub-search" placeholder="搜索应用 / 后台地址…" aria-label="搜索应用"></div>
        <span class="muted small" id="hub-count"></span>
      </div>
      <section id="hub-list" class="hub-grid"></section>
      <div class="note">${ic('info')}<div>小缘总管后台默认是「前台地址 + /admin」，已经自动识别；其它应用如果没配置后台，点卡片上的「配置后台地址」填写（例如 <code>https://你的域名/admin</code>）。这里只是统一入口，不会代替各后台自己的登录。</div></div>
    </div>`;

    const listEl = $('#hub-list', el), countEl = $('#hub-count', el);
    function render() {
      const qq = q.trim().toLowerCase();
      const list = apps.filter(a => !qq || ((a.name || '') + ' ' + (a.desc || '') + ' ' + nodeName(a.nodeId) + ' ' + resolveAppUrl(a, 'front') + ' ' + resolveAdminUrl(a)).toLowerCase().includes(qq));
      countEl.textContent = `显示 ${list.length} / ${apps.length} 个应用 · 已配置后台 ${admins.length} 个`;
      if (!list.length) { listEl.innerHTML = '<div class="empty"><div class="big">' + svg('key') + '</div><div>没有匹配的应用</div></div>'; return; }
      listEl.innerHTML = list.map(a => {
        const front = resolveAppUrl(a, 'front'), admin = resolveAdminUrl(a);
        const st = normalizeStatus(a.status);
        return `<article class="hub-card ${admin ? 'has-admin' : 'no-admin'} ${st}" data-hub-id="${esc(a.id)}" style="--ac:${esc(a.color || DEF_COLOR)}">
          <div class="hub-top">
            <span class="app-glyph">${a.icon ? esc(a.icon) : '◆'}</span>
            <div class="hub-head"><h3>${esc(a.name)}</h3><small>${esc(a.kindLabel || '应用')} · ${esc(nodeName(a.nodeId))}</small></div>
            ${statusPill(a.status)}
          </div>
          <p class="app-desc">${esc(a.desc || '还没有填写简介')}</p>
          <div class="hub-urls">
            <div class="hub-url"><small>前台 / 应用界面</small><span class="mono">${esc(front || '未配置前台地址')}</span></div>
            <div class="hub-url admin"><small>后台管理</small><span class="mono">${esc(admin || '尚未配置后台地址')}</span></div>
          </div>
          <div class="hub-actions">
            ${front ? `<a class="btn btn-sm" href="${esc(front)}" target="_blank" rel="noopener">${ic('external')}进入前台</a>` : ''}
            ${admin ? `<a class="btn btn-primary btn-sm hub-admin-open" href="${esc(admin)}" target="_blank" rel="noopener">${ic('key')}进入后台管理</a>` : ''}
            ${!admin && a.source !== 'remote' ? `<button type="button" class="btn btn-sm btn-ghost hub-edit-admin">${ic('plus')}配置后台地址</button>` : ''}
            ${!admin && a.source === 'remote' ? `<span class="small muted">请到对方节点的面板里填写后台地址</span>` : ''}
          </div>
        </article>`;
      }).join('');
    }
    const searchEl = $('#hub-search', el);
    searchEl.addEventListener('input', () => { q = searchEl.value || ''; render(); });
    listEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.hub-edit-admin'); if (!btn) return;
      const card = btn.closest('[data-hub-id]'); const app = apps.find(a => a.id === card.dataset.hubId); if (!app) return;
      openAppModal(app, d, reload);
    });
    const jump = $('#hub-jump', el);
    jump.addEventListener('change', () => { const u = jump.value; if (!u) return; window.open(u, '_blank', 'noopener'); jump.value = ''; });
    render();
  };

  // ---------- 我的面板地址（自动汇总局域网 / Tailscale / 公网，复制发给其他设备） ----------
  let _myAddrCache = null, _myAddrAt = 0;
  function currentOriginSafe() { try { return /^https?:$/.test(location.protocol) ? location.origin : ''; } catch (_) { return ''; } }
  function looksPublicUrl(u) {
    try {
      const x = new URL(u); if (x.protocol !== 'https:') return false;
      const h = String(x.hostname || '').toLowerCase();
      if (!h || h === 'localhost' || !h.includes('.')) return false;
      if (/^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(h)) return false;
      return true;
    } catch (_) { return false; }
  }
  function collectMyAddresses(d) {
    const out = [], seen = new Set();
    const add = (label, url, cls) => {
      const u = String(url || '').trim().replace(/\/+$/, '');
      if (!/^https?:\/\/[^\s]+$/i.test(u) || seen.has(u)) return;
      seen.add(u); out.push({ label, url: u, cls: cls || '' });
    };
    const cur = currentOriginSafe();
    if (cur && looksPublicUrl(cur)) add('当前公网地址', cur, 'pub');
    if (d && d.ok) {
      (d.public || []).forEach(x => add(x.label || '公网地址', x.url || x, 'pub'));
      (d.tailscale || []).forEach(u => add('Tailscale 私有星链', u, 'ts'));
      (d.lan || []).forEach(u => add('局域网 · 同一 Wi-Fi', u, 'lan'));
    }
    if (cur && !seen.has(cur.replace(/\/+$/, ''))) {
      const loop = /^(localhost|127\.|\[?::1\]?)$/i.test(location.hostname || '');
      if (!loop) add('当前访问地址', cur, 'cur');
    }
    return out;
  }
  async function fetchMyAddresses(force) {
    if (!force && _myAddrCache && Date.now() - _myAddrAt < 15000) return _myAddrCache;
    try { const d = await api('/fleet/self-urls'); _myAddrCache = d; _myAddrAt = Date.now(); return d; }
    catch (e) { return { ok: false, error: e.message || '读取地址失败' }; }
  }
  function bindMyAddressCopies(root) {
    if (!root) return;
    $$('[data-copy-url]', root).forEach(b => b.addEventListener('click', (ev) => { ev.preventDefault(); copyText(b.dataset.copyUrl || ''); }));
  }
  function renderMyAddressHome(root, d) {
    if (!root) return;
    const items = collectMyAddresses(d);
    const pub = items.some(x => x.cls === 'pub');
    if (!items.length) {
      root.innerHTML = `<div class="myaddr-empty">${ic('info')}<span>${d && d.error ? '读取地址失败：' + esc(d.error) : '还没有检测到可分享的面板地址'}。请点下方「远程访问部署」自己配置 Tailscale / cpolar / Cloudflare，或确认面板能用局域网打开。</span></div>`;
      return;
    }
    const first = items[0], rest = items.slice(1, 6);
    const line = (x, main) => `<div class="myaddr-line ${main ? 'is-main myaddr-primary' : ''}"><span class="myaddr-tag ${esc(x.cls)}">${esc(x.label)}</span><code class="myaddr-url" title="${esc(x.url)}">${esc(x.url)}</code><button type="button" class="btn btn-sm ${main ? '' : 'btn-ghost'}" data-copy-url="${esc(x.url)}">${ic('copy')}复制</button></div>`;
    root.innerHTML = line(first, true)
      + (rest.length ? `<details class="myaddr-more"><summary><span>更多地址（含局域网 / 备用）</span><small>${rest.length} 个</small></summary><div class="myaddr-rest">${rest.map(x => line(x, false)).join('')}</div></details>` : '')
      + `<div class="myaddr-hint">${pub ? `${ic('check')}已检测到公网地址，复制后发给其他设备；对方在「添加新设备」里粘贴即可。` : `${ic('info')}还没有检测到公网地址：需要外网访问请点下方「远程访问部署」自己配置 Tailscale / cpolar / Cloudflare。`}</div>`;
    bindMyAddressCopies(root);
  }

  // ---------- 星港矩阵页面 ----------
  PAGES.matrix = async function (el) {
    const d = await api('/fleet');
    lastFleet = d; X.state.fleet = d;
    // 如果上次选中的节点已经被删，回退到主节点
    if (X.state.nodeId !== 'all' && !d.nodes.some(n => n.id === X.state.nodeId)) X.state.nodeId = 'local';
    X.updateNodeUI(d);

    const activeId = X.state.nodeId || 'local';
    const nodeTabs = d.nodes.map(n => {
      const st = normalizeStatus(n.status);
      const ips = ipsOf(n).filter(ip => !/^127\./.test(ip));
      const sub = [n.hostname || '', (ips[0] || n.host || '')].filter(Boolean).join(' · ') || (n.kind === 'local' ? '主控服务器' : '服务器节点');
      const tip = [n.name, n.os || '', n.desc || '', '主机名：' + (n.hostname || '-'), 'IP：' + (ips.join(', ') || n.host || '-')].filter(Boolean).join(' · ');
      return `<button type="button" class="node-card ${n.id === activeId ? 'active' : ''} ${st}" data-node="${esc(n.id)}" data-tilt style="--nc:${esc(n.color || DEF_COLOR)}" title="${esc(tip)}">
        <span class="nc-top">
          <span class="nc-orb">${n.id === 'local' ? ic('home') : ic('server')}</span>
          <span class="nc-main"><span class="nc-name"><span class="nc-title">${esc(n.name)}</span>${roleBadge(n)}</span><small class="nc-sub">${esc(sub)}</small></span>
        </span>
        <span class="nc-foot">
          <span class="nc-status ${st}"><span class="status-dot ${st}"></span>${esc(statusLabel(st))}</span>
          <span class="nc-count">${n.onlineCount || 0}/${n.appCount || 0} 应用在线</span>
          <span class="nc-edit" data-edit-node="${esc(n.id)}" role="button" tabindex="0" title="编辑节点" aria-label="编辑节点 ${esc(n.name)}">${ic('gear')}</span>
          ${n.id !== 'local' ? `<span class="nc-del" data-del-node="${esc(n.id)}" role="button" tabindex="0" title="从矩阵移除节点（不卸载软件）" aria-label="移除节点 ${esc(n.name)}">${ic('trash')}移除</span>` : ''}
        </span>
      </button>`;
    }).join('');
    const allTab = `<button type="button" class="node-card node-all ${activeId === 'all' ? 'active' : ''}" data-node="all" data-tilt style="--nc:#ffbf8a">
      <span class="nc-top"><span class="nc-orb">${ic('orbit')}</span><span class="nc-main"><span class="nc-name">全部节点</span><small>全部设备 · 所有服务器</small></span></span>
      <span class="nc-foot"><span class="nc-status online"><span class="status-dot online"></span>${d.counts.nodes} 个节点</span><span class="nc-count">${d.counts.online}/${d.counts.apps} 应用在线</span></span>
    </button>`;
    const ipBoard = `<details class="node-ip-board">
      <summary>${ic('info')}<b>机器名与 IP 对照表</b><span class="muted small">哪台机子是哪台、IP 是多少，展开查看</span><span class="ipb-toggle"></span></summary>
      <div class="ip-board-grid">
        ${d.nodes.map(n => {
          const ips = ipsOf(n).filter(ip => !/^127\./.test(ip));
          return `<div class="ipb-row ${normalizeStatus(n.status)}">
            <div class="ipb-name"><b>${esc(n.name)}</b><small>${esc(roleText(n))}${n.id === 'local' ? ' · 总控' : ''} · ${esc(n.os || '服务器节点')}${n.desc ? ' · ' + esc(n.desc) : ''}</small></div>
            <div class="ipb-meta"><span class="muted">主机名</span><code>${esc(n.hostname || '未上报')}</code></div>
            <div class="ipb-ips"><span class="muted">IP</span>${ips.length ? ips.map(ip => `<code class="tag mono">${esc(ip)}</code>`).join('') : `<code>${esc(n.host || '未填')}</code>`}</div>
            <div class="ipb-state">${statusPill(n.status)}</div>
          </div>`;
        }).join('')}
      </div>
      <div class="small muted ipb-tip">新机器用「一键连接新设备」接入时，目标 IP 可以留空；装好后面板会自动拿到它的主机名和全部 IP。</div>
    </details>`;

    // 公测版 1.2.2：已接入的手机置顶铺满显示 + 完整配置；手机上线 / 离线实时刷新
    const phones = Array.isArray(d.phones) ? d.phones : [];
    const netLabel = (n) => n === 'wifi' ? 'Wi-Fi' : (n === 'cellular' ? '移动数据' : (n === 'ethernet' ? '有线网络' : (n || '')));
    const phoneSpecRows = (p) => {
      const ips = [...new Set([p.ip, ...(p.localIps || [])].map(x => String(x || '').trim()).filter(Boolean))];
      const mem = p.memTotal ? `${fmtBytes(p.memTotal)}${p.memAvail ? '（可用 ' + fmtBytes(p.memAvail) + '）' : ''}` : '';
      const sto = p.storageTotal ? `${fmtBytes(p.storageTotal)}${p.storageFree ? '（剩余 ' + fmtBytes(p.storageFree) + '）' : ''}` : '';
      const bat = p.batteryLevel != null ? `${p.batteryLevel}%${p.batteryCharging ? ' · 充电中' : ''}` : '';
      const scr = (p.screenWidth && p.screenHeight) ? `${p.screenWidth}×${p.screenHeight}` : '';
      const sys = [p.android, p.sdk ? `API ${p.sdk}` : ''].filter(Boolean).join(' · ');
      const rows = [
        ['品牌', p.brand], ['型号', p.model], ['系统', sys], ['APP 版本', p.appVersion],
        ['局域网 IP', ips.join(' / ')], ['电量', bat], ['网络', netLabel(p.network)],
        ['运行内存', mem], ['存储空间', sto], ['屏幕分辨率', scr],
        ['首次接入', p.firstSeenAt ? (fmtDate(p.firstSeenAt) + ' ' + fmtTime(p.firstSeenAt)) : ''],
        ['最近上报', p.lastSeenAt ? fmtTime(p.lastSeenAt) : ''],
        ['上报次数', p.reports != null ? String(p.reports) + ' 次' : ''],
        ['接入面板', p.hostUrl], ['登录账号', p.userName],
      ];
      return rows.filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '');
    };
    const phonesHtml = `<div class="hhp-phones ${phones.length ? 'has-phones' : ''}" id="hhp-phones" aria-label="已接入的手机">
      <div class="hhp-phones-head">
        <span class="hhp-phones-title">${ic('phone')}<b>已接入的手机</b>${phones.length ? `<em>${phones.filter(p => p.online).length}/${phones.length} 在线</em>` : ''}</span>
        <small>手机装公测版 1.2.2 APK 并登录主控后自动上报；一上线电脑立刻提醒，关闭约 30 秒显示离线；只上报型号、系统、内存存储、屏幕、电量与局域网 IP</small>
      </div>
      ${phones.length ? `<div class="hhp-phone-grid">${phones.map(p => {
        const specs = phoneSpecRows(p);
        return `<div class="hhp-phone ${p.online ? 'is-on' : 'is-off'}" data-phone-card="${esc(p.id)}">
          <div class="hhp-phone-top">
            <span class="hhp-phone-orb">${ic('phone')}</span>
            <div class="hhp-phone-name"><b>${esc(p.name || p.model || 'Android 手机')}</b>
              ${p.name && p.model && p.model !== p.name ? `<small>${esc(p.model)}</small>` : ''}</div>
            <span class="hhp-state ${p.online ? 'on' : 'off'}"><i></i>${p.online ? '在线' : '离线'}</span>
            <button type="button" class="hhp-phone-del" data-phone-remove="${esc(p.id)}" title="移除这台手机的接入记录" aria-label="移除手机 ${esc(p.name || p.model || '')}">${ic('trash')}移除</button>
          </div>
          <div class="hhp-phone-specs">
            ${specs.map(([k, v]) => {
              const oldApp = k === 'APP 版本' && p.appVersion && d.version && p.appVersion !== d.version;
              const text = String(oldApp ? `${String(v).replace(/^公测版\s*/, '')}（旧版）` : v);
              const isAddr = /IP|接入面板/.test(k);
              const tip = oldApp ? `手机上报的是旧版 ${p.appVersion}；在手机上安装公测版 1.2.2 APK 并打开一次后会自动更新为 ${d.version}` : text;
              return `<div class="hhp-pspec${oldApp ? ' is-old' : ''}"><span>${esc(k)}</span><b class="${isAddr ? 'mono' : ''}" title="${esc(tip)}">${esc(text)}</b></div>`;
            }).join('')}
          </div>
        </div>`;
      }).join('')}</div>` : `<div class="hhp-phone-empty">${ic('info')}<div>还没有手机上报。给手机装「星港中枢 公测版 1.2.2」APK → 添加这台主机的面板地址 → 登录并进入主控，手机型号、IP、内存、存储、屏幕、电量会自动出现在这里；手机一上线电脑立刻提醒，关闭约 30 秒后显示离线。</div></div>`}
    </div>`;

    const phoneOnline = phones.filter(p => p.online).length;
    el.innerHTML = `<div class="stack matrix-page">
      <section class="home-hhp" id="home-host-pick" aria-label="我的设备">
        <div class="hhp-head">
          <div class="hhp-title"><span class="hhp-ic">${ic('server')}</span><div><b>我的设备</b><small>本机主主机 + 其他设备，点一下切换主控节点；设备卡片右侧可「移除」（不卸载软件）；手机接入后自动显示在上方</small></div></div>
          <span class="hhp-now">${phones.length ? `<span class="hhp-phone-badge">${ic('phone')}${phoneOnline}/${phones.length} 台手机在线</span>` : ''}当前查看：<b>${esc(activeId === 'all' ? '全部设备' : (nodeOf(d, activeId) ? nodeOf(d, activeId).name : '全部设备'))}</b>${activeId === 'all' ? '' : (nodeOf(d, activeId) && nodeOf(d, activeId).status === 'online' ? '<span class="hhp-state on"><i></i>在线</span>' : '<span class="hhp-state off"><i></i>离线</span>')}</span>
        </div>
        ${phonesHtml}
        <div class="hhp-grid">
          ${d.nodes.map(n => {
            const on = n.id === activeId, online = n.status === 'online';
            const ips = (n.ips || []).map(x => x.ip || x).filter(Boolean);
            const ip = n.id === 'local' ? (n.host || (ips[0] || '127.0.0.1')) : ((n.host || ips[0] || '')).replace(/^https?:\/\//, '').replace(/\/$/, '');
            const role = n.id === 'local' ? '主主机' : (n.role === 'vm' ? '虚拟机' : '设备');
            return `<div class="hhp-node-wrap ${on ? 'active' : ''} ${online ? 'is-on' : 'is-off'}${n.id !== 'local' ? ' has-del' : ''}">
              <button type="button" class="hhp-node ${on ? 'active' : ''} ${online ? 'is-on' : 'is-off'}" data-hhp-node="${esc(n.id)}" draggable="false">
                <span class="hhp-orb"><i></i></span>
                <span class="hhp-node-main"><b>${esc(n.name || role)}</b><small>${esc(role)}${ip ? ' · ' + esc(ip) : ''} · ${online ? '在线' : '离线（已关机或不可达）'}</small></span>
                <span class="hhp-node-end">${on ? `<span class="hhp-cur">${ic('check')}当前</span>` : `<span class="hhp-go">${ic('chevronRight')}</span>`}</span>
              </button>
              ${n.id !== 'local' ? `<button type="button" class="hhp-node-del" data-hhp-del="${esc(n.id)}" title="从我的设备移除 ${esc(n.name || '')}（不卸载软件）" aria-label="移除设备 ${esc(n.name || '')}">${ic('trash')}移除</button>` : ''}
            </div>`;
          }).join('')}
          <button type="button" class="hhp-node hhp-add" id="hhp-add-node" draggable="false"><span class="hhp-add-ic">${ic('plus')}</span><span class="hhp-node-main"><b>添加新设备</b><small>看我的面板地址发给对方，或填地址 / 一键连接</small></span></button>
        </div>
        <div class="hhp-myaddr" id="hhp-myaddr">
          <div class="hhp-myaddr-head"><span class="hhp-myaddr-title">${ic('globe')}<b>我的面板地址</b><small>复制发给其他设备，对方在「添加新设备」里粘贴</small></span><span class="hhp-myaddr-role">本机主主机</span></div>
          <div class="hhp-myaddr-body" id="hhp-myaddr-body"><span class="small muted">正在检测本机 / Tailscale / 公网地址…</span></div>
        </div>
        <div class="hhp-acts">
          <button type="button" class="btn btn-primary btn-sm" id="hhp-enter">${ic('orbit')}进入主控</button>
          <button type="button" class="btn btn-primary btn-sm" id="hhp-auto">${ic('refresh')}一键自动部署</button>
          <button type="button" class="btn btn-sm" id="hhp-config">${ic('gear')}管理设备</button>
          <a class="btn btn-sm" href="#/onboard">${ic('globe')}远程访问部署</a>
        </div>
        <p class="hhp-tip">${ic('info')}「一键自动部署」会扫描所选设备并部署应用访问网关；「远程访问部署」进入新服务器与 cpolar / Cloudflare / Tailscale / 已有个人域名一键部署向导。<button type="button" class="hhp-help-link" id="hhp-remote-help">不会配置外网？看如何配置 →</button></p>
      </section>

      <section class="onboard-dock" aria-label="已部署服务器总控与未部署服务器一键部署">
        <button type="button" class="od-zone od-deployed" id="od-deployed-jump">
          <span class="od-badge">${ic('orbit')}已有服务器 · 已部署完成</span>
          <b>总控台：${d.counts.nodes} 台服务器已接入，${d.counts.online}/${d.counts.apps} 应用在线</b>
          <small>主机与虚拟机卡片在下方，点节点切换服务器；矩阵继续统管所有网站与应用 · 点击跳到节点总控 ↓</small>
        </button>
        <a class="od-zone od-new" href="#/onboard">
          <span class="od-badge">${ic('plus')}未有服务器 · 未部署服务器</span>
          <b>一键部署向导：新机器接入 + cpolar / Cloudflare / Tailscale 隧道 / 已有个人域名</b>
          <small>先看分步教学提示，再点一键部署；哪一步失败会把报错和修正方法直接列出来 →</small>
        </a>
      </section>

      <section class="matrix-hero">
        <div class="hero-orbit" aria-hidden="true"><i></i><i></i><i></i></div>
        <div class="hero-main">
          <div class="hero-eyebrow"><span class="live-dot"></span>STELLAR PORT · 多设备管理</div>
          <h2>我的服务器、网站和应用</h2>
          <p>节点卡显示每台机器的主机名和 IP，点一下就能切换；应用卡可以分别进入前台和后台管理，也能配置后台地址、复制地址或重启服务。</p>
          <div class="hero-stats">
            <div><b>${d.counts.nodes}</b><small>接入节点</small></div>
            <div><b>${d.counts.apps}</b><small>接入应用</small></div>
            <div><b>${d.counts.online}</b><small>在线</small></div>
            <div><b>${esc(String(d.host.hostname || '—'))}</b><small>总控 · ${esc(d.host.roleLabel || '物理主机')}</small></div>
          </div>
        </div>
        <div class="hero-act">
          <button type="button" class="btn btn-primary btn-sm" id="mx-quick-connect" data-magnetic>${ic('terminal')}一键连接新设备</button>
          <button type="button" class="btn btn-sm" id="mx-add-node">${ic('plus')}手动添加设备</button>
          <button type="button" class="btn btn-sm" id="mx-add-app">${ic('plus')}接入应用</button>
          <button type="button" class="btn btn-primary btn-sm" id="mx-deploy" data-magnetic>${ic('layers')}一键部署所选节点</button>
          <a class="btn btn-sm" href="#/access">${ic('globe')}访问与部署</a>
          <a class="btn btn-sm" href="#/adminhub">${ic('key')}后台总控</a>
        </div>
      </section>

      <section class="node-strip" id="mx-node-strip" aria-label="服务器节点">
        ${allTab}${nodeTabs}
        <button type="button" class="node-card node-add" id="mx-add-node-2" data-tilt><span class="nc-top"><span class="nc-orb">${ic('terminal')}</span><span class="nc-main"><span class="nc-name">一键连接新设备</span><small>IP 可留空，自动识别机器名/IP</small></span></span><span class="nc-foot"><span class="nc-status"><span class="status-dot"></span>自动装好并接入</span></span></button>
      </section>

      ${ipBoard}

      <section class="matrix-toolbar">
        <div class="mt-left"><span class="mt-title">${ic('nodes')}应用矩阵</span><span class="mt-count" id="mx-count"></span></div>
        <div class="mt-right">
          <div class="matrix-search">${svg('search')}<input id="mx-search" placeholder="搜索应用 / 端口 / 描述 / 后台地址…" aria-label="搜索应用"></div>
          <div class="filter-chips" id="mx-chips">
            <button type="button" class="chip active" data-kind="all">全部</button>
            <button type="button" class="chip" data-kind="website">网站</button>
            <button type="button" class="chip" data-kind="service">服务</button>
            <button type="button" class="chip" data-kind="panel">面板</button>
          </div>
          <button type="button" class="btn btn-sm btn-ghost" id="mx-reset-hidden" title="恢复被隐藏的自动发现应用">${ic('refresh')}恢复隐藏项</button>
        </div>
      </section>
      <section id="mx-apps" class="app-grid"></section>

      <details class="mx-clean-guide">
        <summary>${ic('trash')}<b>怎么删除节点 / 应用？彻底卸载命令在这里</b><span class="muted small">只移除入口，或卸载服务器软件</span></summary>
        <div class="mx-clean-body">
          <div class="mx-clean-row"><div><b>1. 只从矩阵移除节点</b><p>点节点卡右下角的 <span class="inline-ic">${ic('trash')}</span> 垃圾桶图标（或点齿轮进入编辑再选「移除节点」）。只删除主面板里的这条节点记录和手动应用，<b>不会卸载那台机器的星港中枢，也不会删除网站数据</b>。</p></div></div>
          <div class="mx-clean-row"><div><b>2. 删除 / 隐藏应用卡片</b><p>手动接入的应用点卡片上的「删除」；自动发现的应用点「隐藏」（之后可点上方「恢复隐藏项」找回）。也可以点「定制」进入弹窗，在底部点「删除此应用 / 隐藏此应用」。</p></div></div>
          <div class="mx-clean-row"><div><b>3. 在服务器上彻底卸载星港中枢（保留其他网站和数据）</b><p>SSH 登录要卸载的那台 Ubuntu，执行下面这条命令；虚拟机也执行同一条。卸载完成后回到矩阵把对应节点移除即可。</p>
            <div class="copy-row"><code class="code">sudo bash /opt/xy-panel/deploy/uninstall.sh --yes --purge</code><button type="button" class="btn btn-sm" data-copy-cmd="sudo bash /opt/xy-panel/deploy/uninstall.sh --yes --purge">${ic('copy')}复制命令</button></div>
            <p class="small muted">只会停止并移除星港中枢（以及虚拟机上的星港反向隧道服务），不会动 Nginx 站点、小缘总管、数据库或其他应用；<code>--purge</code> 会删除面板自己的 /opt/xy-panel 数据，执行前建议先备份 <code>/opt/xy-panel/data</code>。</p></div></div>
        </div>
      </details>
    </div>`;

    const appWrap = $('#mx-apps', el), search = $('#mx-search', el), countEl = $('#mx-count', el);
    let kind = 'all';
    function renderApps() {
      const q = (search.value || '').trim().toLowerCase();
      const list = d.apps.filter(a => {
        if (activeId !== 'all' && a.nodeId !== activeId) return false;
        if (kind !== 'all' && a.kind !== kind) return false;
        if (q && !((a.name || '') + ' ' + (a.desc || '') + ' ' + (a.service || '') + ' ' + (a.port || '') + ' ' + nodeName(a.nodeId) + ' ' + resolveAppUrl(a, 'front') + ' ' + resolveAdminUrl(a)).toLowerCase().includes(q)) return false;
        return true;
      });
      countEl.textContent = `显示 ${list.length} / ${d.apps.length} 个应用`;
      if (!list.length) {
        const node = activeId === 'all' ? null : nodeOf(d, activeId);
        appWrap.innerHTML = `<div class="empty matrix-empty"><div class="big">${svg('orbit')}</div><div><b>${node ? esc(node.name) + ' 还没有接入应用' : '还没有匹配的应用'}</b><br><span class="muted">${node && node.id !== 'local' ? '给这台节点装上星港中枢并填对方面板地址即可自动同步；也可以先手动添加它的网站地址。' : '换个关键词，或点击右上角「接入应用」。'}</span></div><div class="mt12"><button type="button" class="btn btn-primary btn-sm" id="mx-empty-add">${ic('plus')}接入应用</button></div></div>`;
        const ea = $('#mx-empty-add', appWrap); if (ea) ea.addEventListener('click', () => openAppModal(null, d, reloadMatrix));
        return;
      }
      appWrap.innerHTML = list.map((a, i) => renderAppCard(a, i)).join('');
      if (window.XY_FX) window.XY_FX.refresh({ starfield: false });
    }
    function renderAppCard(a, idx) {
      const url = resolveAppUrl(a, 'front');
      const admin = resolveAdminUrl(a);
      const st = normalizeStatus(a.status);
      const glyph = a.icon ? esc(a.icon) : '◆';
      const latency = (st === 'online' && a.latencyMs) ? `<span class="tag">${a.latencyMs} ms</span>` : '';
      return `<article class="app-card ${st}" data-tilt data-app-id="${esc(a.id)}" style="--i:${Math.min(idx, 12)};--ac:${esc(a.color || DEF_COLOR)}">
        <div class="app-glow" aria-hidden="true"></div>
        <div class="app-top">
          <span class="app-glyph">${glyph}</span>
          <div class="app-head"><h3>${esc(a.name)}</h3><small>${esc(a.kindLabel || '应用')} · ${esc(nodeName(a.nodeId))}</small></div>
          ${statusPill(a.status)}
        </div>
        <p class="app-desc">${esc(a.desc || '还没有填写简介')}</p>
        <div class="app-tags">
          ${a.port ? `<span class="tag">PORT ${esc(String(a.port))}</span>` : ''}
          ${a.service ? `<span class="tag">${esc(a.service)}</span>` : ''}
          ${admin ? `<span class="tag tag-admin">后台 ${esc((() => { try { return new URL(admin).pathname || '/'; } catch (_) { return ''; } })())}</span>` : ''}
          ${latency}
          ${a.source === 'remote' ? '<span class="tag tag-remote">REMOTE</span>' : ''}
          ${a.deployed ? '<span class="tag tag-gw">已部署 · 本机可达</span>' : ''}
          ${a.overridden ? '<span class="tag tag-custom">已定制</span>' : ''}
          ${a.source === 'manual' ? '<span class="tag tag-custom">手动接入</span>' : ''}
        </div>
        <div class="app-url mono" title="前台 / 应用界面地址">${ic('external')}<span>${esc(url || '未配置前台地址')}</span></div>
        ${admin ? `<div class="app-url admin mono" title="后台管理地址">${ic('key')}<span>${esc(admin)}</span></div>` : ''}
        <div class="app-actions">
          ${url ? `<a class="btn btn-primary btn-sm app-open" href="${esc(url)}" target="_blank" rel="noopener">${ic('external')}进入前台</a>` : `<button type="button" class="btn btn-sm app-open" disabled>仅服务</button>`}
          ${admin ? `<a class="btn btn-sm btn-admin" href="${esc(admin)}" target="_blank" rel="noopener">${ic('key')}后台管理</a>` : (a.source !== 'remote' ? `<button type="button" class="btn btn-sm btn-ghost app-edit-admin">${ic('plus')}配置后台</button>` : '')}
          ${url ? `<button type="button" class="btn btn-sm btn-ghost app-copy" title="复制前台地址">${ic('copy')}复制</button>` : ''}
          ${a.source === 'remote' ? '' : `<button type="button" class="btn btn-sm btn-ghost app-edit">${ic('gear')}定制</button>`}
          ${a.source === 'remote' ? '' : `<button type="button" class="btn btn-sm ${a.source === 'manual' ? 'btn-danger-ghost' : 'btn-ghost'} app-hide" title="${a.source === 'auto' ? '从矩阵隐藏这个自动发现的应用（可恢复）' : '从矩阵删除这个应用入口（不卸载程序）'}">${ic('trash')}${a.source === 'auto' ? '隐藏' : '删除'}</button>`}
          ${a.service && a.nodeId === 'local' ? `<button type="button" class="btn btn-sm btn-ghost app-svc" data-svc="${esc(a.service)}" data-name="${esc(a.name)}">${ic('restart')}重启</button>` : ''}
        </div>
      </article>`;
    }
    function bindAppEvents() {
      appWrap.onclick = async (e) => {
        const card = e.target.closest('[data-app-id]'); if (!card) return;
        const app = d.apps.find(x => x.id === card.dataset.appId); if (!app) return;
        if (e.target.closest('.app-copy')) { copyText(resolveAppUrl(app, 'front') || ''); return; }
        if (e.target.closest('.app-edit') || e.target.closest('.app-edit-admin')) { openAppModal(app, d, reloadMatrix); return; }
        if (e.target.closest('.app-hide')) {
          const auto = app.source === 'auto';
          // 隐藏 / 移除入口可撤销：先执行，再用底部轻提示给出「撤销」（视频 7：Snackbar + Undo）
          const snapshot = { nodeId: app.nodeId, name: app.name, url: app.url, adminUrl: app.adminUrl || '', kind: app.kind, icon: app.icon, color: app.color, desc: app.desc, port: app.port || 0, service: app.service || '' };
          try {
            const r = await api('/fleet/apps/delete', { method: 'POST', body: { id: app.id } });
            await X.refreshFleetNav(); reloadMatrix();
            toast(auto ? `已隐藏「${app.name}」` : `已移除「${app.name}」`, 'ok', 7000, {
              label: '撤销',
              onClick: async () => {
                const payload = auto
                  ? { id: app.id, name: app.name, kind: app.kind, icon: app.icon, color: app.color, desc: app.desc, adminUrl: app.adminUrl || '' }
                  : snapshot;
                const rr = await api('/fleet/apps/save', { method: 'POST', body: payload });
                toast(rr.message || '已撤销', 'ok'); await X.refreshFleetNav(); reloadMatrix();
              },
            });
          } catch (er) { toast(er.message || '操作失败', 'err'); }
          return;
        }
        const svcBtn = e.target.closest('.app-svc');
        if (svcBtn) {
          const svc = svcBtn.dataset.svc;
          const ok = await confirmBox('重启服务', `确定重启 <b>${esc(app.name)}</b>（systemd 服务 <code>${esc(svc)}</code>）吗？`, { okText: '重启', danger: true });
          if (!ok) return;
          await doServiceAction(svc, 'restart', svcBtn, async () => { await X.refreshFleetNav(); reloadMatrix(); });
        }
      };
    }

    renderApps(); bindAppEvents();
    search.addEventListener('input', renderApps);
    $$('#mx-chips .chip', el).forEach(b => b.addEventListener('click', () => { $$('#mx-chips .chip', el).forEach(x => x.classList.remove('active')); b.classList.add('active'); kind = b.dataset.kind; renderApps(); }));
    $('#mx-reset-hidden', el).addEventListener('click', async () => {
      try { const r = await api('/fleet/apps/reset-hidden', { method: 'POST', body: {} }); toast(r.message || '已恢复', 'ok'); reloadMatrix(); } catch (er) { toast(er.message || '恢复失败', 'err'); }
    });
    $$('[data-copy-cmd]', el).forEach(b => b.addEventListener('click', () => copyText(b.dataset.copyCmd || '')));
    // 节点卡切换 / 编辑
    el.querySelectorAll('.node-strip .node-card').forEach(card => {
      card.addEventListener('click', (e) => {
        const delBtn = e.target.closest('[data-del-node]');
        if (delBtn) { e.stopPropagation(); const n = nodeOf(d, delBtn.dataset.delNode); if (n) removeNodeConfirm(n, reloadMatrix); return; }
        const editBtn = e.target.closest('[data-edit-node]');
        if (editBtn) { e.stopPropagation(); const n = nodeOf(d, editBtn.dataset.editNode); if (n) openNodeModal(n, d, reloadMatrix); return; }
        const id = card.dataset.node;
        if (!id) { openNodeModal(null, d, reloadMatrix); return; }
        if (id === X.state.nodeId) {
          if (id !== 'all') location.hash = '#/overview';
          return;
        }
        X.setNode(id);
      });
    });
    // v4.8.0 首页「选择主机」卡：点节点切换；进入主控 / 配置 / 一键自动部署 / 远程访问部署
    el.querySelectorAll('#home-host-pick [data-hhp-del]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const n = nodeOf(d, btn.dataset.hhpDel);
        if (n) removeNodeConfirm(n, reloadMatrix);
      });
    });
    el.querySelectorAll('#home-host-pick [data-hhp-node]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.hhpNode;
        if (!id) return;
        if (id === X.state.nodeId) { if (id !== 'all') location.hash = '#/overview'; else toast('当前是全部节点视图，请选择一台主机进入', 'info'); return; }
        X.setNode(id);
      });
    });
    // 公测版 1.2.2：SSE 实时通知手机上线/离线/移除；另有 10 秒兜底轮询（只比对状态，不被心跳时间戳触发重绘）
    let phoneTimer = null;
    const phoneSig = (f) => JSON.stringify((f && f.phones || []).map(p => [p.id, p.online, p.name, p.model, p.ip, (p.localIps || []).join(','), p.batteryLevel, p.batteryCharging, p.appVersion]));
    const stopPhoneTimer = () => {
      if (phoneTimer) { clearInterval(phoneTimer); phoneTimer = null; }
      window.removeEventListener('xy-mobile-change', onMobileChange);
    };
    const onMobileChange = (ev) => {
      if (!document.body.contains(el)) { stopPhoneTimer(); return; }
      const det = (ev && ev.detail) || {};
      if (det.type === 'heartbeat') return;
      reloadMatrix();
    };
    if (document.body.contains(el)) {
      window.addEventListener('xy-mobile-change', onMobileChange);
      phoneTimer = setInterval(async () => {
        if (!document.body.contains(el)) { stopPhoneTimer(); return; }
        if (document.hidden) return;
        try {
          const nd = await api('/fleet');
          if (!document.body.contains(el)) { stopPhoneTimer(); return; }
          if (phoneSig(nd) !== phoneSig(d)) reloadMatrix();
        } catch (_) {}
      }, 10000);
      window.addEventListener('hashchange', stopPhoneTimer, { once: true });
    }
    document.addEventListener('visibilitychange', async function onVis() {
      if (!document.body.contains(el)) { document.removeEventListener('visibilitychange', onVis); stopPhoneTimer(); return; }
      if (document.hidden) return;
      try { const nd = await api('/fleet'); if (document.body.contains(el) && phoneSig(nd) !== phoneSig(d)) reloadMatrix(); } catch (_) {}
    });
    const hhpEnter = $('#hhp-enter', el);
    if (hhpEnter) hhpEnter.addEventListener('click', () => {
      const id = X.state.nodeId || 'local';
      if (id === 'all') { toast('请先选择一台主机（主机或虚拟机），再进入它的主控', 'info'); return; }
      location.hash = '#/overview';
    });
    const hhpAuto = $('#hhp-auto', el);
    if (hhpAuto) hhpAuto.addEventListener('click', () => {
      const id = X.state.nodeId || 'local';
      if (id === 'all') { toast('请先在「我的设备」里点选一台主主机或设备', 'err'); return; }
      const realBtn = $('#mx-deploy', el);
      if (realBtn) realBtn.click();
    });
    const hhpConfig = $('#hhp-config', el);
    if (hhpConfig) hhpConfig.addEventListener('click', () => {
      const id = X.state.nodeId || 'local';
      if (id !== 'all') { const n = nodeOf(d, id); if (n) openNodeModal(n, d, reloadMatrix); return; }
      openNodeModal(null, d, reloadMatrix);
    });
    const hhpAdd = $('#hhp-add-node', el);
    if (hhpAdd) hhpAdd.addEventListener('click', () => openNodeModal(null, d, reloadMatrix));
    // 公测版 1.2.2：已接入的手机，支持移除记录
    el.querySelectorAll('#hhp-phones [data-phone-remove]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = btn.dataset.phoneRemove;
        const p = (Array.isArray(d.phones) ? d.phones : []).find(x => x.id === id);
        const label = p ? (p.name || p.model || '这台手机') : '这台手机';
        const ok = await confirmBox('移除手机接入记录', `确定移除 <b>${esc(label)}</b> 吗？<br><span class="small muted">只删除主主机里的这条记录；手机如果还开着 APP，下次上报会重新出现。</span>`, { okText: '移除' });
        if (!ok) return;
        try { const r = await api('/mobile/remove', { method: 'POST', body: { id } }); toast(r.message || '已移除', 'ok'); reloadMatrix(); }
        catch (er) { toast(er.message || '移除失败', 'err'); }
      });
    });
    const hhpRemoteHelp = $('#hhp-remote-help', el);
    if (hhpRemoteHelp) hhpRemoteHelp.addEventListener('click', () => { location.hash = '#/onboard'; });
    const hhpMyAddrBody = $('#hhp-myaddr-body', el);
    if (hhpMyAddrBody) {
      fetchMyAddresses(false).then(addr => { renderMyAddressHome(hhpMyAddrBody, addr); });
    }
    const openAddNode = () => openNodeModal(null, d, reloadMatrix);
    const openConnect = () => openQuickConnect(d, reloadMatrix);
    $('#mx-quick-connect', el).addEventListener('click', () => { location.hash = '#/onboard'; });
    $('#mx-add-node', el).addEventListener('click', openAddNode);
    $('#mx-add-node-2', el).addEventListener('click', () => { location.hash = '#/onboard'; });
    const depJump = $('#od-deployed-jump', el);
    if (depJump) depJump.addEventListener('click', () => { const ns = $('#mx-node-strip', el); if (ns) ns.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    $('#mx-add-app', el).addEventListener('click', () => openAppModal(null, d, reloadMatrix));
    const deployBtn = $('#mx-deploy', el);
    if (deployBtn) deployBtn.addEventListener('click', async () => {
      const targetId = X.state.nodeId || 'local';
      if (targetId === 'all') { toast('请先点选一台节点（主机或虚拟机），再一键部署', 'err'); return; }
      const targetNode = nodeOf(d, targetId);
      deployBtn.setAttribute('aria-busy', '1'); deployBtn.disabled = true;
      const oldTxt = deployBtn.innerHTML; deployBtn.innerHTML = `${ic('refresh')}正在扫描并部署…`;
      toast(targetId === 'local' ? '正在扫描主机应用并启动本机访问网关…' : '正在更新虚拟机端口转发（约 5 秒）并启动网关…', 'info', 5000);
      try {
        const r = await api('/access/deploy', { method: 'POST', body: { nodeId: targetId } });
        X.invalidateAccess(); await X.refreshAccess(true);
        const bad = (r.failed || []).map(f => `${f.name}:${f.error}`).join('；');
        toast(r.message || '部署完成', r.ok ? 'ok' : 'err', 6000);
        if (bad) setTimeout(() => toast('部署失败项：' + bad, 'err', 7000), 300);
        await X.refreshFleetNav(); reloadMatrix();
      } catch (er) { toast(er.message || '一键部署失败', 'err'); }
      finally { deployBtn.disabled = false; deployBtn.innerHTML = oldTxt; }
    });
    // 从设置页「去一键连接」带 ?connect=1 进来时，自动打开一键连接弹窗
    if (/[?&]connect=1/.test(location.hash)) {
      try { history.replaceState(null, '', '#/matrix'); } catch (_) {}
      setTimeout(openConnect, 220);
    }
    if (window.XY_FX) window.XY_FX.refresh({ starfield: false });
  };

  // ---------- 外网通道页面 ----------
  PAGES.remote = async function (el) {
    const d = await api('/remote-access');
    const ts = d.tailscale || {};
    const cp = d.cpolar || {};
    const cpOk = !!(cp.service && cp.service.active && !cp.authError);
    const TS_STATES = { NeedsLogin: '已安装 · 等待登录', Running: '运行中', Stopped: '已停止', Starting: '启动中', NoState: '尚未初始化' };
    const tsState = ts.running ? '已连接' : (ts.installed ? (TS_STATES[ts.state] || ts.state || '等待登录') : '未安装');
    const codeBtn = (text) => `<div class="code-row"><code class="code">${esc(text)}</code><button type="button" class="btn btn-sm btn-ghost code-copy" data-copy="${esc(text)}">${ic('copy')}复制</button></div>`;
    const guideCmd = (v) => { const s = String(v || ''); if (!s.startsWith('b64:')) return s; try { return decodeURIComponent(escape(atob(s.slice(4)))); } catch (_) { return s; } };
    const tg = d.tailscaleGuide || {};
    const tsInstall = guideCmd(tg.install), tsUp = guideCmd(tg.up), tsRoute = guideCmd(tg.subnetRoute), tsDownload = tg.download || 'https://tailscale.com/download';
    const tunnelRows = (cp.tunnels || []).map(t => `<div class="tunnel-row"><span class="tr-name">${esc(t.name || 'tunnel')}</span><span class="tr-flow mono">:${esc(t.addr || '?')} → ${esc(t.proto || 'http')}://${esc(t.hostname || '随机地址')}</span>${t.hostname ? `<a class="btn btn-sm btn-ghost" href="${esc((t.proto === 'https' ? 'https' : 'http') + '://' + t.hostname)}" target="_blank" rel="noopener">${ic('external')}打开</a>` : ''}</div>`).join('');
    const tsBlock = ts.running
      ? `<div class="ok-banner">${ic('check')}<div><b>私有星链已连接</b><span>用下面的 100.x 地址，在外面任何网络都能直接访问家里的服务器。</span></div></div>
         <div class="ts-ips">${(ts.ips || []).map(ip => `<a class="ts-ip" href="http://${esc(ip)}:${esc(String(d.panel.port))}" target="_blank" rel="noopener"><b>${esc(ip)}</b><small>点击打开星港中枢 :${esc(String(d.panel.port))}</small></a>`).join('') || '<div class="muted">没有读到 Tailscale IP，请确认 tailscale 已登录。</div>'}</div>
         <div class="guide-list small muted"><div>• 小缘总管：<code>http://${esc((ts.ips || ['<你的100.x地址>'])[0])}:3001</code></div><div>• MyHub：<code>http://${esc((ts.ips || ['<你的100.x地址>'])[0])}:3000</code></div></div>`
      : `${ts.installed ? `<div class="note warn">${ic('info')}<div>Tailscale 已装好，当前状态是 <b>${esc(tsState)}</b>。只差在服务器执行一次登录命令，打开它打印的链接登录即可：</div></div>` : `<div class="note info-note">${ic('info')}<div>推荐方案：在家里服务器和手机/外面电脑之间组一张只属于你的加密私有网，不需要公网 IP，也不怕家里路由器换 IP。</div></div>`}
         <div class="steps-list">
           <div class="step-row"><i>1</i><div><b>${ts.installed ? '在 Ubuntu 服务器发起登录' : '在 Ubuntu 服务器执行安装并登录'}</b>${codeBtn(ts.installed ? tsUp : (tsInstall + ' && ' + tsUp))}<small class="muted">执行后会打印一个登录链接，用浏览器打开登录同一账号即可。</small></div></div>
           <div class="step-row"><i>2</i><div><b>在你外面的手机 / 电脑安装 Tailscale</b><div class="mt8"><a class="btn btn-sm btn-ghost" href="${esc(tsDownload)}" target="_blank" rel="noopener">${ic('external')}打开 Tailscale 下载页</a></div></div></div>
           <div class="step-row"><i>3</i><div><b>用 100.x 地址访问</b><small class="muted">星港中枢 <code>http://&lt;100.x.x.x&gt;:${esc(String(d.panel.port))}</code>，小缘总管 <code>:3001</code>，MyHub <code>:3000</code>。</small></div></div>
           ${ts.installed ? '' : `<div class="step-row"><i>4</i><div><b>（可选）让整台家里局域网都能被访问</b>${codeBtn(tsRoute)}<small class="muted">开启后手机也能访问家里 192.168.1.x 网段的其它设备。</small></div></div>`}
         </div>`;
    el.innerHTML = `<div class="stack remote-page">
      <section class="remote-hero">
        <div class="rh-grid" aria-hidden="true"></div>
        <div class="rh-copy">
          <div class="hero-eyebrow"><span class="live-dot"></span>OUTER LINK // 外网通道</div>
          <h2>让星港突破内网，在外网也能连回家里的服务器</h2>
          <p>你有三种方式可以选：<b>Tailscale 私有星链</b>（推荐，稳定不掉线，家里不用公网 IP）、修复已有的 <b>cpolar 公网隧道</b>（用域名直接打开），或在<b>一键部署向导</b>里配置 <b>Cloudflare Tunnel</b>。下面的状态都是从服务器实时读取的。</p>
          <div class="rh-help-row"><button type="button" class="btn btn-sm btn-primary" id="rm-how-btn">不会配置？看下面如何配置 ↓</button><a class="btn btn-sm btn-ghost" href="#/onboard">打开一键部署向导</a><span class="small muted">配置好后回到「我的设备」就能看到你的公网面板地址，可一键复制发给其他设备。</span></div>
        </div>
        <div class="rh-diagram" aria-hidden="true">
          <div class="rh-node"><span>在外面</span><small>手机 · 笔记本</small></div>
          <div class="rh-link"><i></i><span>加密隧道</span><i></i></div>
          <div class="rh-node core"><span>星港中枢</span><small>家里 Ubuntu</small></div>
          <div class="rh-link second"><i></i><span>内网服务</span><i></i></div>
          <div class="rh-node"><span>应用入口</span><small>网站与应用</small></div>
        </div>
      </section>

      <div class="grid g2 remote-grid">
        <section class="card plan-card ${ts.running ? 'is-ok' : 'beam-card'}" id="remote-plan-tailscale" data-tilt>
          <div class="card-h"><h2>${ic('orbit')}方案 A · Tailscale 私有星链</h2><span class="badge ${ts.running ? 'ok' : 'warn'}">${ts.running ? '已连接' : '推荐'}</span></div>
          <div class="plan-state"><span class="status-dot ${ts.running ? 'online' : 'unknown'}"></span>当前状态：<b>${esc(tsState)}</b>${ts.version ? `<span class="muted"> · v${esc(ts.version)}</span>` : ''}</div>
          ${tsBlock}
        </section>

        <section class="card plan-card ${cpOk ? 'is-ok' : ''}" data-tilt>
          <div class="card-h"><h2>${ic('satellite')}方案 B · cpolar 公网隧道</h2><span class="badge ${cpOk ? 'ok' : (cp.authError ? 'danger' : 'warn')}">${cpOk ? '隧道在线' : (cp.authError ? 'token 失效' : '未连接')}</span></div>
          <div class="plan-state"><span class="status-dot ${cpOk ? 'online' : 'offline'}"></span>服务状态：<b>${esc(cp.installed ? (({ active: '运行中', activating: '启动中', inactive: '已停止', failed: '启动失败', unknown: '未探测' })[cp.service && cp.service.state] || (cp.service && cp.service.state) || '未探测') : '未安装')}</b>${cp.hasToken ? `<span class="muted"> · 当前 token ${esc(cp.tokenMasked || '已配置')}</span>` : ' · 还没有配置 token'}</div>
          ${cp.authError ? `<div class="note warn">${ic('alert')}<div>cpolar 日志提示 <b>authtoken 认证失败</b>。去 cpolar 后台复制最新 authtoken 粘到下面，点「更新并重连」即可，不用改任何配置文件。</div></div>` : ''}
          ${tunnelRows ? `<div class="tunnel-list">${tunnelRows}</div>` : `<div class="muted small">还没有发现 cpolar 隧道配置。</div>`}
          ${cp.publicUrlForPanel ? `<div class="guide-list small"><div>星港中枢公网地址：<a class="link" href="${esc(cp.publicUrlForPanel)}" target="_blank" rel="noopener">${esc(cp.publicUrlForPanel)}</a></div></div>` : `<div class="small muted">当前 cpolar 配置里没有映射面板端口 ${esc(String(d.panel.port))}；可以用 Tailscale 访问面板，或在 cpolar 后台加一条隧道到本地 ${esc(String(d.panel.port))}。</div>`}
          <form id="cp-form" class="token-form" autocomplete="off">
            <div class="field"><label>更新 cpolar authtoken</label><div class="copy-row"><input class="input mono" id="cp-token" type="password" placeholder="粘贴 cpolar 后台复制的最新 authtoken" autocomplete="new-password"><button class="btn btn-primary btn-sm" id="cp-save" type="submit">${ic('refresh')}更新并重连</button></div></div>
            <div class="small muted">获取入口：<a class="link" href="${esc(cp.dashboardUrl || 'https://dashboard.cpolar.com/auth')}" target="_blank" rel="noopener">cpolar 官网 → 登录 → 验证 → 复制 authtoken ↗</a></div>
          </form>
          ${(cp.logTail || []).length ? `<details class="log-fold"><summary>查看 cpolar 最近日志</summary><pre class="pre log">${esc(cp.logTail.join('\n'))}</pre></details>` : ''}
        </section>
      </div>

      <div class="grid g2">
        <section class="card">
          <div class="card-h"><h2>${ic('net')}当前网络坐标</h2><span class="more">${esc(d.panel.hostname)}</span></div>
          <dl class="kv">
            <dt>主机名</dt><dd>${esc(d.panel.hostname)}</dd>
            <dt>系统</dt><dd>${esc(d.panel.os || '—')}</dd>
            <dt>面板端口</dt><dd class="mono">${esc(String(d.panel.port))}</dd>
            <dt>局域网 IP</dt><dd class="mono">${esc((d.panel.lanIps || []).join(', ') || '—')}</dd>
            <dt>公网 IPv6</dt><dd class="mono small">${esc((d.panel.ipv6 || []).join(', ') || '未检测到')}</dd>
          </dl>
          <div class="url-chips">${(d.panel.lanUrls || []).map(u => `<button type="button" class="url-chip" data-copy="${esc(u)}">${esc(u)}${ic('copy')}</button>`).join('')}</div>
        </section>
        <section class="card">
          <div class="card-h"><h2>${ic('info')}怎么选？</h2></div>
          <div class="stack" style="gap:10px">
            <div class="note info-note">${ic('check')}<div><b>只想自己在外面用：</b>选 Tailscale。服务器和手机装好后，用 100.x 地址访问，不暴露到公网，换 Wi-Fi 也不影响。</div></div>
            <div class="note">${ic('globe')}<div><b>想分享给朋友/发链接：</b>可以配置 cpolar 公网隧道：到「外网通道」页粘贴 cpolar 后台的 authtoken 并重启。免费隧道地址会变化，长期使用仍建议优先 Tailscale。</div></div>
            <div class="note">${ic('shield')}<div><b>安全提醒：</b>面板账号现在是 <code>${esc((X.state && X.state.user) || 'admin')}</code>，密码建议定期改；开启外网访问后不要把面板端口直接暴露给陌生人。</div></div>
          </div>
        </section>
      </div>
    </div>`;
    // 复制按钮
    el.addEventListener('click', (e) => {
      const c = e.target.closest('[data-copy]'); if (c) copyText(c.dataset.copy);
    });
    const rmHow = $('#rm-how-btn', el);
    if (rmHow) rmHow.addEventListener('click', () => {
      const target = $('#remote-plan-tailscale', el) || $('.plan-card', el);
      if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      try { target && target.classList.add('is-flash'); setTimeout(() => target && target.classList.remove('is-flash'), 1400); } catch (_) {}
    });
    const form = $('#cp-form', el);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = $('#cp-token', el), btn = $('#cp-save', el);
      const token = inp.value.trim();
      if (!token) { toast('先粘贴新的 authtoken', 'err'); inp.focus(); return; }
      btn.setAttribute('aria-busy', '1');
      try {
        const r = await api('/remote-access/cpolar-token', { method: 'POST', body: { token } });
        toast(r.message || (r.ok ? '已更新' : '已尝试更新'), r.ok ? 'ok' : 'err', 4200);
        await X.refreshFleetNav();
        if (r.ok) setTimeout(() => window.dispatchEvent(new HashChangeEvent('hashchange')), 350);
        else btn.removeAttribute('aria-busy');
      } catch (er) { toast(er.message || '更新失败', 'err'); btn.removeAttribute('aria-busy'); }
    });
    if (window.XY_FX) window.XY_FX.refresh({ starfield: false });
  };

  window.XY_FLEET = {
    openNodeSwitcher, openNodeModal, openAppModal, openQuickConnect, resolveAppUrl, resolveAdminUrl, frontUrlOf, adminUrlOf, nodeLine, refreshNav: () => X.refreshFleetNav(),
    openAppDetail: (app) => {
      const url = resolveAppUrl(app, 'front') || '';
      const admin = resolveAdminUrl(app) || '';
      const foot = [{ label: '关闭', cls: 'btn-ghost' }];
      if (url) foot.push({ label: '进入前台', cls: admin ? 'btn-ghost' : 'btn-primary', onClick: () => window.open(url, '_blank', 'noopener') });
      if (admin) foot.push({ label: '后台管理', cls: 'btn-primary', onClick: () => window.open(admin, '_blank', 'noopener') });
      openModal({ title: '应用详情 · ' + app.name, html: `<dl class="kv"><dt>名称</dt><dd>${esc(app.name)}</dd><dt>类型</dt><dd>${esc(app.kindLabel || app.kind || '应用')}</dd><dt>所属节点</dt><dd>${esc(nodeName(app.nodeId))}</dd><dt>状态</dt><dd>${statusPill(app.status)}</dd><dt>前台地址</dt><dd class="mono small">${esc(url || '未配置')}</dd><dt>后台管理</dt><dd class="mono small">${esc(admin || '未配置')}</dd><dt>简介</dt><dd>${esc(app.desc || '—')}</dd></dl>`, footer: foot });
    },
  };
})();