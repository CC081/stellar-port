/* 星港中枢 · 各功能页面 */
(function () {
  'use strict';
  const X = window.XY;
  const { $, $$, esc, svg, ic, api, toast, openModal, confirmBox, copyText, fmtBytes, fmtRate, fmtUptime, fmtTime, fmtDate, pctClass, badge, every, doServiceAction } = X;
  const PAGES = {};
  const refreshPage = () => window.dispatchEvent(new HashChangeEvent('hashchange'));

  // ---------- 公共小组件 ----------
  function statCard(i, iconName, k, vHtml, s, barPct, barCls, sHtml) {
    return `<div class="stat" style="--i:${i}">
      <div class="k"><span>${esc(k)}</span>${ic(iconName)}</div>
      <div class="v">${vHtml}</div>
      ${sHtml ? `<div class="s">${sHtml}</div>` : s ? `<div class="s">${esc(s)}</div>` : ''}
      ${barPct != null ? `<div class="bar ${barCls != null ? barCls : pctClass(barPct)}"><i style="width:${Math.max(0, Math.min(100, Number(barPct) || 0))}%"></i></div>` : ''}
    </div>`;
  }
  const pctNum = (v) => (v == null ? 0 : Number(v) || 0);

  function loadingHtml(text) { return `<div class="loading"><span class="spinner"></span>${esc(text || '加载中')}…</div>`; }

  async function showServiceLogs(name, lines) {
    try {
      const r = await api(`/services/logs?name=${encodeURIComponent(name)}&lines=${lines || 200}`);
      openModal({ title: `日志 · ${name}`, wide: true, html: `<pre class="pre log">${esc(r.text || '（暂无日志）')}</pre>`, footer: [{ label: '关闭', cls: 'btn-primary' }] });
    } catch (e) { toast(e.message || '读取日志失败', 'err'); }
  }

  async function runTakeover(btn) {
    if (btn) btn.setAttribute('aria-busy', '1');
    let r = null;
    try { r = await api('/sites/takeover', { method: 'POST', body: {} }); }
    catch (e) {
      if (e.data && Array.isArray(e.data.steps)) r = e.data;
      else { toast(e.message || '接管失败', 'err'); if (btn) btn.removeAttribute('aria-busy'); return; }
    }
    if (btn) btn.removeAttribute('aria-busy');
    const good = !!r.ok;
    const steps = r.steps || [];
    openModal({
      title: good ? '一键接管完成' : '接管结果',
      html: `<div class="take-steps">${steps.map(s => `<div class="take-step ${s.ok ? 'ok' : 'bad'}"><span class="ic">${svg(s.ok ? 'check' : 'x')}</span><div><b>${esc(s.label)}</b><span>${esc(s.detail || '')}</span></div></div>`).join('')}</div>
        <div class="mt12 note ${good ? '' : 'warn'}">${ic(good ? 'check' : 'info')}<div>${esc(r.message || (good ? '小缘总管已接管' : '有步骤未通过'))}</div></div>`,
      footer: [{ label: '知道了', cls: 'btn-primary' }],
      onClose: () => refreshPage(),
    });
  }

  async function blockIp(ip, btn, done) {
    const ok = await confirmBox('封禁 IP', `把 <code>${esc(ip)}</code> 写入 Nginx 黑名单（deny）并重载生效？<br>只封单个 IP，解封在同一页面操作；如果它在授信名单里会一并取消授信。`, { danger: true, okText: '封禁' });
    if (!ok) return;
    if (btn) btn.setAttribute('aria-busy', '1');
    try {
      const r = await api('/security/block', { method: 'POST', body: { ip } });
      toast(r.message || '已封禁', 'ok');
      if (typeof done === 'function') done(); else refreshPage();
    } catch (e) { toast(e.message || '封禁失败', 'err'); if (btn) btn.removeAttribute('aria-busy'); }
  }

  async function unblockIp(ip, btn, done) {
    if (btn) btn.setAttribute('aria-busy', '1');
    try {
      const r = await api('/security/unblock', { method: 'POST', body: { ip } });
      toast(r.message || '已解封', 'ok');
      if (typeof done === 'function') done(); else refreshPage();
    } catch (e) { toast(e.message || '解封失败', 'err'); if (btn) btn.removeAttribute('aria-busy'); }
  }

  // 公测版 1.2.2：信任 / 取消信任来源（授信后不再计为疑似攻击 / 异常来源）
  async function trustIp(ip, btn, done) {
    const ok = await confirmBox('信任该来源', `把 <code>${esc(ip)}</code> 设为已授信来源？<br>授信后不再计入疑似攻击和异常来源，仍保留访问记录和流量统计；如果它在封禁名单里会一并解封。`, { okText: '信任' });
    if (!ok) return;
    if (btn) btn.setAttribute('aria-busy', '1');
    try {
      const r = await api('/security/trust', { method: 'POST', body: { ip } });
      toast(r.message || '已授信', 'ok');
      if (typeof done === 'function') done(); else refreshPage();
    } catch (e) { toast(e.message || '授信失败', 'err'); if (btn) btn.removeAttribute('aria-busy'); }
  }

  async function untrustIp(ip, btn, done) {
    const ok = await confirmBox('取消信任', `取消对 <code>${esc(ip)}</code> 的授信？<br>取消后，它命中攻击特征、高频错误或高频访问时会重新计入可疑 / 攻击来源。`, { okText: '取消信任' });
    if (!ok) return;
    if (btn) btn.setAttribute('aria-busy', '1');
    try {
      const r = await api('/security/untrust', { method: 'POST', body: { ip } });
      toast(r.message || '已取消授信', 'ok');
      if (typeof done === 'function') done(); else refreshPage();
    } catch (e) { toast(e.message || '取消授信失败', 'err'); if (btn) btn.removeAttribute('aria-busy'); }
  }

  // =====================================================================
  // 首页
  // =====================================================================
  PAGES.overview = async function (el) {
    // v4.3.0：同时取当前节点（本机或经节点代理）的 overview / metrics / inventory
    const [ov, m, invRaw, accRaw] = await Promise.all([api('/overview'), api('/metrics'), api('/inventory').catch(() => null), api('/access').catch(() => null)]);
    const inv = invRaw || {};
    const byNP = (accRaw && accRaw.byNodePort) || {};
    const accRows = (accRaw && accRaw.rows) || [];
    const fixGw = (u) => {
      try {
        const x = new URL(u); const p = Number(x.port || 0);
        if (p >= 40000 && p < 60000) { const h = location.hostname || ''; if (h && !/^(localhost|127\.)/i.test(h)) x.hostname = h; }
        return x.toString().replace(/\/$/, '');
      } catch (_) { return u || ''; }
    };
    const host = inv.host || ov.host || {};
    const cloud = ov.cloudnest || {}; const svc = cloud.service || {}; const site = cloud.site;
    const latest = m.latest || {}; const mem = m.mem || {};
    const diskList = inv.disks || ov.disks || [];
    const disk = diskList[0] || { pct: 0, used: 0, size: 0, mount: '/' };
    const net = inv.network || [];
    const ports = inv.ports || [];
    const apps = inv.apps || [];
    const appSvcs = inv.appServices || [];
    const sysSvcs = inv.systemServices || [];
    const summary = inv.summary || {};
    const nodeId = (X.state && X.state.nodeId) || 'local';
    const fleetNodes = (X.state && X.state.fleet && X.state.fleet.nodes) || [];
    const curNode = fleetNodes.find(n => n.id === nodeId) || {};
    const isRemote = nodeId !== 'local' && nodeId !== 'all';
    const roleLabel = host.roleLabel || curNode.roleLabel || (host.role === 'vm' ? '虚拟机' : '物理主机');
    const isVm = (host.role || curNode.role) === 'vm';
    const mainIp = inv.ip || (net.find(n => n.primaryIp) || {}).primaryIp || ((host.ips || [])[0] || {}).ip || '-';
    const nginxSvc = appSvcs.find(s => s.unit === 'nginx.service');
    const active = !!svc.active;
    const healthOk = !!(svc.health && svc.health.ok);
    const checks = [
      { k: '服务', ok: !!(svc.installed && svc.active) },
      { k: '端口', ok: !!svc.listening },
      { k: '健康检查', ok: healthOk },
      { k: '反向代理', ok: !!site },
    ];
    const kindIcon = (k) => ({ website: 'globe', ai: 'cpu', db: 'db', cache: 'layers', docker: 'box', panel: 'orbit', tunnel: 'net', remote: 'terminal', service: 'server' }[k] || 'server');

    const appCards = apps.map(a => {
      const portText = (a.ports || []).filter(Boolean).map(p => ':' + p).join(' · ') || '无端口';
      const urlLabel = (u) => String(u || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
      const internalOnly = (a.kind === 'db' || a.kind === 'cache') && !a.url;
      const hit = byNP[`${nodeId}:${Number(a.port || 0)}`];
      if (hit) {
        const localUrl = fixGw(hit.localUrl || '');
        const publicUrl = hit.publicUrl || '';
        const activeUrl = fixGw(hit.url || localUrl);
        const accRow = accRows.find(r => r.nodeId === nodeId && Number(r.port) === Number(a.port)) || {};
        let adminLink = '';
        if (accRow.adminUrl) { try { adminLink = activeUrl.replace(/\/+$/, '') + new URL(accRow.adminUrl).pathname; } catch (_) {} }
        const otherUrl = activeUrl !== publicUrl && publicUrl ? publicUrl : (activeUrl !== localUrl ? localUrl : '');
        return `<article class="inv-app inv-kind-${esc(a.kind || 'service')} inv-app-deployed">
          <div class="inv-app-top">
            <span class="inv-app-ico">${ic(kindIcon(a.kind))}</span>
            <div class="inv-app-title"><b>${esc(a.name)}</b><div class="inv-app-tags"><span class="badge kind-${esc(a.kind || 'service')}">${esc(a.kindLabel || '应用')}</span><span class="badge ok">已部署 · 本机浏览器可直接打开</span></div></div>
            <span class="inv-app-state"><span class="dot ok"></span>运行中</span>
          </div>
          <div class="inv-app-meta"><span class="mono">原端口 <b>${esc(portText)}</b></span><span class="mono">网关端口 <b>:${esc(String(hit.gatewayPort || ''))}</b></span></div>
          <div class="inv-app-links">
            <a class="btn btn-sm btn-primary inv-open" href="${esc(activeUrl)}" target="_blank" rel="noopener">${ic('external')}<span>打开 ${esc(urlLabel(activeUrl))}</span></a>
            ${otherUrl ? `<a class="btn btn-sm btn-ghost" href="${esc(otherUrl)}" target="_blank" rel="noopener">${ic('globe')}${otherUrl === publicUrl ? '公网打开' : '本地打开'}</a>` : ''}
            ${adminLink ? `<a class="btn btn-sm" href="${esc(adminLink)}" target="_blank" rel="noopener">${ic('lock')}后台管理</a>` : ''}
          </div>
        </article>`;
      }
      return `<article class="inv-app inv-kind-${esc(a.kind || 'service')}">
        <div class="inv-app-top">
          <span class="inv-app-ico">${ic(kindIcon(a.kind))}</span>
          <div class="inv-app-title"><b>${esc(a.name)}</b><div class="inv-app-tags"><span class="badge kind-${esc(a.kind || 'service')}">${esc(a.kindLabel || '应用')}</span>${a.unit ? `<span class="mono dim">${esc(a.unit.replace(/\.service$/, ''))}</span>` : (a.process && a.process !== '-' ? `<span class="mono dim">${esc(a.process)}</span>` : '')}</div></div>
          <span class="inv-app-state"><span class="dot ok"></span>运行中</span>
        </div>
        <div class="inv-app-meta"><span class="mono">端口 <b>${esc(portText)}</b></span>${a.exposureLabel ? `<span class="expo expo-${esc(a.exposure || '')}">${esc(a.exposureLabel)}</span>` : ''}</div>
        ${a.site ? `<div class="inv-app-site">${ic('globe')}<span>绑定域名 <b>${esc(a.site)}</b></span></div>` : ''}
        ${a.desc && a.desc !== a.site ? `<div class="inv-app-desc">${esc(a.desc)}</div>` : ''}
        <div class="inv-app-links">
          ${a.url ? `<a class="btn btn-sm btn-primary inv-open" href="${esc(a.url)}" target="_blank" rel="noopener">${ic('external')}<span>打开 ${esc(urlLabel(a.url))}</span></a>` : (internalOnly ? `<span class="inv-nolink">仅本机内部使用，不对外提供网页</span>` : '<span class="inv-nolink">未识别到可直接打开的网址</span>')}
          ${a.url && a.directUrl ? `<a class="btn btn-sm btn-ghost" href="${esc(a.directUrl)}" target="_blank" rel="noopener">直连 ${esc(urlLabel(a.directUrl))}</a>` : ''}
          ${a.adminUrl ? `<a class="btn btn-sm" href="${esc(a.adminUrl)}" target="_blank" rel="noopener">${ic('lock')}后台管理</a>` : ''}
        </div>
      </article>`;
    }).join('');

    const portRows = ports.map(r => {
      const phit = byNP[`${nodeId}:${Number(r.port || 0)}`];
      const pUrl = phit ? fixGw(phit.url || phit.localUrl || '') : r.url;
      const pDirect = phit ? (phit.publicUrl && fixGw(phit.url || phit.localUrl || '') !== phit.publicUrl ? `公网：${phit.publicUrl}` : '') : r.directUrl;
      const urlHtml = pUrl
        ? `<a class="port-url" href="${esc(pUrl)}" target="_blank" rel="noopener">${esc(pUrl)}</a>${phit ? `<div class="port-direct">本机可达网关 :${esc(String(phit.gatewayPort || ''))}</div>` : ''}${pDirect ? `<div class="port-direct">直连：${esc(pDirect)}</div>` : ''}`
        : (r.exposure === 'loopback' ? '<span class="badge muted">仅本机使用</span>' : '<span class="dim">没有网页地址</span>');
      const expo = r.exposure === 'loopback' ? '<span class="badge muted">仅本机</span>' : (r.exposure === 'all' ? '<span class="badge warn">所有网卡</span>' : '<span class="badge brand">指定 IP</span>');
      return `<tr class="${pUrl ? 'port-web-row' : ''}">
        <td class="mono"><b class="port-num">${esc(String(r.port))}</b><div class="sub">${esc(r.proto || 'tcp').toUpperCase()}</div></td>
        <td class="mono small">${esc(r.listenText || '-')}</td>
        <td><b>${esc(r.name)}</b>${r.process && r.process !== '-' ? `<div class="sub mono">${esc(r.process)}${r.pid ? ' · PID ' + esc(String(r.pid)) : ''}</div>` : ''}</td>
        <td>${r.unit ? `<span class="mono small">${esc(r.unit.replace(/\.service$/, ''))}</span>` : (r.site ? `<span class="small">域名 ${esc(r.site)}</span>` : '<span class="dim">—</span>')}</td>
        <td>${urlHtml}</td>
        <td>${expo}<div class="sub">${esc(r.exposureLabel || '')}</div></td>
      </tr>`;
    }).join('');

    const netCards = net.map(n => {
      const v4 = (n.ipv4 || []).map(a => `<span class="ip-chip ${a.internal ? 'ip-loop' : ''}"><small>IPv4</small><b class="mono">${esc(a.cidr || a.address)}</b>${a.address === mainIp ? '<em>主 IP</em>' : ''}${a.internal ? '<em class="em-muted">仅本机</em>' : ''}</span>`).join('');
      const v6 = (n.ipv6 || []).map(a => `<span class="ip-chip ip-v6"><small>IPv6</small><b class="mono">${esc(a.address)}</b></span>`).join('');
      const speedText = n.speed ? (n.speed >= 1000 ? (n.speed / 1000) + ' Gbps' : n.speed + ' Mbps') : '-';
      return `<article class="nic-card ${n.type === 'loopback' ? 'nic-loop' : ''} ${n.primaryIp ? 'nic-main' : ''}">
        <div class="nic-head"><b class="mono nic-name">${esc(n.name)}</b><span class="badge ${n.up ? 'ok' : 'muted'}">${esc(n.stateLabel || n.state || '-')}</span><span class="nic-type">${esc(n.typeLabel || '网卡')}</span></div>
        <div class="nic-ips">${v4 || v6 || '<span class="dim">没有绑定 IP 地址</span>'}${v4 ? v6 : ''}</div>
        <div class="nic-meta"><span><small>MAC</small><b class="mono">${esc(n.mac || '-')}</b></span><span><small>MTU</small><b class="mono">${n.mtu || '-'}</b></span>${n.speed ? `<span><small>速率</small><b class="mono">${esc(speedText)}</b></span>` : ''}</div>
      </article>`;
    }).join('');

    const appSvcRows = appSvcs.map(s => `<tr>
      <td><b>${esc(s.name)}</b><div class="sub mono">${esc(s.unit)}</div></td>
      <td>${s.ports && s.ports.length ? s.ports.map(p => `<span class="tag mono">:${esc(String(p))}</span>`).join(' ') : '<span class="dim small">无监听端口</span>'}</td>
      <td><span class="badge brand">应用服务</span></td>
    </tr>`).join('');
    const sysSvcRows = sysSvcs.slice(0, 40).map(s => `<tr>
      <td>${esc(s.name)}<div class="sub mono">${esc(s.unit)}</div></td>
      <td><span class="badge muted">系统基础服务</span></td>
    </tr>`).join('');

    const backups = ov.backups || [];
    el.innerHTML = `<div class="stack overview-page">
      <section class="ov-hero ${isVm ? 'ov-hero-vm' : 'ov-hero-host'}">
        <div class="ov-hero-main">
          <div class="ov-kicker">当前数据来源 · ${esc(isRemote ? '远程节点' : '本机')} · 实时读取</div>
          <div class="ov-title-row">
            <h2>${esc(host.hostname || curNode.name || '本机')}</h2>
            <span class="role-badge ${isVm ? 'role-vm' : 'role-host'}">${esc(roleLabel)}</span>
            ${curNode.name ? `<span class="ov-node-name">${esc(curNode.name)}</span>` : ''}
          </div>
          <div class="ov-subline">${esc(host.os || '')}${host.kernel ? ' · 内核 ' + esc(host.kernel) : ''}${host.arch ? ' · ' + esc(host.arch) : ''}</div>
          <div class="ov-chips">
            <span class="ov-chip"><small>主 IP</small><b class="mono">${esc(mainIp)}</b></span>
            <span class="ov-chip"><small>CPU</small><b>${esc(String(host.cores || '-'))} 核 · ${esc(host.cpuModel || '-')}</b></span>
            <span class="ov-chip"><small>内存</small><b>${esc(fmtBytes(mem.total || 0))}</b></span>
            <span class="ov-chip"><small>运行时间</small><b>${esc(fmtUptime(host.uptime || 0))}</b></span>
          </div>
        </div>
        <div class="ov-hero-act">
          <button class="btn btn-primary" id="ov-refresh">${ic('refresh')}刷新本节点</button>
          <button class="btn" id="ov-switch">${ic('orbit')}切换节点</button>
          <a class="btn btn-ghost" href="#/matrix">星港矩阵 →</a>
        </div>
      </section>

      ${!invRaw ? `<div class="note warn">${ic('alert')}<div>还没有取到这台机器的应用与端口清单，先显示基础状态。请确认主服务器和这台节点的星港中枢都已升级到公测版 1.2.2。</div></div>` : ''}

      <div class="stats ov-stats">
        ${statCard(0, 'cpu', 'CPU 使用率', `${pctNum(latest.cpu)}<small>%</small>`, `${host.cores || '-'} 核 · 负载 ${pctNum(latest.load).toFixed(2)}`, latest.cpu != null ? latest.cpu : null)}
        ${statCard(1, 'mem', '内存使用', `${pctNum(mem.pct)}<small>%</small>`, `${fmtBytes(mem.used)} / ${fmtBytes(mem.total)}（这台机器）`, mem.pct != null ? mem.pct : null)}
        ${statCard(2, 'disk', '根分区 ' + (disk.mount || '/'), `${pctNum(disk.pct)}<small>%</small>`, `${fmtBytes(disk.used)} / ${fmtBytes(disk.size)}`, disk.pct)}
        ${statCard(3, 'pulse', '系统负载', `${pctNum(latest.load).toFixed(2)}`, '1 分钟平均 · ' + (host.cores || '-') + ' 核', null)}
        ${statCard(4, 'net', '网络速率', `${fmtRate(latest.tx || 0)}<small>↑</small>`, `下行 ${fmtRate(latest.rx || 0)}`, null)}
        ${statCard(5, 'clock', '运行时间', `<span class="stat-time">${esc(fmtUptime(host.uptime))}</span>`, '内核 ' + (host.kernel || '-'), null)}
      </div>

      ${svc.installed || active ? `<section class="card">
        <div class="take-card">
          <div class="take-ico">${svg('globe')}</div>
          <div class="take-main">
            <h2>小缘总管 ${active ? badge('运行中', 'ok') : badge(svc.state || '未运行', 'warn')}</h2>
            <div class="line">cloudnest · 127.0.0.1:${esc(String(svc.port || '-'))}${site ? ' · 站点 ' + esc(site.file) : ' · 尚未配置 Nginx 反代'}</div>
            <div class="take-checks">${checks.map(c => `<span class="badge ${c.ok ? 'ok' : 'muted'}" title="${esc(c.k)}"><span class="dot ${c.ok ? 'ok' : ''}"></span>${esc(c.k)}${c.ok ? ' ✓' : ''}</span>`).join('')}</div>
          </div>
          <div class="take-act">
            <button class="btn btn-primary" id="ov-take">${ic('shield')}一键接管</button>
            <a class="btn" href="#/sites">查看网站${ic('chevronRight')}</a>
          </div>
        </div>
      </section>` : ''}

      <section class="card inv-section" id="ov-apps">
        <div class="card-h">
          <h2>${ic('box')}这台机器在运行哪些应用</h2>
          <div class="gap8 ov-deploy-act">
            <button class="btn btn-sm btn-primary" id="ov-deploy">${ic('layers')}一键部署本机应用</button>
            <a class="btn btn-sm btn-ghost" href="#/access">访问方式设置</a>
          </div>
        </div>
        <div class="card-sub">已部署的应用走网关端口（40000 起的高位端口，自动分配），<b>Windows 本机浏览器可直接打开</b>，不用再访问虚拟机的 192.168.174.x 内网地址；还没部署的应用可点右上角「一键部署本机应用」。</div>
        <div class="inv-app-grid">${appCards || '<div class="empty">这台机器暂时没有识别到对外应用</div>'}</div>
      </section>

      <div class="grid g2 inv-two">
        <section class="card inv-section">
          <div class="card-h"><h2>${ic('net')}网卡与 IP 地址</h2><span class="more">${net.length} 张网卡</span></div>
          <div class="card-sub">主 IP 用来访问这台机器的应用；docker0 / br-* 是 Docker 内部网桥，tailscale0 是异地组网地址。</div>
          <div class="nic-grid">${netCards || '<div class="empty">没有取到网卡信息</div>'}</div>
        </section>

        <section class="card inv-section">
          <div class="card-h"><h2>${ic('layers')}这台机器的应用服务</h2><span class="more">应用服务 <b>${appSvcs.length}</b> 个 · 系统基础服务 <b>${sysSvcs.length}</b> 个</span></div>
          <div class="card-sub">下面只列已部署的应用相关服务；系统自带的基础服务单独折叠，避免和你的网站混在一起。</div>
          <div class="tbl-wrap"><table class="tbl svc-table">
            <thead><tr><th>应用服务</th><th>监听端口</th><th>类型</th></tr></thead>
            <tbody>${appSvcRows || '<tr><td colspan="3"><div class="empty">没有识别到应用相关服务</div></td></tr>'}</tbody>
          </table></div>
          ${sysSvcs.length ? `<details class="sys-svc-details"><summary>展开查看 ${sysSvcs.length} 个系统基础服务（不要随便关）</summary>
            <div class="tbl-wrap"><table class="tbl svc-table"><tbody>${sysSvcRows}</tbody></table></div>
          </details>` : ''}
        </section>
      </div>

      <section class="card inv-section">
        <div class="card-h"><h2>${ic('server')}端口 → 应用 → 网址 对照表</h2><span class="more">对外监听 <b>${summary.exposedPorts != null ? summary.exposedPorts : ports.filter(p => p.exposure !== 'loopback').length}</b> 个 · 仅本机 <b>${ports.filter(p => p.exposure === 'loopback').length}</b> 个</span></div>
        <div class="card-sub">每一行是一项正在监听的服务：左边是端口和监听地址，中间是所属应用 / 进程，右边是可直接打开的网址。标「仅本机」的端口只能在本机内部访问，外部请走 Nginx 域名。</div>
        <div class="tbl-wrap"><table class="tbl port-table">
          <thead><tr><th>端口</th><th>监听地址</th><th>应用 / 进程</th><th>服务 / 域名</th><th>访问网址</th><th>暴露范围</th></tr></thead>
          <tbody>${portRows || '<tr><td colspan="6"><div class="empty">没有识别到监听端口</div></td></tr>'}</tbody>
        </table></div>
      </section>

      <section class="card">
        <div class="card-h"><h2>${ic('info')}系统信息</h2><span class="more">${esc(host.hostname || '')}</span></div>
        <dl class="kv kv-2col">
          <dt>操作系统</dt><dd>${esc(host.os || '')}</dd>
          <dt>内核 / 架构</dt><dd>${esc(host.kernel || '')} · ${esc(host.arch || '')}</dd>
          <dt>CPU 型号</dt><dd>${esc(host.cpuModel || '')} · ${host.cores || '-'} 核</dd>
          <dt>角色 / 机型</dt><dd>${esc(roleLabel)}${host.product ? ' · ' + esc(host.product) : ''}</dd>
          <dt>面板版本</dt><dd>星港中枢 ${esc(ov.version || inv.version || '公测版 1.2.2')} · Node ${esc(host.node || '')} · 端口 ${esc(String((ov.panel || {}).port || '-'))}</dd>
          <dt>时区 / 时间</dt><dd>${esc(host.timezone || '')} · ${esc(fmtDate(host.time))}</dd>
        </dl>
      </section>

      <section class="card">
        <div class="card-h"><h2>${ic('refresh')}快捷操作</h2><span class="more">只对当前这台机器生效</span></div>
        <div class="gap8 ov-quick">
          <button class="btn btn-sm" id="ov-refresh2"><span class="ic">${svg('refresh')}</span>刷新数据</button>
          ${nginxSvc ? `<button class="btn btn-sm" id="q-reload"><span class="ic">${svg('refresh')}</span>重载 Nginx</button>` : ''}
          ${active ? `<button class="btn btn-sm" id="q-restart"><span class="ic">${svg('restart')}</span>重启小缘总管</button>
          <button class="btn btn-sm" id="q-backup"><span class="ic">${svg('download')}</span>立即完整备份</button>` : ''}
          <a class="btn btn-sm" href="#/logs"><span class="ic">${svg('file')}</span>查看日志</a>
          <a class="btn btn-sm" href="#/terminal"><span class="ic">${svg('terminal')}</span>打开终端</a>
        </div>
        <div class="ov-footnote">${ic('info')}<span>这里显示的是 <b>${esc(curNode.name || host.hostname || '当前节点')}</b> 的真实数据；在左侧「当前节点」切换后，本页会自动切换到那台机器。</span></div>
      </section>

      ${backups.length ? `<section class="card">
        <div class="card-h"><h2>${ic('download')}最近备份</h2><a class="more" href="#/files">去文件页查看 →</a></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>文件</th><th>类型</th><th class="right">大小</th><th class="right">时间</th></tr></thead><tbody>
          ${backups.map(b => `<tr><td class="mono small">${esc(b.name)}</td><td>${b.type === 'archive' ? badge('完整备份', 'brand') : badge('SQLite', 'ok')}</td><td class="right mono">${esc(fmtBytes(b.size))}</td><td class="right mono small">${esc(fmtTime(b.mtime))}</td></tr>`).join('')}
        </tbody></table></div>
      </section>` : ''}
    </div>`;

    // 绑定
    const refresh = () => refreshPage();
    const ore = $('#ov-refresh', el); if (ore) ore.addEventListener('click', refresh);
    const ore2 = $('#ov-refresh2', el); if (ore2) ore2.addEventListener('click', refresh);
    const osw = $('#ov-switch', el); if (osw) osw.addEventListener('click', () => { if (window.XY_FLEET && window.XY_FLEET.openNodeSwitcher) window.XY_FLEET.openNodeSwitcher(); });
    const odep = $('#ov-deploy', el);
    if (odep) odep.addEventListener('click', async () => {
      if (nodeId === 'all') { toast('请先选择一台节点再部署', 'err'); return; }
      odep.setAttribute('aria-busy', '1'); odep.disabled = true;
      const old = odep.innerHTML; odep.innerHTML = `${ic('refresh')}正在扫描并部署…`;
      toast(isRemote ? '正在更新虚拟机端口转发（约 5 秒）并启动网关…' : '正在扫描主机应用并启动本机访问网关…', 'info', 5000);
      try {
        const r = await api('/access/deploy', { method: 'POST', body: { nodeId } });
        if (X.invalidateAccess) X.invalidateAccess();
        if (X.refreshAccess) await X.refreshAccess(true);
        toast(r.message || '部署完成', r.ok ? 'ok' : 'err', 6000);
        setTimeout(() => { if (X.state.page === 'overview') refreshPage(); }, 600);
      } catch (e) { toast(e.message || '一键部署失败', 'err'); }
      finally { odep.disabled = false; odep.innerHTML = old; }
    });
    const takeBtn = $('#ov-take', el);
    if (takeBtn) takeBtn.addEventListener('click', () => runTakeover(takeBtn));
    const qr = $('#q-restart', el); if (qr) qr.addEventListener('click', async () => {
      const ok = await confirmBox('重启小缘总管', '确定重启 <code>cloudnest</code> 服务吗？', { okText: '重启' });
      if (ok) await doServiceAction('cloudnest', 'restart', qr, () => setTimeout(refreshPage, 800));
    });
    const ql = $('#q-reload', el); if (ql) ql.addEventListener('click', async () => {
      ql.setAttribute('aria-busy', '1');
      try { const r = await api('/sites/nginx', { method: 'POST', body: { action: 'reload' } }); toast(r.message || 'Nginx 已重载', 'ok'); refreshPage(); }
      catch (e) { toast(e.message || '重载失败', 'err'); }
      finally { ql.removeAttribute('aria-busy'); }
    });
    const qb = $('#q-backup', el); if (qb) qb.addEventListener('click', async () => {
      qb.setAttribute('aria-busy', '1');
      try {
        const r = await api('/db/backup-all', { method: 'POST', body: {} });
        openModal({ title: '完整备份完成', html: `<pre class="pre">${esc(r.output || r.message || '')}</pre>`, footer: [{ label: '知道了', cls: 'btn-primary' }], onClose: refreshPage });
      } catch (e) { toast(e.message || '备份失败', 'err'); }
      finally { qb.removeAttribute('aria-busy'); }
    });
  };

    // =====================================================================
  // 网站
  // =====================================================================
  PAGES.sites = async function (el) {
    const d = await api('/sites');
    const cloud = d.cloudnest || {}; const svc = cloud.service || {}; const site = cloud.site; const nginx = d.nginx || {};
    const sites = d.sites || [];
    const mkCheck = (label, ok, text) => `<div class="take-step ${ok ? 'ok' : 'bad'}"><span class="ic">${svg(ok ? 'check' : 'x')}</span><div><b>${esc(label)}</b><span>${esc(text || '')}</span></div></div>`;
    const rows = sites.map(s => {
      const domains = (s.domains || []).length ? s.domains.map(esc).join('<br>') : '<span class="dim">默认站点（未填域名）</span>';
      const ports = (s.ports || []).map(p => `${p.port}${p.ssl ? ' SSL' : ''}`).join('、');
      const target = s.type === 'proxy' ? `<span class="mono small">→ ${esc(s.proxy)}</span>` : (s.type === 'static' ? `<span class="mono small">→ ${esc(s.root)}</span>` : '<span class="dim small">-</span>');
      const typeBadge = s.type === 'proxy' ? badge('反向代理', 'brand') : s.type === 'static' ? badge('静态目录', 'muted') : badge('其他', 'muted');
      const access = (s.domains || []).length ? `<a class="btn btn-xs" href="http://${esc(s.domains[0])}" target="_blank" rel="noopener">${ic('external')}访问</a>` : '';
      return `<tr>
        <td><b>${esc(s.name)}</b>${s.managed ? ' ' + badge('小缘总管', 'ok') : ''}<div class="sub">${esc(s.file)}</div></td>
        <td>${domains}</td>
        <td class="mono">${esc(ports)}</td>
        <td>${typeBadge} ${target}</td>
        <td>${s.ssl ? badge('SSL', 'ok') : badge('未开', 'muted')}</td>
        <td><div class="acts">${access}<button class="btn btn-xs" data-cfg="${esc(s.file)}">${ic('file')}配置</button></div></td>
      </tr>`;
    }).join('');

    el.innerHTML = `<div class="stack">
      <section class="card">
        <div class="card-h"><h2>${ic('globe')}小缘总管 · 接管状态</h2><span class="more">${cloud.checkedAt ? '检测于 ' + esc(fmtTime(cloud.checkedAt)) : ''}</span></div>
        <div class="take-card" style="margin-bottom:12px">
          <div class="take-ico">${svg('globe')}</div>
          <div class="take-main">
            <h2>cloudnest ${svc.active ? badge('运行中', 'ok') : svc.installed ? badge(svc.state || '未运行', 'warn') : badge('未安装', 'muted')}</h2>
            <div class="line">目录 ${esc(cloud.cloudnestDir || '/opt/cloudnest')} ${cloud.dirExists ? '' : '（目录不存在）'} · 数据目录 ${cloud.dataDirExists ? '正常' : '未找到'}</div>
          </div>
          <div class="take-act">
            <button class="btn btn-primary" id="st-take">${ic('shield')}一键接管</button>
            ${svc.installed ? `<button class="btn btn-sm" id="st-restart">${ic('restart')}重启</button>` : ''}
          </div>
        </div>
        <div class="grid g2">
          <div class="take-steps">
            ${mkCheck('systemd 服务 cloudnest', !!svc.installed, svc.installed ? `已安装 · ${svc.enabled ? '开机自启' : '未设开机自启'} · PID ${svc.pid || '-'}` : '未找到 cloudnest.service，请先安装小缘总管 2.6.0')}
            ${mkCheck('本机监听端口', !!svc.listening, svc.listening ? `127.0.0.1:${svc.port} 正在监听` : `127.0.0.1:${svc.port || 3001} 没有监听`)}
          </div>
          <div class="take-steps">
            ${mkCheck('健康检查 /api/health', !!(svc.health && svc.health.ok), svc.health && svc.health.ok ? `HTTP ${svc.health.status} 正常` : ('访问失败：' + ((svc.health && svc.health.error) || '无法连接')))}
            ${mkCheck('Nginx 反向代理', !!site, site ? `${site.file} → ${site.proxy || '静态'}` : '未找到指向小缘总管的站点；点「一键接管」会自动补建')}
          </div>
        </div>
      </section>

      <section class="card">
        <div class="card-h">
          <h2>${ic('server')}Nginx ${nginx.active ? badge('运行中', 'ok') : nginx.available ? badge(nginx.state || '未运行', 'warn') : badge('不可用', 'muted')}</h2>
          <div class="gap8">
            <button class="btn btn-sm" id="ng-test">${ic('check')}测试配置</button>
            <button class="btn btn-sm" id="ng-reload">${ic('refresh')}重载 Nginx</button>
          </div>
        </div>
        <div class="tbl-wrap"><table class="tbl">
          <thead><tr><th>站点</th><th>域名</th><th>监听</th><th>类型 / 目标</th><th>SSL</th><th class="right">操作</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="6"><div class="empty">没有在 Nginx 里找到站点配置（检查 /etc/nginx/sites-enabled 与 conf.d）</div></td></tr>'}</tbody>
        </table></div>
      </section>

      <div class="note">${ic('info')}<div>面板只读取 Nginx 站点配置；点「一键接管」时如果发现小缘总管已安装但没有反代站点，会自动写入 <code>/etc/nginx/sites-available/cloudnest</code>（反代到 127.0.0.1:${esc(String(svc.port || 3001))}），<code>nginx -t</code> 通过才重载，不通过会自动删除回滚。</div></div>
    </div>`;

    const stTake = $('#st-take', el); if (stTake) stTake.addEventListener('click', () => runTakeover(stTake));
    const stRestart = $('#st-restart', el); if (stRestart) stRestart.addEventListener('click', async () => {
      const ok = await confirmBox('重启小缘总管', '确定重启 <code>cloudnest</code> 服务吗？', { okText: '重启' });
      if (ok) await doServiceAction('cloudnest', 'restart', stRestart, () => setTimeout(refreshPage, 800));
    });
    const ngTest = $('#ng-test', el); if (ngTest) ngTest.addEventListener('click', async () => {
      ngTest.setAttribute('aria-busy', '1');
      try {
        const r = await api('/sites/nginx', { method: 'POST', body: { action: 'test' } });
        openModal({ title: r.passed ? 'Nginx 配置检查通过' : 'Nginx 配置有问题', wide: true, html: `<pre class="pre ${r.passed ? '' : 'err'}">${esc(r.output || '')}</pre>`, footer: [{ label: '关闭', cls: 'btn-primary' }] });
      } catch (e) { toast(e.message || '测试失败', 'err'); }
      finally { ngTest.removeAttribute('aria-busy'); }
    });
    const ngReload = $('#ng-reload', el); if (ngReload) ngReload.addEventListener('click', async () => {
      ngReload.setAttribute('aria-busy', '1');
      try {
        const r = await api('/sites/nginx', { method: 'POST', body: { action: 'reload' } });
        toast(r.message || 'Nginx 已重载', 'ok'); refreshPage();
      } catch (e) {
        if (e.data && e.data.output) openModal({ title: '重载失败', wide: true, html: `<pre class="pre err">${esc(e.data.output)}</pre>`, footer: [{ label: '关闭', cls: 'btn-primary' }] });
        else toast(e.message || '重载失败', 'err');
      } finally { ngReload.removeAttribute('aria-busy'); }
    });
    $$('[data-cfg]', el).forEach(b => b.addEventListener('click', async () => {
      const f = b.dataset.cfg;
      b.setAttribute('aria-busy', '1');
      try {
        const r = await api('/sites/config?file=' + encodeURIComponent(f));
        openModal({ title: '站点配置 · ' + f, wide: true, html: `<pre class="pre" style="max-height:60vh">${esc(r.content)}</pre>`, footer: [{ label: '关闭', cls: 'btn-primary' }] });
      } catch (e) { toast(e.message || '读取失败', 'err'); }
      finally { b.removeAttribute('aria-busy'); }
    }));
  };

  // =====================================================================
  // 数据库
  // =====================================================================
  PAGES.db = async function (el) {
    const d = await api('/db');
    const dbs = d.databases || [];
    const backups = d.backups || [];
    const dbCards = dbs.map((db, idx) => `<section class="card">
      <div class="card-h">
        <h2>${ic('db')}${esc(db.name)} ${db.ok ? badge(db.tables.length + ' 张表', 'ok') : badge('无法读取', 'warn')}</h2>
        <div class="gap8">
          <span class="more">${esc(fmtBytes(db.size))} · ${esc(fmtTime(db.mtime))}</span>
          <button class="btn btn-sm btn-primary" data-db-backup="${esc(db.name)}">${ic('download')}备份此库</button>
        </div>
      </div>
      <div class="small muted mono" style="margin:-4px 0 10px;word-break:break-all">${esc(db.path)}</div>
      ${db.ok ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>表 / 视图</th><th>类型</th><th class="right">行数</th></tr></thead><tbody>
        ${db.tables.map(t => `<tr><td class="mono">${esc(t.name)}</td><td>${esc(t.type)}</td><td class="right mono">${t.count != null ? esc(String(t.count)) : '-'}</td></tr>`).join('') || '<tr><td colspan="3" class="empty">库里还没有表</td></tr>'}
      </tbody></table></div>` : `<div class="note warn">${ic('alert')}<div>${esc(db.note || '读取失败')}</div></div>`}
    </section>`).join('');

    el.innerHTML = `<div class="stack">
      <div class="note">${ic('info')}<div>小缘总管用的是 <b>SQLite 单文件数据库</b>（<code>${esc(d.dataDir || '')}</code> 下的 <code>*.db</code>），不需要安装 MySQL。${d.mysql && d.mysql.installed ? '检测到本机装了 MySQL（' + esc(d.mysql.version) + '），但本项目没有用到。' : '本机没有安装 MySQL，正好不用装。'}</div></div>

      ${dbCards || `<section class="card"><div class="empty"><div class="big">${svg('db')}</div><div>没有在 <code>${esc(d.dataDir || '')}</code> 找到 SQLite 数据库文件</div><div class="small mt8">确认小缘总管已安装，或到「文件」里看看 data 目录</div></div></section>`}

      <section class="card">
        <div class="card-h"><h2>${ic('download')}完整备份（data + uploads）</h2>
          <button class="btn btn-primary" id="db-backup-all">${ic('download')}立即完整备份</button>
        </div>
        <div class="card-sub">调用小缘总管自带的 <code class="inline">deploy/backup.sh</code>：把数据库、上传文件打包到 <code class="inline">${esc(d.backupDir || '')}</code>，自动保留最近 14 天。</div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>备份文件</th><th>类型</th><th class="right">大小</th><th class="right">时间</th></tr></thead><tbody>
          ${backups.map(b => `<tr><td class="mono small">${esc(b.name)}</td><td>${b.type === 'archive' ? badge('完整备份', 'brand') : badge('SQLite', 'ok')}</td><td class="right mono">${esc(fmtBytes(b.size))}</td><td class="right mono small">${esc(fmtTime(b.mtime))}</td></tr>`).join('') || '<tr><td colspan="4"><div class="empty">还没有备份。点右上角「立即完整备份」或到「任务计划」加每日自动备份。</div></td></tr>'}
        </tbody></table></div>
      </section>
    </div>`;

    $$('[data-db-backup]', el).forEach(b => b.addEventListener('click', async () => {
      b.setAttribute('aria-busy', '1');
      try { const r = await api('/db/backup', { method: 'POST', body: { name: b.dataset.dbBackup } }); toast(r.message || '备份完成', 'ok'); refreshPage(); }
      catch (e) { toast(e.message || '备份失败', 'err'); b.removeAttribute('aria-busy'); }
    }));
    const all = $('#db-backup-all', el); if (all) all.addEventListener('click', async () => {
      all.setAttribute('aria-busy', '1');
      try {
        const r = await api('/db/backup-all', { method: 'POST', body: {} });
        openModal({ title: '完整备份完成', wide: true, html: `<pre class="pre">${esc(r.output || r.message || '')}</pre>`, footer: [{ label: '知道了', cls: 'btn-primary' }], onClose: refreshPage });
      } catch (e) { toast(e.message || '备份失败', 'err'); }
      finally { all.removeAttribute('aria-busy'); }
    });
  };

  // =====================================================================
  // Docker
  // =====================================================================
  async function dkShowOutput(title, r, okMsg) {
    openModal({
      title: title,
      html: `<div class="note ${r && r.ok === false ? 'warn' : 'info'}">${ic(r && r.ok === false ? 'alert' : 'check')}<div>${esc((r && (r.message || okMsg)) || okMsg || '操作完成')}</div></div>
        ${r && r.output ? `<pre class="pre mt12" style="max-height:260px">${esc(r.output)}</pre>` : ''}
        ${r && r.loaded && r.loaded.length ? `<div class="mt8 small muted">已载入：${r.loaded.map(esc).join('、')}</div>` : ''}`,
      footer: [{ label: '知道了', cls: 'btn-primary' }],
      onClose: () => { if (r && r.ok !== false) setTimeout(refreshPage, 200); },
    });
  }

  function dkOpenRunModal(images, defaultImage) {
    const imgList = (images || []).map(i => `${i.repo}:${i.tag}`);
    const html = `<form id="dk-run-form" class="form-grid" autocomplete="off">
      <div class="note info-note">${ic('info')}<div>填好镜像和容器名即可创建；端口、数据卷、环境变量不需要就留空。创建后容器会立即在后台启动，并设置开机自启（除非手动停止）。</div></div>
      <div class="grid g2 form-two">
        <div class="field"><label>镜像名 <span class="req">*</span></label><input class="input mono" id="dk-image" list="dk-img-list" value="${esc(defaultImage || (imgList[0] || ''))}" placeholder="例如 nginx:latest" required><datalist id="dk-img-list">${imgList.map(x => `<option value="${esc(x)}"></option>`).join('')}</datalist><div class="field-hint">可以是本页已导入的镜像，也可以写 Docker Hub 镜像名（服务器能联网时会自动拉取）。</div></div>
        <div class="field"><label>容器名 <span class="req">*</span></label><input class="input mono" id="dk-name" maxlength="64" placeholder="例如 my-nginx" required><div class="field-hint">只能用字母、数字、下划线、点、短横线，不能和已有容器重名。</div></div>
      </div>
      <div class="grid g2 form-two">
        <div class="field"><label>端口映射（每行一条，格式 宿主机端口:容器端口）</label><textarea class="input mono" id="dk-ports" rows="3" placeholder="8080:80&#10;8443:443"></textarea><div class="field-hint">左边是外面访问的端口，右边是容器里的端口。例如 8080:80 = 浏览器访问服务器 IP:8080 转到容器 80。</div></div>
        <div class="field"><label>数据卷挂载（每行一条，格式 /服务器目录:/容器目录）</label><textarea class="input mono" id="dk-vols" rows="3" placeholder="/srv/myapp/data:/data&#10;/srv/myapp/html:/usr/share/nginx/html:ro"></textarea><div class="field-hint">把容器里的数据保存到服务器磁盘，删容器也不丢数据；路径必须用绝对路径，可加 :ro 只读。</div></div>
      </div>
      <div class="field"><label>环境变量（每行一条，格式 名称=值）</label><textarea class="input mono" id="dk-env" rows="3" placeholder="TZ=Asia/Shanghai&#10;APP_ENV=production"></textarea><div class="field-hint">相当于给容器传配置，例如时区、数据库密码等；不需要就留空。</div></div>
      <pre class="pre dk-run-out" id="dk-run-out" hidden></pre>
    </form>`;
    openModal({
      title: '从镜像创建容器 · RUN CONTAINER', wide: true, html,
      footer: [{ label: '取消', cls: 'btn-ghost' }, { label: '创建并启动', cls: 'btn-primary', onClick: async (btn, close) => {
        const root = btn.closest('.modal');
        const imageEl = $('#dk-image', root), nameEl = $('#dk-name', root), outEl = $('#dk-run-out', root);
        const image = imageEl.value.trim(), name = nameEl.value.trim();
        if (!image) { setFieldError(imageEl, '请填写镜像名，例如 nginx:latest'); imageEl.focus(); return false; }
        if (!/^[A-Za-z0-9][A-Za-z0-9_.\-/:@]{0,200}$/.test(image)) { setFieldError(imageEl, '镜像名格式不对，例如 nginx:latest'); imageEl.focus(); return false; }
        if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(name)) { setFieldError(nameEl, '容器名只能包含字母、数字、下划线、点和短横线，且以字母或数字开头'); nameEl.focus(); return false; }
        const splitLines = (id) => ($(id, root).value || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
        const body = { image, name, ports: splitLines('#dk-ports'), volumes: splitLines('#dk-vols'), env: ($('#dk-env', root).value || '') };
        btn.setAttribute('aria-busy', '1'); btn.textContent = '正在创建…';
        try {
          const r = await api('/docker/run', { method: 'POST', body });
          if (r.ok === false) { outEl.hidden = false; outEl.textContent = (r.message || '创建失败') + (r.output ? '\n\n' + r.output : ''); toast(r.message || '创建失败', 'err', 4500); btn.removeAttribute('aria-busy'); btn.textContent = '创建并启动'; return false; }
          return new Promise((resolve) => { close(); dkShowOutput('容器已创建', r, '容器已创建并启动'); resolve(false); });
        } catch (e) { outEl.hidden = false; outEl.textContent = e.message || '创建失败'; toast(e.message || '创建失败', 'err', 4500); btn.removeAttribute('aria-busy'); btn.textContent = '创建并启动'; return false; }
      } }],
      onMount(body) { setTimeout(() => { const x = $('#dk-name', body); if (x) x.focus(); }, 60); },
    });
  }

  PAGES.docker = async function (el) {
    const d = await api('/docker');
    const impMax = Number(d.importMax || 400 * 1024 * 1024);
    const impMaxLabel = fmtBytes(impMax);
    if (!d.installed || !d.running) {
      const needInstall = !d.installed;
      el.innerHTML = `<div class="stack">
        <section class="card">
          <div class="empty dk-empty">
            <div class="big">${ic('box')}</div>
            <div><b>${needInstall ? '这台服务器还没有安装 Docker' : 'Docker 已安装，但守护进程没有运行'}</b></div>
            <div class="mt8">${esc(d.note || '小缘总管本身是零依赖 Node 项目，不需要 Docker；只有你要运行其它容器服务（例如 Nginx、数据库、Alist 等）时才需要安装。')}</div>
            <div class="mt16 dk-install-btns">
              <button type="button" class="btn btn-primary" id="dk-install">${ic(needInstall ? 'download' : 'play')}${needInstall ? '一键安装 Docker' : '启动 Docker 服务'}</button>
              <button type="button" class="btn" id="dk-refresh">${ic('refresh')}刷新状态</button>
            </div>
            <div class="small muted mt12">安装会执行 apt-get update && apt-get install -y docker.io，并设置开机自启；需要面板服务以 root 运行（星港中枢默认如此）。通常 1–3 分钟。</div>
          </div>
        </section>
        <section class="card dk-help">
          <div class="card-h"><h2>${ic('info')}Docker 是干什么的？</h2></div>
          <ul class="guide-ul">
            <li><b>镜像</b>：软件的“安装包”，可以下载或从别的机器导出一个 .tar 文件上传进来。</li>
            <li><b>容器</b>：用镜像启动出来的一个运行实例；可以启动、停止、重启、删除。</li>
            <li><b>常用流程</b>：安装 Docker → 上传镜像 tar 导入（或直接填 Docker Hub 镜像名）→ 填写端口/目录 → 创建并启动容器。</li>
          </ul>
        </section>
      </div>`;
      const doInstall = async (btn) => {
        const ok = await confirmBox(needInstall ? '一键安装 Docker' : '启动 Docker 服务', needInstall ? '将在这台服务器执行 <code>apt-get update</code> 和 <code>apt-get install -y docker.io</code>，并设置开机自启。安装期间需要联网，可能耗时 1–3 分钟，确定继续吗？' : '将尝试执行 <code>systemctl enable --now docker</code> 启动 Docker 守护进程，确定继续吗？', { okText: needInstall ? '开始安装' : '启动服务' });
        if (!ok) return;
        btn.setAttribute('aria-busy', '1');
        try {
          const r = await api('/docker/install', { method: 'POST', body: {} });
          dkShowOutput('Docker 安装结果', r, 'Docker 已安装并启动');
        } catch (e) { toast(e.message || '安装失败', 'err', 4500); btn.removeAttribute('aria-busy'); }
      };
      const ib = $('#dk-install', el); if (ib) ib.addEventListener('click', () => doInstall(ib));
      const rb = $('#dk-refresh', el); if (rb) rb.addEventListener('click', refreshPage);
      return;
    }

    const containers = d.containers || [], images = d.images || [];
    const runningCount = containers.filter(c => /^up/i.test(c.status || '') || c.state === 'running').length;
    const imgRows = images.map(i => {
      const ref = `${i.repo}:${i.tag}`;
      return `<tr>
        <td><b class="mono">${esc(ref)}</b><div class="sub mono">${esc(i.id || '')}</div></td>
        <td class="mono small">${esc(i.size || '-')}</td>
        <td class="small muted">${esc(i.created || '-')}</td>
        <td class="right"><button type="button" class="btn btn-xs btn-primary dk-use" data-img="${esc(ref)}">${ic('plus')}用它创建容器</button></td>
      </tr>`;
    }).join('');
    const ctRows = containers.map(c => {
      const running = /^up/i.test(c.status || '') || c.state === 'running';
      return `<tr>
        <td><b>${esc(c.name)}</b><div class="sub">${esc(c.runningFor || '')}</div></td>
        <td class="mono small">${esc(c.image)}</td>
        <td>${running ? badge(c.state || 'running', 'ok') : badge(c.state || 'exited', 'muted')}<div class="sub">${esc(c.status || '')}</div></td>
        <td class="mono small">${esc(c.ports || '-')}</td>
        <td><div class="acts">
          ${running ? `<button type="button" class="btn btn-xs dk-act" data-name="${esc(c.name)}" data-act="stop">${ic('stop')}停止</button>` : `<button type="button" class="btn btn-xs dk-act" data-name="${esc(c.name)}" data-act="start">${ic('play')}启动</button>`}
          <button type="button" class="btn btn-xs dk-act" data-name="${esc(c.name)}" data-act="restart">${ic('restart')}重启</button>
          <button type="button" class="btn btn-xs btn-danger dk-act" data-name="${esc(c.name)}" data-act="rm">${ic('trash')}删除</button>
        </div></td>
      </tr>`;
    }).join('');

    el.innerHTML = `<div class="stack dk-page">
      <div class="stats">
        ${statCard(0, 'box', 'Docker 版本', esc(d.version || '-'), '守护进程运行中', null)}
        ${statCard(1, 'layers', '容器数量', `${runningCount}<small> / ${containers.length}</small>`, '运行中 / 全部容器', null)}
        ${statCard(2, 'download', '本地镜像', String(images.length), '可以用它们创建容器', null)}
        ${statCard(3, 'upload', '上传大小上限', esc(impMaxLabel), '单个镜像 tar 文件', null)}
      </div>

      <section class="card dk-import">
        <div class="card-h"><h2>${ic('upload')}上传镜像 tar 包并导入</h2><span class="more">单文件上限 ${esc(impMaxLabel)}</span></div>
        <div class="dk-import-row">
          <input type="file" id="dk-file" accept=".tar,.tar.gz,.tgz,application/x-tar">
          <button type="button" class="btn btn-primary" id="dk-import-btn">${ic('upload')}上传并导入</button>
          <button type="button" class="btn" id="dk-run-top">${ic('plus')}创建容器</button>
          <button type="button" class="btn btn-ghost" id="dk-refresh">${ic('refresh')}刷新</button>
        </div>
        <div class="field-hint dk-import-hint">在别的机器上用 <code>docker save -o 镜像.tar 镜像名</code> 导出 tar 包，然后在这里上传；导入后镜像会出现在下方「本地镜像」列表，点「用它创建容器」填好端口和目录即可启动。上传过程中不要关闭页面。</div>
        <div class="small muted" id="dk-import-state"></div>
      </section>

      <section class="card">
        <div class="card-h"><h2>${ic('download')}本地镜像（${images.length}）</h2><span class="more">docker images</span></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>镜像</th><th>大小</th><th>创建时间</th><th class="right">操作</th></tr></thead><tbody>${imgRows || '<tr><td colspan="4"><div class="empty">还没有本地镜像：可以上传 tar 包，或直接点「创建容器」填写 Docker Hub 镜像名（例如 nginx:latest）。</div></td></tr>'}</tbody></table></div>
      </section>

      <section class="card">
        <div class="card-h"><h2>${ic('box')}容器列表（${containers.length}）</h2><span class="more">docker ps -a</span></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>容器</th><th>镜像</th><th>状态</th><th>端口</th><th>操作</th></tr></thead><tbody>${ctRows || '<tr><td colspan="5"><div class="empty">' + esc(d.note || '目前没有容器') + '</div></td></tr>'}</tbody></table></div>
      </section>

      <section class="card dk-help">
        <div class="card-h"><h2>${ic('info')}Docker 页面怎么用？</h2></div>
        <ul class="guide-ul">
          <li><b>为什么要用 Docker：</b>把软件和它的运行环境打包在一起，装在服务器上不会互相冲突，也不容易弄坏小缘总管。</li>
          <li><b>镜像 → 容器：</b>镜像相当于安装包；容器是用镜像启动的一次实例。删除容器不会删除你挂载到服务器目录里的数据。</li>
          <li><b>上传按钮：</b>点击「选择文件」选一个镜像 tar 包，再点「上传并导入」；导入成功后列表会刷新。</li>
          <li><b>端口映射：</b><code>8080:80</code> 表示访问 <code>http://服务器IP:8080</code> 会转发到容器里的 80 端口；记得防火墙或云安全组放行对应端口。</li>
          <li><b>数据卷：</b><code>/srv/myapp/data:/data</code> 表示容器里的 <code>/data</code> 实际保存在服务器的 <code>/srv/myapp/data</code>，重装/删除容器数据仍在。</li>
          <li><b>安全提醒：</b>容器以 root 运行在服务器上，请只运行可信镜像；删除容器和挂载目录前确认没有重要数据。</li>
        </ul>
      </section>
    </div>`;

    $('#dk-refresh', el).addEventListener('click', refreshPage);
    $('#dk-run-top', el).addEventListener('click', () => dkOpenRunModal(images, ''));
    $$('.dk-use', el).forEach(b => b.addEventListener('click', () => dkOpenRunModal(images, b.dataset.img)));

    const fileEl = $('#dk-file', el), impBtn = $('#dk-import-btn', el), stateEl = $('#dk-import-state', el);
    impBtn.addEventListener('click', async () => {
      const f = fileEl.files && fileEl.files[0];
      if (!f) { toast('请先点击「选择文件」选择镜像 tar 包', 'err'); return; }
      if (f.size > impMax) { toast(`文件 ${fmtBytes(f.size)} 超过上限 ${impMaxLabel}`, 'err', 4200); return; }
      impBtn.setAttribute('aria-busy', '1'); impBtn.disabled = true;
      const oldTxt = impBtn.innerHTML; impBtn.innerHTML = `${ic('upload')}正在上传并导入…`;
      stateEl.textContent = `正在上传 ${f.name}（${fmtBytes(f.size)}），请稍候…`;
      try {
        const res = await fetch((window.XY && XY.apiUrl) ? XY.apiUrl('/docker/import?name=' + encodeURIComponent(f.name)) : ('/api/docker/import?name=' + encodeURIComponent(f.name)), { method: 'POST', headers: { 'X-XY': '1', 'Content-Type': 'application/octet-stream' }, body: f });
        let j = {}; try { j = await res.json(); } catch (_) {}
        if (!res.ok || j.ok === false) { stateEl.textContent = ''; dkShowOutput('镜像导入失败', { ok: false, message: j.message || j.error || ('上传失败（HTTP ' + res.status + '）'), output: j.output || '' }, '导入失败'); }
        else { stateEl.textContent = ''; dkShowOutput('镜像导入成功', j, '镜像已导入'); }
      } catch (e) { stateEl.textContent = ''; toast(e.message || '上传失败，请检查网络后重试', 'err', 4500); }
      finally { impBtn.removeAttribute('aria-busy'); impBtn.disabled = false; impBtn.innerHTML = oldTxt; }
    });

    $$('.dk-act', el).forEach(b => b.addEventListener('click', async () => {
      const name = b.dataset.name, act = b.dataset.act;
      const labels = { start: '启动', stop: '停止', restart: '重启', rm: '删除' };
      if (act !== 'start') {
        const ok = await confirmBox(labels[act] + '容器', act === 'rm' ? `确定<b>删除</b>容器 <code>${esc(name)}</code> 吗？容器内未挂载到服务器目录的数据会一起删除，无法恢复。` : `确定要 <b>${labels[act]}</b> 容器 <code>${esc(name)}</code> 吗？`, { okText: labels[act], danger: act === 'rm' || act === 'stop' });
        if (!ok) return;
      }
      b.setAttribute('aria-busy', '1');
      try {
        const r = await api('/docker/action', { method: 'POST', body: { name, action: act } });
        if (r.ok === false) { dkShowOutput(labels[act] + '容器', r, labels[act] + '失败'); b.removeAttribute('aria-busy'); }
        else { toast(r.message || `已${labels[act]}容器「${name}」`, 'ok'); setTimeout(refreshPage, 350); }
      } catch (e) { toast(e.message || '操作失败', 'err'); b.removeAttribute('aria-busy'); }
    }));
  };

  // =====================================================================
  // 服务
  // =====================================================================
  PAGES.services = async function (el) {
    const d = await api('/services');
    const list = d.services || [];
    const rows = list.map(s => {
      const st = s.active ? badge('运行中', 'ok') : badge(s.available ? (s.installed ? (s.state || '未运行') : '未安装') : '不可用', s.installed ? 'warn' : 'muted');
      const dis = s.name === 'xy-panel' ? ' disabled' : (!s.installed ? ' disabled' : '');
      return `<tr>
        <td><b>${esc(s.name)}</b><div class="sub">${esc(s.unitFile || '')}</div></td>
        <td>${st}<div class="sub">${esc(s.since || '')}</div></td>
        <td>${s.installed ? (s.enabled ? badge('已启用', 'ok') : badge('未启用', 'muted')) : badge('-', 'muted')}</td>
        <td class="mono">${s.pid || '-'}</td>
        <td class="mono">${s.port ? esc(String(s.port)) : '-'}</td>
        <td><div class="acts">
          <button class="btn btn-xs" data-svc="${esc(s.name)}" data-act="start"${dis || (s.active ? ' disabled' : '')}>${ic('play')}启动</button>
          <button class="btn btn-xs" data-svc="${esc(s.name)}" data-act="restart"${dis}>${ic('restart')}重启</button>
          <button class="btn btn-xs btn-danger" data-svc="${esc(s.name)}" data-act="stop"${dis || (!s.active ? ' disabled' : '')}>${ic('stop')}停止</button>
          <button class="btn btn-xs" data-svc-log="${esc(s.name)}">${ic('file')}日志</button>
        </div></td>
      </tr>`;
    }).join('');
    el.innerHTML = `<div class="stack">
      <div class="note">${ic('info')}<div>这里管理三个 systemd 服务：<code>cloudnest</code>（小缘总管）、<code>nginx</code>（网站入口）、<code>xy-panel</code>（面板自己，不能在页面里停自己，请用终端）。停止 nginx 会让网站打不开，操作前请确认。</div></div>
      <section class="card">
        <div class="card-h"><h2>${ic('layers')}服务列表</h2><span class="more">systemctl 控制</span></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>服务</th><th>状态</th><th>开机自启</th><th>PID</th><th>端口</th><th class="right">操作</th></tr></thead><tbody>${rows || '<tr><td colspan="6" class="empty">没有服务数据</td></tr>'}</tbody></table></div>
      </section>
    </div>`;
    $$('[data-svc][data-act]', el).forEach(b => b.addEventListener('click', async () => {
      const name = b.dataset.svc, act = b.dataset.act;
      const labels = { start: '启动', stop: '停止', restart: '重启' };
      const ok = await confirmBox(labels[act] + '服务', `确定要 <b>${labels[act]}</b> <code>${esc(name)}</code> 吗？`, { okText: labels[act], danger: act === 'stop' });
      if (!ok) return;
      await doServiceAction(name, act, b, () => setTimeout(refreshPage, 900));
    }));
    $$('[data-svc-log]', el).forEach(b => b.addEventListener('click', () => showServiceLogs(b.dataset.svcLog, 200)));
  };

  // =====================================================================
  // 监控
  // =====================================================================
  function drawChart(canvas, points, seriesList, opts) {
    opts = opts || {};
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.max(240, canvas.clientWidth || 300), H = canvas.clientHeight || 150;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const padL = 46, padR = 10, padT = 10, padB = 18;
    const pw = W - padL - padR, ph = H - padT - padB;
    const n = points.length;
    // 最大值
    let maxV = 0;
    seriesList.forEach(s => s.data.forEach(v => { if (Number.isFinite(v) && v > maxV) maxV = v; }));
    if (opts.max != null) maxV = Math.max(opts.max, maxV * 0.0); else maxV = maxV <= 0 ? 1 : maxV * 1.15;
    if (maxV <= 0) maxV = 1;
    // 网格
    ctx.font = '10px ui-monospace, Menlo, Consolas, monospace';
    ctx.textBaseline = 'middle';
    for (let g = 0; g <= 4; g++) {
      const y = padT + ph - (ph * g / 4);
      ctx.strokeStyle = 'rgba(243,240,233,.075)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(padL, y + .5); ctx.lineTo(W - padR, y + .5); ctx.stroke();
      const val = maxV * g / 4;
      ctx.fillStyle = 'rgba(155,149,138,.92)';
      ctx.textAlign = 'right';
      ctx.fillText(opts.fmt ? opts.fmt(val) : String(Math.round(val)), padL - 6, y);
    }
    if (n < 2) {
      ctx.fillStyle = 'rgba(155,149,138,.78)'; ctx.textAlign = 'center';
      ctx.fillText('正在采样…', W / 2, H / 2);
      return;
    }
    const xAt = (i) => padL + pw * (i / Math.max(1, 240 - 1) * (240 - 1) / Math.max(1, n > 240 ? n - 1 : 239));
    // 用固定 240 点宽度：最新点贴右边
    const xPos = (i) => padL + pw - (n - 1 - i) * (pw / Math.max(1, (opts.window || 120) - 1));
    const clipLeft = Math.max(padL, xPos(0));
    // 时间标签（数据点少时避免挤在一起）
    ctx.fillStyle = 'rgba(155,149,138,.82)'; ctx.textBaseline = 'top';
    const cand = [
      { i: 0, align: 'left' },
      { i: Math.floor((n - 1) / 2), align: 'center' },
      { i: n - 1, align: 'right' },
    ].map(c => ({ ...c, x: Math.min(W - padR - 2, Math.max(padL + 2, xPos(c.i))) }));
    let lastX = -999;
    for (let k = 0; k < cand.length; k++) {
      const c = cand[k];
      if (k < cand.length - 1 && Math.abs(cand[cand.length - 1].x - c.x) < 64) continue;
      if (c.x - lastX < 64 && k < cand.length - 1) continue;
      const d = new Date(points[c.i]);
      const label = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      ctx.textAlign = c.align;
      ctx.fillText(label, c.x, H - padB + 5);
      lastX = c.x;
    }
    seriesList.forEach(s => {
      ctx.save();
      ctx.beginPath(); ctx.rect(padL, 0, pw, H); ctx.clip();
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = xPos(i), v = Math.max(0, Number(s.data[i]) || 0);
        const y = padT + ph - ph * Math.min(1, v / maxV);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = s.color; ctx.lineWidth = 1.8; ctx.lineJoin = 'round';
      ctx.shadowColor = s.color; ctx.shadowBlur = 0;
      ctx.stroke();
      ctx.shadowBlur = 0;
      if (s.fill) {
        ctx.lineTo(xPos(n - 1), padT + ph); ctx.lineTo(xPos(0), padT + ph); ctx.closePath();
        const grd = ctx.createLinearGradient(0, padT, 0, padT + ph);
        grd.addColorStop(0, s.fill); grd.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grd; ctx.fill();
      }
      ctx.restore();
    });
  }

  PAGES.monitor = async function (el) {
    el.innerHTML = `<div class="stack">
      <div class="stats" id="mon-stats">
        ${statCard(0, 'cpu', 'CPU 使用率', '<span id="mv-cpu">-</span><small>%</small>', '', 0)}
        ${statCard(1, 'mem', '内存使用', '<span id="mv-mem">-</span><small>%</small>', '', 0)}
        ${statCard(2, 'pulse', '1 分钟负载', '<span id="mv-load">-</span>', '', null)}
        ${statCard(3, 'net', '下行', '<span id="mv-rx" style="font-size:19px">-</span>', '', null, null, '上行 <span id="mv-tx">-</span>')}
      </div>
      <div class="grid g2">
        <section class="card chart-card"><div class="chart-meta"><b>CPU 使用率 <span style="font-size:12px">%</span></b><span>每 3 秒采样 · 最近 12 分钟</span></div><canvas id="ch-cpu"></canvas></section>
        <section class="card chart-card"><div class="chart-meta"><b>内存使用 <span style="font-size:12px">%</span></b><span>已用 / 总量</span></div><canvas id="ch-mem"></canvas></section>
        <section class="card chart-card"><div class="chart-meta"><b>网络流量</b><span><i style="color:#ff8a3d">━</i> 下行 &nbsp; <i style="color:#c8c3b8">━</i> 上行（B/s）</span></div><canvas id="ch-net"></canvas></section>
        <section class="card chart-card"><div class="chart-meta"><b>系统负载</b><span>1 分钟平均</span></div><canvas id="ch-load"></canvas></section>
      </div>
      <section class="card">
        <div class="card-h"><h2>${ic('cpu')}占用最高的进程</h2><span class="more">按 CPU 排序 · 前 12 个</span></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>PID</th><th>进程</th><th class="right">CPU %</th><th class="right">内存 %</th><th class="right">内存占用</th></tr></thead><tbody id="mon-procs"><tr><td colspan="5"><div class="empty">加载中…</div></td></tr></tbody></table></div>
      </section>
    </div>`;

    const canvases = { cpu: $('#ch-cpu', el), mem: $('#ch-mem', el), net: $('#ch-net', el), load: $('#ch-load', el) };
    function applyMetrics(m) {
      const pts = m.points || [];
      const latest = m.latest || {};
      const setTxt = (id, v) => { const n = $(id, el); if (n) n.textContent = v; };
      setTxt('#mv-cpu', String(pctNum(latest.cpu)));
      setTxt('#mv-mem', String(pctNum(latest.mem)));
      setTxt('#mv-load', pctNum(latest.load).toFixed(2));
      setTxt('#mv-rx', fmtRate(latest.rx || 0));
      setTxt('#mv-tx', fmtRate(latest.tx || 0));
      // bars
      const bars = $$('.stat .bar', el);
      if (bars[0]) { bars[0].className = 'bar ' + pctClass(latest.cpu); const i = bars[0].querySelector('i'); if (i) i.style.width = Math.min(100, pctNum(latest.cpu)) + '%'; }
      if (bars[1]) { bars[1].className = 'bar ' + pctClass(latest.mem); const i = bars[1].querySelector('i'); if (i) i.style.width = Math.min(100, pctNum(latest.mem)) + '%'; }
      const times = pts.map(p => p.t);
      drawChart(canvases.cpu, times, [{ color: '#ff8a3d', data: pts.map(p => p.cpu), fill: 'rgba(255,138,61,.2)' }], { max: 100, fmt: v => Math.round(v) + '%', window: 120 });
      drawChart(canvases.mem, times, [{ color: '#ffbf8a', data: pts.map(p => p.mem), fill: 'rgba(255,191,138,.18)' }], { max: 100, fmt: v => Math.round(v) + '%', window: 120 });
      drawChart(canvases.net, times, [
        { color: '#ff8a3d', data: pts.map(p => p.rx), fill: 'rgba(255,138,61,.16)' },
        { color: '#c8c3b8', data: pts.map(p => p.tx), fill: 'rgba(200,195,184,.1)' },
      ], { window: 120, fmt: v => fmtBytes(v) });
      drawChart(canvases.load, times, [{ color: '#ff8a3d', data: pts.map(p => p.load), fill: 'rgba(255,138,61,.14)' }], { window: 120, fmt: v => (v >= 10 ? String(Math.round(v)) : v >= 1 ? v.toFixed(1) : v.toFixed(2)) });
    }
    function applyProcs(list) {
      const tb = $('#mon-procs', el); if (!tb) return;
      if (!list || !list.length) { tb.innerHTML = '<tr><td colspan="5"><div class="empty">没有拿到进程列表</div></td></tr>'; return; }
      tb.innerHTML = list.map(p => `<tr><td class="mono">${p.pid}</td><td><b>${esc(p.name)}</b></td><td class="right mono">${esc(String(p.cpu))}</td><td class="right mono">${esc(String(p.mem))}</td><td class="right mono">${esc(fmtBytes(p.rss))}</td></tr>`).join('');
    }
    async function tick() {
      try {
        const [m, p] = await Promise.all([api('/metrics'), api('/processes')]);
        applyMetrics(m); applyProcs(p.processes || []);
      } catch (_) {}
    }
    await tick();
    every(tick, 3000);
  };

  // =====================================================================
  // 安全中心
  // =====================================================================
  function secAiResultHtml(r, blocked) {
    const riskCls = r.risk === '高' ? 'danger' : r.risk === '中' ? 'warn' : 'ok';
    return `<div class="ai-result">
      <div class="ai-res-head"><span class="badge ${riskCls}">风险等级：${esc(r.risk || '中')}</span><span class="small muted">模型 ${esc(r.model || '-')} · 分析 ${esc(r.analyzedAt ? fmtTime(r.analyzedAt) : '-')}</span></div>
      ${r.summary ? `<p class="ai-summary">${esc(r.summary)}</p>` : ''}
      ${r.snapshot ? `<div class="ai-snap small muted">快照：请求 ${esc(String(r.snapshot.totalRequests || 0))} 次 · 错误率 ${esc(String(r.snapshot.errorRate || 0))}% · SSH 失败 ${esc(String(r.snapshot.sshFailed || 0))} 次 · 已封禁 ${esc(String(r.snapshot.blocked || 0))} 个 IP</div>` : ''}
      ${(r.findings && r.findings.length) ? `<div class="ai-block"><b>${ic('alert')}发现的问题</b><ul>${r.findings.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
      ${(r.suggestions && r.suggestions.length) ? `<div class="ai-block"><b>${ic('shield')}建议操作</b><ul>${r.suggestions.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
      ${(r.blockIps && r.blockIps.length) ? `<div class="ai-block"><b>${ic('lock')}建议封禁的 IP</b><div class="ai-ips">${r.blockIps.map(ip => blocked.includes(ip) ? `<span class="tag">${esc(ip)} · 已封禁</span>` : `<button type="button" class="btn btn-xs btn-danger df-block" data-ip="${esc(ip)}">${ic('lock')}封禁 ${esc(ip)}</button>`).join('')}</div><div class="small muted mt8">研判结果只作建议，不会自动封禁；你点击后才会写入 Nginx 黑名单。</div></div>` : ''}
      <div class="small muted mt8">安全研判基于当前安全快照与访问日志，不替代专业安全审计；遇到大流量 DDoS 请同时联系云厂商清洗流量。</div>
    </div>`;
  }

  PAGES.security = async function (el) {
    const [d, dfRes] = await Promise.all([api('/security'), api('/defense')]);
    const ports = d.ports || []; const ufw = d.ufw || {}; const failed = d.failed || { count: 0, top: [] }; const logins = d.logins || { lines: [] }; const blocked = d.blocked || [];
    const cfg = dfRes.config || {}; const ai = cfg.ai || {};
    const df = dfRes.status || {};
    const sys = df.sysctl || {}; const f2b = df.fail2ban || {}; const flood = df.flood || {};
    const portRows = ports.map(p => `<tr>
      <td class="mono">${esc(p.addr)}:${p.port}</td>
      <td>${esc(p.process || '-')}</td>
      <td class="mono">${p.pid || '-'}</td>
    </tr>`).join('');
    const failRows = (failed.top || []).map(x => `<tr>
      <td class="mono">${esc(x.ip)}</td><td class="mono">${x.count}</td>
      <td class="right">${blocked.includes(x.ip) ? badge('已封禁', 'danger') : `<button class="btn btn-xs btn-danger" data-block="${esc(x.ip)}">${ic('lock')}封禁</button>`}</td>
    </tr>`).join('');
    const blockedRows = blocked.map(ip => `<tr><td class="mono">${esc(ip)}</td><td class="right"><button class="btn btn-xs" data-unblock="${esc(ip)}">${ic('check')}解封</button></td></tr>`).join('');

    el.innerHTML = `<div class="stack security-page">
      <div class="stats">
        ${statCard(0, 'shield', 'UFW 防火墙', ufw.available ? (ufw.active ? '已开启' : '未开启') : '不可用', ufw.available ? (ufw.active ? '入站默认拦截' : '可到终端 ufw enable') : '未安装 ufw', null)}
        ${statCard(1, 'net', '监听端口', String(ports.length), 'TCP 正在监听的端口', null)}
        ${statCard(2, 'alert', 'SSH 失败尝试', String(failed.count || 0), '近 7 天（' + (failed.source || '日志') + '）', null)}
        ${statCard(3, 'lock', '已封禁 IP', String(blocked.length), '由面板写入 Nginx', null)}
      </div>

      <section class="card traffic-card" id="trafficCard">
        <div class="card-h"><h2>${ic('globe')}流量查看 · 谁在访问 / 是否攻击</h2>
          <div class="traffic-head-right">
            <div class="tabs traffic-range" id="trafficRange">
              <button class="tab" data-range="1h">1 小时</button>
              <button class="tab" data-range="6h">6 小时</button>
              <button class="tab active" data-range="24h">24 小时</button>
              <button class="tab" data-range="7d">7 天</button>
            </div>
            <button class="btn btn-sm" id="trafficRefresh">${ic('refresh')}刷新</button>
          </div>
        </div>
        <div id="trafficBody"><div class="loading"><span class="spinner"></span>正在统计面板访问与 Nginx 日志…</div></div>
      </section>

      <div class="grid g2 sec-ai-grid">
        <section class="card ai-card">
          <div class="card-h"><h2>${ic('pulse')}安全研判助手</h2><span class="badge ${ai.hasKey ? 'ok' : 'muted'}">${ai.hasKey ? '已配置模型' : '未配置接口'}</span></div>
          <div class="note info-note">${ic('info')}<div>填一个兼容常见模型服务的接口（DeepSeek、智谱 GLM、通义、Kimi、本地 Ollama 等都可以），读取当前端口 / SSH / WAF 快照并给出研判与封禁建议。<b>研判结果只作参考，不会自动修改防火墙或封禁 IP</b>；点击「开始安全体检」时会先自动保存下面填写的配置。</div></div>
          <div class="form-grid mt12">
            <div class="grid g2 form-two">
              <div class="field"><label>接口 Base URL</label><input class="input mono" id="df-base" value="${esc(ai.baseUrl || '')}" placeholder="https://api.deepseek.com/v1"><div class="field-hint">DeepSeek：<code>https://api.deepseek.com/v1</code>；智谱：<code>https://open.bigmodel.cn/api/paas/v4</code>；Ollama 本机：<code>http://127.0.0.1:11434/v1</code>。不要写到 /chat/completions。</div></div>
              <div class="field"><label>模型名称</label><input class="input mono" id="df-model" value="${esc(ai.model || '')}" placeholder="deepseek-chat / glm-4-flash"><div class="field-hint">写服务商控制台里显示的模型 ID，例如 <code>deepseek-chat</code>、<code>glm-4-flash</code>、<code>qwen-plus</code>。</div></div>
            </div>
            <div class="field"><label>API Key</label><input class="input mono" id="df-key" type="password" autocomplete="new-password" placeholder="${esc(ai.hasKey ? ('已保存：' + (ai.apiKeyMasked || '••••') + '（留空不修改）') : '粘贴你的 API Key')}"><div class="field-hint">Key 只保存在本机 <code>data/defense.json</code>（权限 600），页面只显示脱敏值。公共电脑用完建议清空，或点下方「清除已保存的 Key」。</div></div>
            <div class="gap8 df-ai-actions">
              <button type="button" class="btn btn-primary" id="df-ai-check">${ic('pulse')}安全体检</button>
              <button type="button" class="btn" id="df-save">${ic('check')}保存 接口配置</button>
              ${ai.hasKey ? `<button type="button" class="btn btn-ghost" id="df-clear-key">${ic('trash')}清除已保存的 Key</button>` : ''}
            </div>
          </div>
          <div id="df-ai-result" class="df-ai-result mt12">
            <div class="empty small muted">还没有体检结果。填好接口地址、模型名和 API Key 后，点「安全体检」。</div>
          </div>
        </section>

        <section class="card def-card">
          <div class="card-h"><h2>${ic('shield')}抗攻击加固</h2><span class="badge ${sys.hardened ? 'ok' : 'warn'}">${sys.hardened ? '内核已加固' : '尚未加固'}</span></div>
          <div class="def-list">
            <div class="def-row"><span class="def-k">面板请求限速</span><span class="def-v">${cfg.enabled && cfg.floodGuard ? badge('已开启', 'ok') : badge('未开启', 'muted')}<small>每 IP 每 ${esc(String(flood.windowSec || 60))} 秒最多 ${esc(String(flood.limit || 1200))} 次请求；超限返回 429</small></span></div>
            <div class="def-row"><span class="def-k">SYN Cookie / 连接队列加固</span><span class="def-v">${sys.hardened ? badge('已生效', 'ok') : badge('未生效', 'warn')}<small>syncookies=${esc((sys.vals || {}).tcp_syncookies || '-')} · synack_retries=${esc((sys.vals || {}).tcp_synack_retries || '-')} · backlog=${esc((sys.vals || {}).tcp_max_syn_backlog || '-')} · somaxconn=${esc((sys.vals || {}).somaxconn || '-')}</small></span></div>
            <div class="def-row"><span class="def-k">fail2ban（SSH 防暴力破解）</span><span class="def-v">${f2b.active ? badge('运行中', 'ok') : f2b.installed ? badge(f2b.state || '未运行', 'warn') : badge('未安装', 'muted')}<small>${f2b.active ? '10 分钟内 SSH 失败 5 次，自动封禁来源 IP 1 小时' : '安装后自动保护 SSH 登录，规则写入 /etc/fail2ban/jail.d/'}</small></span></div>
            <div class="def-row"><span class="def-k">UFW 防火墙</span><span class="def-v">${ufw.available ? (ufw.active ? badge('已开启', 'ok') : badge('未开启', 'warn')) : badge('不可用', 'muted')}<small>面板不直接改防火墙规则，避免把你锁在门外；放行端口到终端操作</small></span></div>
          </div>
          <div class="gap8 mt12 def-actions">
            <button type="button" class="btn btn-primary" id="df-harden">${ic('shield')}一键抗攻击加固</button>
            <button type="button" class="btn" id="df-f2b">${ic('lock')}${f2b.installed ? '启用 / 修复 fail2ban' : '安装并启用 fail2ban'}</button>
            <button type="button" class="btn btn-ghost" id="df-refresh">${ic('refresh')}刷新状态</button>
          </div>
          <div class="note mt12">${ic('info')}<div><b>能防什么：</b>请求限速可挡住脚本高频刷面板；内核加固缓解 SYN Flood / 半连接耗尽；fail2ban 自动封 SSH 爆破来源。<b>防不了什么：</b>超过带宽的大流量 DDoS 需要云厂商流量清洗、CDN 或临时关闭源站；本页面不会关闭你的网站。</div></div>
        </section>
      </div>

      <div class="grid g2">
        <section class="card">
          <div class="card-h"><h2>${ic('net')}监听端口</h2><span class="more">ss -ltnp</span></div>
          <div class="tbl-wrap"><table class="tbl"><thead><tr><th>地址:端口</th><th>进程</th><th>PID</th></tr></thead><tbody>${portRows || '<tr><td colspan="3"><div class="empty">没有读到端口信息</div></td></tr>'}</tbody></table></div>
        </section>

        <section class="card">
          <div class="card-h"><h2>${ic('lock')}封禁名单</h2><span class="more">${esc(d.denyFile || '')}</span></div>
          ${blockedRows ? `<div class="tbl-wrap"><table class="tbl"><tbody>${blockedRows}</tbody></table></div>` : '<div class="empty">还没有封禁任何 IP。在「WAF 防护」、体检建议或下方失败来源里点「封禁」即可。</div>'}
          <div class="note mt12">${ic('info')}<div>封禁 = 在 <code>xy-panel-deny.conf</code> 写入 <code>deny IP;</code> 并自动 <code>nginx -t</code> + 重载，不会动 Nginx 原来的配置。</div></div>
        </section>
      </div>

      <div class="grid g2">
        <section class="card">
          <div class="card-h"><h2>${ic('alert')}SSH 失败尝试来源</h2><span class="more">${failed.source && failed.source !== 'none' ? '来源 ' + esc(failed.source) : '暂无记录'}</span></div>
          <div class="tbl-wrap"><table class="tbl"><thead><tr><th>IP</th><th>次数</th><th class="right">操作</th></tr></thead><tbody>${failRows || '<tr><td colspan="3"><div class="empty">近 7 天没有读到 SSH 失败记录（或日志不存在）</div></td></tr>'}</tbody></table></div>
        </section>
        <section class="card">
          <div class="card-h"><h2>${ic('terminal')}最近 SSH 登录</h2><span class="more">last -n 10</span></div>
          <pre class="pre" style="max-height:240px">${esc(logins.lines && logins.lines.length ? logins.lines.join('\n') : '没有登录记录')}</pre>
        </section>
      </div>

      <section class="card">
        <div class="card-h"><h2>${ic('shield')}UFW 防火墙规则</h2><span class="more">${ufw.available ? (ufw.active ? '状态：已开启' : '状态：未开启') : '未安装 ufw'}</span></div>
        <pre class="pre" style="max-height:220px">${esc(ufw.text || '未安装 ufw，或读取失败。可以到「终端」执行 sudo apt install -y ufw 后再启用。')}</pre>
        <div class="note mt12">${ic('info')}<div>为了不把你锁在门外，面板不直接改防火墙规则。放行端口请到「终端」：<code>sudo ufw allow 8787/tcp</code>（面板端口）、<code>sudo ufw allow 'Nginx Full'</code>。</div></div>
      </section>
    </div>`;

    const aiResEl = $('#df-ai-result', el);
    function bindAiBlockButtons() { $$('.df-block', aiResEl).forEach(b => b.addEventListener('click', () => blockIp(b.dataset.ip, b))); }
    function configBody() {
      const body = { aiBaseUrl: ($('#df-base', el).value || '').trim(), aiModel: ($('#df-model', el).value || '').trim() };
      const key = ($('#df-key', el).value || '').trim(); if (key) body.aiApiKey = key;
      return body;
    }
    $('#df-save', el).addEventListener('click', async (ev) => {
      const btn = ev.currentTarget; btn.setAttribute('aria-busy', '1');
      try { const r = await api('/defense/config', { method: 'POST', body: configBody() }); toast(r.message || '已保存', 'ok'); setTimeout(refreshPage, 300); }
      catch (e) { toast(e.message || '保存失败', 'err', 4200); btn.removeAttribute('aria-busy'); }
    });
    const clearBtn = $('#df-clear-key', el);
    if (clearBtn) clearBtn.addEventListener('click', async () => {
      const ok = await confirmBox('清除 API Key', '确定删除保存在服务器上的 API Key 吗？删除后 安全体检将无法调用模型。', { okText: '清除', danger: true });
      if (!ok) return;
      try { await api('/defense/config', { method: 'POST', body: { clearAiKey: true } }); toast('已清除 API Key', 'ok'); setTimeout(refreshPage, 300); }
      catch (e) { toast(e.message || '清除失败', 'err'); }
    });
    $('#df-ai-check', el).addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      const base = ($('#df-base', el).value || '').trim(), model = ($('#df-model', el).value || '').trim(), key = ($('#df-key', el).value || '').trim();
      if (!base || !model) { toast('请先填写 模型接口 Base URL 和模型名称（API Key 若已保存可留空）', 'err', 4200); return; }
      if (!ai.hasKey && !key) { toast('请先填写 API Key，或先保存 接口配置', 'err', 4200); return; }
      btn.setAttribute('aria-busy', '1'); btn.disabled = true;
      aiResEl.innerHTML = '<div class="loading"><span class="spinner"></span>正在分析当前安全快照，最长约 35 秒…</div>';
      try {
        await api('/defense/config', { method: 'POST', body: configBody() });
        const r = await api('/defense/ai-check', { method: 'POST', body: {} });
        aiResEl.innerHTML = secAiResultHtml(r, blocked);
        bindAiBlockButtons();
        toast('安全体检完成', 'ok');
      } catch (e) {
        aiResEl.innerHTML = `<div class="note warn">${ic('alert')}<div>${esc(e.message || '安全体检失败')}</div></div>`;
      } finally { btn.removeAttribute('aria-busy'); btn.disabled = false; }
    });
    $('#df-harden', el).addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      const ok = await confirmBox('一键抗攻击加固', '将写入 <code>/etc/sysctl.d/99-stellar-defense.conf</code> 并执行 <code>sysctl -p</code> 立即生效：开启 SYN Cookie、缩短半连接保留、提高连接队列、限制 ICMP 广播等。<br>这些是内核网络参数，不会重启服务，也不会删除数据。', { okText: '开始加固' });
      if (!ok) return;
      btn.setAttribute('aria-busy', '1');
      try { const r = await api('/defense/harden', { method: 'POST', body: {} }); dkShowOutput('抗攻击加固结果', r, '内核加固完成'); }
      catch (e) { toast(e.message || '加固失败', 'err', 4500); btn.removeAttribute('aria-busy'); }
    });
    $('#df-f2b', el).addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      const ok = await confirmBox('fail2ban', '将' + (f2b.installed ? '写入 SSH 防护规则并启用' : '执行 apt 安装 fail2ban，写入 SSH 防护规则并设置开机自启') + '：10 分钟内 SSH 密码失败 5 次，自动封禁来源 IP 1 小时。<br>安装可能需要 1–2 分钟，确定继续吗？', { okText: f2b.installed ? '启用 fail2ban' : '安装并启用' });
      if (!ok) return;
      btn.setAttribute('aria-busy', '1');
      try { const r = await api('/defense/fail2ban', { method: 'POST', body: {} }); dkShowOutput('fail2ban 结果', r, 'fail2ban 已启用'); }
      catch (e) { toast(e.message || '安装失败', 'err', 4500); btn.removeAttribute('aria-busy'); }
    });
    $('#df-refresh', el).addEventListener('click', refreshPage);

    $$('[data-block]', el).forEach(b => b.addEventListener('click', () => blockIp(b.dataset.block, b)));
    $$('[data-unblock]', el).forEach(b => b.addEventListener('click', () => unblockIp(b.dataset.unblock, b)));

    // 公测版 1.2.2：安全中心 · 流量查看 / 攻击来源 / 流量雷达
    const trafficBody = $('#trafficBody', el);
    let trafficRange = '24h';
    async function loadTraffic(range) {
      trafficRange = range || trafficRange;
      $$('#trafficRange .tab', el).forEach(t => t.classList.toggle('active', t.dataset.range === trafficRange));
      trafficBody.innerHTML = '<div class="loading"><span class="spinner"></span>正在统计访问来源与攻击特征…</div>';
      let tr;
      try { tr = await api('/security/traffic?range=' + encodeURIComponent(trafficRange)); }
      catch (e) { trafficBody.innerHTML = `<div class="note warn">${ic('alert')}<div>读取流量失败：${esc(e.message || '未知错误')}</div></div>`; return; }
      const sus = tr.suspects || [];
      const trustedList = tr.trustedIps || [];
      const recent = tr.recent || [];
      const srcText = (tr.sources || []).map(s => `${esc(s.name)} ${Number(s.count || 0)} 条`).join(' · ');
      const susRows = sus.map(x => {
        const attacks = (x.attacks || []).length ? x.attacks.map(a => badge(a, 'danger')).join(' ') : badge(x.errors >= 12 ? '高频错误' : '访问异常', 'warn');
        return `<tr>
          <td><div class="mono">${esc(x.ip)}</div><div class="small muted">${x.rdns ? '反向 DNS：' + esc(x.rdns) : '反向 DNS：无记录 / 内网地址'}</div></td>
          <td>${attacks}<div class="small muted mt4">最近 ${Number(x.lastStatus || 0)} · ${esc(x.lastMethod || '')} <code>${esc(x.lastPath || '')}</code></div></td>
          <td class="mono">${Number(x.count || 0)} 次<div class="small muted">攻击 ${Number(x.attackCount || 0)} · 错误 ${Number(x.errors || 0)}</div></td>
          <td class="small">${esc(String(x.ua || '').slice(0, 90) || '-')}</td>
          <td class="right"><div class="traffic-acts"><button class="btn btn-xs btn-trust" data-trust="${esc(x.ip)}" title="授信后不再计为疑似攻击，仍保留访问记录">${ic('shield')}信任</button>${x.blocked ? `<button class="btn btn-xs" data-unblock="${esc(x.ip)}">${ic('check')}解封</button>` : `<button class="btn btn-xs btn-danger" data-block="${esc(x.ip)}">${ic('lock')}封禁</button>`}</div></td>
        </tr>`;
      }).join('');
      const trustedRows = trustedList.map(x => `<tr>
        <td><div class="mono">${esc(x.ip)}</div><div class="small muted">${esc(x.note || '手动授信 · 不计入疑似攻击')}</div></td>
        <td>${badge(x.builtin ? '自动授信' : '已授信', 'ok')}${x.blocked ? ' ' + badge('已封禁', 'danger') : ''}<div class="small muted mt4">不计入疑似攻击 / 异常来源</div></td>
        <td class="mono">${Number(x.count || 0)} 次<div class="small muted">错误 ${Number(x.errors || 0)} 次</div></td>
        <td class="right">${x.builtin ? '<span class="small muted">固定授信</span>' : `<div class="traffic-acts"><button class="btn btn-xs" data-untrust="${esc(x.ip)}">${ic('x')}取消信任</button><button class="btn btn-xs btn-danger" data-block="${esc(x.ip)}">${ic('lock')}封禁</button></div>`}</td>
      </tr>`).join('');
      const recentRows = recent.slice(0, 40).map(r => `<tr>
        <td class="mono small">${esc(fmtTime ? fmtTime(r.time) : r.time)}</td>
        <td class="mono">${esc(r.ip)}</td>
        <td class="small">${esc(r.method || '')} <code>${esc(r.path || '')}</code></td>
        <td>${r.status >= 500 ? badge(String(r.status), 'danger') : r.status >= 400 ? badge(String(r.status), 'warn') : badge(String(r.status || 0), 'ok')}</td>
        <td class="small">${r.trusted ? badge('已授信', 'ok') : (r.attacks && r.attacks.length ? r.attacks.map(a => badge(a, 'danger')).join(' ') : '<span class="muted">—</span>')}</td>
        <td class="small muted">${r.source === 'panel' ? '面板' : 'Nginx'}</td>
      </tr>`).join('');
      // ---- 公测版 1.2.2 · 流量雷达：环形刻度 + 旋转扫描 + 来源/攻击光点 ----
      const radarHtml = (tr) => {
        const allIps = Array.isArray(tr.topIps) ? tr.topIps.slice() : [];
        if (Array.isArray(tr.trustedIps)) allIps.push(...tr.trustedIps);
        const susSet = new Map((Array.isArray(tr.suspects) ? tr.suspects : []).map(x => [x.ip, x]));
        const byIp = new Map();
        allIps.forEach(x => { if (x && x.ip) byIp.set(x.ip, Object.assign({}, byIp.get(x.ip) || {}, x)); });
        susSet.forEach((x, ip) => { if (x && ip) byIp.set(ip, Object.assign({}, byIp.get(ip) || {}, x)); });
        const pts = Array.from(byIp.values()).sort((a, b) => (Number(b.attackCount || 0) - Number(a.attackCount || 0)) || (Number(b.errors || 0) - Number(a.errors || 0)) || (Number(b.count || 0) - Number(a.count || 0))).slice(0, 28);
        const riskOf = (x) => x.trusted ? 'trusted' : (Number(x.attackCount || 0) > 0 ? 'attack' : (x.suspicious ? 'sus' : 'normal'));
        const hashIp = (ip) => {
          let h = 2166136261 >>> 0;
          const str = String(ip || '');
          for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
          h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
          return h >>> 0;
        };
        const C = 180, R = 156;
        const blips = pts.map((x, idx) => {
          const h = hashIp(x.ip);
          const h2 = Math.imul(h ^ 0x9e3779b9, 2654435761) >>> 0;
          const ang = ((h % 3600) / 3600) * Math.PI * 2;
          const risk = riskOf(x);
          const rf = risk === 'attack' ? (0.22 + (h2 % 45) / 100) : (risk === 'sus' ? (0.38 + (h2 % 38) / 100) : (risk === 'trusted' ? (0.3 + (h2 % 46) / 100) : (0.5 + (h2 % 42) / 100)));
          const rad = Math.min(0.94, rf) * R;
          const cx = (C + Math.cos(ang) * rad).toFixed(1);
          const cy = (C + Math.sin(ang) * rad).toFixed(1);
          const r = risk === 'attack' ? 4.6 : (risk === 'sus' ? 3.6 : (risk === 'trusted' ? 3.2 : 2.6));
          const delay = '-' + ((idx % 9) * 0.23).toFixed(2) + 's';
          const label = `来源 ${String(idx + 1).padStart(2, '0')} · ${risk === 'attack' ? '攻击特征 ' + Number(x.attackCount || 0) + ' 次' : (risk === 'sus' ? '访问异常' : (risk === 'trusted' ? '已授信 · 不计入可疑' : '普通访问'))} · 请求 ${Number(x.count || 0)} 次`;
          return `<g class="radar-pt ${risk}" style="animation-delay:${delay}">
            ${risk !== 'normal' && risk !== 'trusted' ? `<circle class="radar-blip-ring is-${risk}" cx="${cx}" cy="${cy}" r="${r}" style="animation-delay:${delay}"></circle>` : ''}
            <circle class="radar-blip is-${risk}" cx="${cx}" cy="${cy}" r="${r}"><title>${esc(label)}</title></circle>
          </g>`;
        }).join('');
        const ticks = Array.from({ length: 36 }).map((_, i) => {
          const a = (i * 10 - 90) * Math.PI / 180;
          const major = i % 3 === 0;
          const r1 = major ? 148 : 151.5, r2 = 156;
          return `<line x1="${(C + Math.cos(a) * r1).toFixed(1)}" y1="${(C + Math.sin(a) * r1).toFixed(1)}" x2="${(C + Math.cos(a) * r2).toFixed(1)}" y2="${(C + Math.sin(a) * r2).toFixed(1)}" stroke="rgba(255,176,102,${major ? 0.55 : 0.24})" stroke-width="${major ? 1.4 : 1}"></line>`;
        }).join('');
        const sideRows = pts.slice(0, 8).map((x, idx) => {
          const risk = riskOf(x);
          const tag = risk === 'attack' ? `攻击 ${Number(x.attackCount || 0)} 次` : (risk === 'sus' ? `异常 · 错误 ${Number(x.errors || 0)} 次` : (risk === 'trusted' ? `已授信 · 访问 ${Number(x.count || 0)} 次` : `访问 ${Number(x.count || 0)} 次`));
          return `<div class="radar-row is-${risk}"><i></i><span class="mono radar-ip">${esc(x.ip)}</span><small>${esc(tag)}</small></div>`;
        }).join('');
        const attackSources = pts.filter(x => !x.trusted && Number(x.attackCount || 0) > 0).length;
        const susSources = pts.filter(x => !x.trusted && Number(x.attackCount || 0) === 0 && x.suspicious).length;
        const trustedSources = pts.filter(x => !!x.trusted).length;
        const normalCount = pts.length - attackSources - susSources - trustedSources;
        const hasTraffic = Number(tr.total || 0) > 0;
        const radarPill = attackSources ? '攻击来源 ' + attackSources + ' 个' : (susSources ? '异常来源 ' + susSources + ' 个' : (trustedSources ? '已授信 ' + trustedSources + ' 个' : '暂无攻击'));
        return `<div class="traffic-radar-card" id="trafficRadar" data-points="${pts.length}">
          <div class="traffic-radar-wrap">
            <svg class="radar-svg" viewBox="0 0 360 360" role="img" aria-label="流量雷达：${pts.length} 个来源，${attackSources} 个攻击来源">
              <defs>
                <radialGradient id="radarBg" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stop-color="#2a1b12" stop-opacity=".95"/>
                  <stop offset="68%" stop-color="#15110f" stop-opacity=".95"/>
                  <stop offset="100%" stop-color="#0c0b0d" stop-opacity=".98"/>
                </radialGradient>
                <linearGradient id="radarSweepGrad" x1="180" y1="180" x2="262" y2="48" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stop-color="#ff8a3d" stop-opacity=".05"/>
                  <stop offset="55%" stop-color="#ff8a3d" stop-opacity=".22"/>
                  <stop offset="100%" stop-color="#ffb066" stop-opacity=".42"/>
                </linearGradient>
              </defs>
              <circle cx="180" cy="180" r="164" fill="rgba(10,9,9,.55)" stroke="rgba(255,138,61,.22)" stroke-width="1"/>
              <circle cx="180" cy="180" r="156" fill="url(#radarBg)" stroke="rgba(255,138,61,.42)" stroke-width="1.4"/>
              <circle cx="180" cy="180" r="104" fill="none" stroke="rgba(255,138,61,.2)" stroke-width="1"/>
              <circle cx="180" cy="180" r="52" fill="none" stroke="rgba(255,138,61,.2)" stroke-width="1" stroke-dasharray="3 5"/>
              <line x1="24" y1="180" x2="336" y2="180" stroke="rgba(255,138,61,.16)" stroke-width="1"/>
              <line x1="180" y1="24" x2="180" y2="336" stroke="rgba(255,138,61,.16)" stroke-width="1"/>
              <line x1="70" y1="70" x2="290" y2="290" stroke="rgba(255,138,61,.08)" stroke-width="1"/>
              <line x1="290" y1="70" x2="70" y2="290" stroke="rgba(255,138,61,.08)" stroke-width="1"/>
              ${ticks}
              <g class="radar-sweep ${hasTraffic ? '' : 'is-idle'}">
                <path d="M180 180 L180 24 A156 156 0 0 1 262.7 47.7 Z" fill="url(#radarSweepGrad)"/>
                <line x1="180" y1="180" x2="180" y2="24" stroke="#ffb066" stroke-width="1.8" stroke-linecap="round"/>
              </g>
              <circle cx="180" cy="180" r="3" fill="#ffb066"/>
              <circle cx="180" cy="180" r="8" fill="none" stroke="rgba(255,176,102,.45)" stroke-width="1"/>
              <g class="radar-blips">${blips}</g>
              ${hasTraffic ? '' : '<text x="180" y="196" text-anchor="middle" fill="rgba(255,214,178,.5)" font-size="11">等待访问 · 暂无流量</text>'}
            </svg>
            <div class="radar-corner tl">RANGE ${esc(String(tr.window || '').toUpperCase())}</div>
            <div class="radar-corner br">${hasTraffic ? 'SCANNING' : 'STANDBY'}<i></i></div>
          </div>
          <div class="radar-side">
            <div class="radar-side-head">
              <div><b>${ic('satellite')}流量雷达</b><small>${esc(tr.windowLabel || '')} · ${Number(tr.uniqueIps || 0)} 个来源 · 扫描周期 4.4 秒</small></div>
              <span class="radar-pill ${attackSources ? 'is-danger' : (susSources ? 'is-warn' : 'is-ok')}">${radarPill}</span>
            </div>
            <div class="radar-legend">
              <span><i class="is-attack"></i>攻击特征 ${attackSources}</span>
              <span><i class="is-sus"></i>访问异常 ${susSources}</span>
              <span><i class="is-normal"></i>普通访问 ${normalCount}</span>
              <span><i class="is-trusted"></i>已授信 ${trustedSources}</span>
            </div>
            <div class="radar-list">${sideRows || '<div class="radar-empty">当前时间范围内没有来源光点。有人访问面板或网站后，光点会落到雷达上并跟着扫描闪烁。</div>'}</div>
            <div class="radar-note">${ic('info')}<span>光点位置按来源 IP 生成，不是真实地理位置；绿色为已授信来源（不计入疑似攻击），红色为命中攻击特征，橙色为异常访问，琥珀色为普通访问。圆环每转一圈代表一次扫描。</span></div>
          </div>
        </div>`;
      };
      trafficBody.innerHTML = `
        ${radarHtml(tr)}
        <div class="stats traffic-stats">
          ${statCard(0, 'globe', '访问请求', String(tr.total || 0), `${esc(tr.windowLabel || '')} · 独立 IP ${Number(tr.uniqueIps || 0)} 个`, null)}
          ${statCard(1, 'alert', '错误请求占比', pctNum(tr.errorRate) + '<small>%</small>', `${Number(tr.errors || 0)} 次 4xx/5xx`, tr.errorRate)}
          ${statCard(2, 'shield', '疑似攻击请求', String(tr.attacksCount || 0), `可疑 IP ${Number(tr.suspiciousIpsCount || 0)} 个${Number(tr.trustedCount || 0) ? ' · 已授信 ' + Number(tr.trustedCount || 0) + ' 个' : ''}`, null)}
          ${statCard(3, 'net', '流量总量', fmtBytes(tr.bytes || 0), tr.latest ? '最近访问 ' + fmtTime(tr.latest) : '暂无访问记录', null)}
        </div>
        <div class="small muted traffic-src">数据来源：${srcText || '暂无'} · 更新于 ${esc(tr.generatedAt ? fmtTime(tr.generatedAt) : '-')}</div>
        <div class="card-h traffic-sub-h"><h3>${ic('alert')}可疑 / 攻击来源（${sus.length}）</h3><span class="more">按攻击次数、错误次数排序 · 授信后自动移出</span></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>来源 IP / 线索</th><th>命中特征</th><th>请求</th><th>浏览器 UA</th><th class="right">操作</th></tr></thead><tbody>${susRows || '<tr><td colspan="5"><div class="empty">这个时间范围内没有识别到扫描、注入、爆破等可疑来源</div></td></tr>'}</tbody></table></div>
        ${trustedList.length ? `<div class="card-h traffic-sub-h"><h3>${ic('shield')}已授信来源（${trustedList.length}）</h3><span class="more">可信来源，不计入疑似攻击 / 异常来源</span></div>
        <div class="tbl-wrap traffic-trust-wrap"><table class="tbl tbl-trust"><thead><tr><th>已授信来源</th><th>状态</th><th>当前范围请求</th><th class="right">操作</th></tr></thead><tbody>${trustedRows}</tbody></table></div>` : ''}
        <div class="card-h traffic-sub-h"><h3>${ic('net')}最近访问记录（最新 ${Math.min(recent.length, 40)} 条）</h3><span class="more">面板 + Nginx</span></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>时间</th><th>来源 IP</th><th>请求路径</th><th>状态</th><th>攻击特征</th><th>来源</th></tr></thead><tbody>${recentRows || '<tr><td colspan="6"><div class="empty">暂无访问记录。用浏览器访问一次面板或网站后再刷新。</div></td></tr>'}</tbody></table></div>
        <div class="note mt12">${ic('info')}<div><b>能不能追到对方？</b> ${esc(tr.traceNote || '')}</div></div>`;
      const reloadTraffic = () => loadTraffic(trafficRange);
      $$('[data-block]', trafficBody).forEach(b => b.addEventListener('click', () => blockIp(b.dataset.block, b, reloadTraffic)));
      $$('[data-unblock]', trafficBody).forEach(b => b.addEventListener('click', () => unblockIp(b.dataset.unblock, b, reloadTraffic)));
      $$('[data-trust]', trafficBody).forEach(b => b.addEventListener('click', () => trustIp(b.dataset.trust, b, reloadTraffic)));
      $$('[data-untrust]', trafficBody).forEach(b => b.addEventListener('click', () => untrustIp(b.dataset.untrust, b, reloadTraffic)));
    }
    $$('#trafficRange .tab', el).forEach(t => t.addEventListener('click', () => loadTraffic(t.dataset.range)));
    $('#trafficRefresh', el).addEventListener('click', () => loadTraffic(trafficRange));
    loadTraffic(trafficRange);
  };

  // =====================================================================
  // WAF 防护
  // =====================================================================
  PAGES.waf = async function (el) {
    const d = await api('/waf');
    if (!d.available) {
      el.innerHTML = `<div class="stack"><div class="note warn">${ic('alert')}<div>还没有找到 Nginx 访问日志：<code>${esc(d.file || '')}</code>。等网站有访问后会生成，或者确认 Nginx 日志路径。</div></div></div>`;
      return;
    }
    const blocked = d.blocked || [];
    const ipRows = (d.topIps || []).map(x => `<tr>
      <td class="mono">${esc(x.ip)}</td>
      <td class="mono">${x.count}</td>
      <td>${x.blocked ? badge('已封禁', 'danger') : badge('正常', 'muted')}</td>
      <td class="right">${x.blocked ? `<button class="btn btn-xs" data-unblock="${esc(x.ip)}">${ic('check')}解封</button>` : `<button class="btn btn-xs btn-danger" data-block="${esc(x.ip)}">${ic('lock')}封禁</button>`}</td>
    </tr>`).join('');
    const errRows = (d.topErrors || []).map(x => `<tr>
      <td>${x.status >= 500 ? badge(String(x.status), 'danger') : badge(String(x.status), 'warn')}</td>
      <td class="mono small">${esc(x.path)}</td>
      <td class="right mono">${x.count}</td>
    </tr>`).join('');
    const c = d.classes || {};
    el.innerHTML = `<div class="stack">
      <div class="stats">
        ${statCard(0, 'globe', '分析的请求数', String(d.total || 0), '最近 ' + (d.lines || 0) + ' 行日志', null)}
        ${statCard(1, 'alert', '4xx + 5xx 占比', pctNum(d.errorRate) + '<small>%</small>', `4xx ${c.s4 || 0} · 5xx ${c.s5 || 0}`, d.errorRate)}
        ${statCard(2, 'check', '2xx 成功请求', String(c.s2 || 0), `3xx 跳转 ${c.s3 || 0}`, null)}
        ${statCard(3, 'lock', '已封禁 IP', String(blocked.length), 'Nginx deny 名单', null)}
      </div>

      <div class="grid g2">
        <section class="card">
          <div class="card-h"><h2>${ic('net')}请求最多的 IP</h2><span class="more">${esc(d.file || '')}</span></div>
          <div class="tbl-wrap"><table class="tbl"><thead><tr><th>IP</th><th>请求数</th><th>状态</th><th class="right">操作</th></tr></thead><tbody>${ipRows || '<tr><td colspan="4"><div class="empty">日志里没有解析到请求</div></td></tr>'}</tbody></table></div>
        </section>
        <section class="card">
          <div class="card-h"><h2>${ic('alert')}4xx / 5xx 最多的路径</h2><span class="more">错误请求排行</span></div>
          <div class="tbl-wrap"><table class="tbl"><thead><tr><th>状态</th><th>路径</th><th class="right">次数</th></tr></thead><tbody>${errRows || '<tr><td colspan="3"><div class="empty">没有错误请求，不错</div></td></tr>'}</tbody></table></div>
        </section>
      </div>

      <div class="note">${ic('info')}<div>这是基于 Nginx 访问日志的轻量防护：统计请求、找出异常 IP、一键写 <code>deny</code> 名单并重载 Nginx。它不替代专业 WAF，但对小站足够；日志最后更新于 ${esc(d.mtime ? fmtTime(d.mtime) : '-')}。</div></div>
    </div>`;
    $$('[data-block]', el).forEach(b => b.addEventListener('click', () => blockIp(b.dataset.block, b)));
    $$('[data-unblock]', el).forEach(b => b.addEventListener('click', () => unblockIp(b.dataset.unblock, b)));
  };

  // =====================================================================
  // 文件
  // =====================================================================
  PAGES.files = async function (el) {
    const S = X.state.files || (X.state.files = { root: 'cloudnest', path: '' });
    const rootsRes = await api('/files/roots');
    const roots = rootsRes.roots || [];

    el.innerHTML = `<div class="stack">
      <section class="card">
        <div class="row" style="justify-content:space-between;margin-bottom:12px">
          <div class="tabs" id="f-roots">${roots.map(r => `<button class="tab ${r.key === S.root ? 'active' : ''}" data-root="${esc(r.key)}">${esc(r.label)}</button>`).join('')}</div>
          <div class="gap8">
            <button class="btn btn-sm" id="f-newdir">${ic('plus')}新建文件夹</button>
            <button class="btn btn-sm" id="f-upload-btn">${ic('upload')}上传文件</button>
            <input type="file" id="f-file">
          </div>
        </div>
        <div class="row" style="justify-content:space-between;margin-bottom:8px">
          <div class="breadcrumb" id="f-crumb"></div>
          <span class="more mono small" id="f-root-path"></span>
        </div>
        <div class="tbl-wrap"><table class="tbl ftable"><thead><tr><th>名称</th><th class="right">大小</th><th class="right">修改时间</th><th class="right">操作</th></tr></thead><tbody id="f-body"><tr><td colspan="4"><div class="loading"><span class="spinner"></span>读取目录…</div></td></tr></tbody></table></div>
        <div class="note mt12">${ic('shield')}<div>文件管理只开放三个目录：小缘总管、备份目录、Nginx 配置；路径会被限制在根目录内（含软链接逃逸检查）。编辑保存只支持文本文件（≤ 512KB）；上传单文件最大 100MB。</div></div>
      </section>
    </div>`;

    const bodyEl = $('#f-body', el), crumbEl = $('#f-crumb', el), rootPathEl = $('#f-root-path', el);

    function findRoot(k) { return roots.find(r => r.key === k) || roots[0]; }
    function relJoin(p, name) { return p ? p + '/' + name : name; }

    async function load() {
      bodyEl.innerHTML = '<tr><td colspan="4"><div class="loading"><span class="spinner"></span>读取目录…</div></td></tr>';
      let d;
      try { d = await api(`/files?root=${encodeURIComponent(S.root)}&path=${encodeURIComponent(S.path)}`); }
      catch (e) {
        if (e.status === 404 && S.path) { S.path = ''; return load(); }
        bodyEl.innerHTML = `<tr><td colspan="4"><div class="empty">读取失败：${esc(e.message)}</div></td></tr>`;
        return;
      }
      const rootInfo = findRoot(S.root);
      rootPathEl.textContent = d.exists ? (rootInfo.path + (d.path ? '/' + d.path : '')) : (rootInfo.path + '（目录不存在）');
      // 面包屑
      const segs = d.path ? d.path.split('/') : [];
      let crumb = `<button data-crumb="">${esc(d.label || rootInfo.label)}</button>`;
      let acc = '';
      segs.forEach((s, i) => {
        acc = acc ? acc + '/' + s : s;
        crumb += `<span class="sep">/</span>`;
        crumb += i === segs.length - 1 ? `<span class="cur">${esc(s)}</span>` : `<button data-crumb="${esc(acc)}">${esc(s)}</button>`;
      });
      crumbEl.innerHTML = crumb;
      $$('[data-crumb]', crumbEl).forEach(b => b.addEventListener('click', () => { S.path = b.dataset.crumb; load(); }));

      const entries = d.entries || [];
      if (!entries.length) {
        bodyEl.innerHTML = `<tr><td colspan="4"><div class="empty">${d.exists ? '这个文件夹是空的' : '目录不存在：' + esc(rootInfo.path)}</div></td></tr>`;
      } else {
        bodyEl.innerHTML = entries.map(en => {
          const isDir = en.type === 'dir';
          const rel = relJoin(S.path, en.name);
          const iconName = isDir ? 'folder' : 'file';
          const dlQ = `/files/download?root=${encodeURIComponent(S.root)}&path=${encodeURIComponent(rel)}`;
          const dl = (window.XY && XY.apiUrl) ? XY.apiUrl(dlQ) : ('/api' + dlQ);
          return `<tr>
            <td><span class="file-name ${isDir ? 'dir' : ''}"><span class="ic">${svg(iconName)}</span><button data-open="${esc(en.name)}" data-type="${en.type}" data-editable="${en.editable ? '1' : ''}" title="${esc(rel)}">${esc(en.name)}${en.link ? ' <span class="dim small">↗</span>' : ''}</button></span></td>
            <td class="right mono small">${esc(en.sizeText || '-')}</td>
            <td class="right mono small">${esc(fmtTime(en.mtime))}</td>
            <td><div class="acts">
              ${isDir ? `<button class="btn btn-xs" data-enter="${esc(en.name)}">${ic('chevronRight')}进入</button>` : `<a class="btn btn-xs" href="${esc(dl)}">${ic('download')}下载</a>` + (en.editable ? `<button class="btn btn-xs" data-open="${esc(en.name)}" data-type="file" data-editable="1">${ic('edit')}编辑</button>` : '')}
              <button class="btn btn-xs btn-danger" data-del="${esc(en.name)}" data-dir="${isDir ? '1' : ''}">${ic('trash')}</button>
            </div></td>
          </tr>`;
        }).join('');
        $$('[data-enter]', bodyEl).forEach(b => b.addEventListener('click', () => { S.path = relJoin(S.path, b.dataset.enter); load(); }));
        $$('[data-open]', bodyEl).forEach(b => b.addEventListener('click', () => {
          if (b.dataset.type === 'dir') { S.path = relJoin(S.path, b.dataset.open); load(); return; }
          openFile(b.dataset.open);
        }));
        $$('[data-del]', bodyEl).forEach(b => b.addEventListener('click', async () => {
          const name = b.dataset.del;
          const rel = relJoin(S.path, name);
          const ok = await confirmBox('删除确认', `确定删除 <code>${esc(rel)}</code> 吗？${b.dataset.dir ? '<br><b>整个文件夹及里面的所有内容都会被删除。</b>' : ''}<br>删除后不能撤销。`, { danger: true, okText: '删除' });
          if (!ok) return;
          b.setAttribute('aria-busy', '1');
          try { const r = await api('/files/delete', { method: 'POST', body: { root: S.root, path: rel } }); toast(r.message || '已删除', 'ok'); load(); }
          catch (e) { toast(e.message || '删除失败', 'err'); b.removeAttribute('aria-busy'); }
        }));
      }
    }

    async function openFile(name) {
      const rel = relJoin(S.path, name);
      let d;
      try { d = await api(`/files/read?root=${encodeURIComponent(S.root)}&path=${encodeURIComponent(rel)}`); }
      catch (e) { toast(e.message || '无法打开文件', 'err'); return; }
      openModal({
        title: rel, wide: true,
        html: `<div class="field"><label>${esc(d.path)} · ${esc(fmtBytes(d.size))} · 修改于 ${esc(fmtTime(d.mtime))}</label><textarea class="input" id="f-edit" spellcheck="false" style="min-height:46vh">${esc(d.content)}</textarea></div>`,
        footer: [
          { label: '关闭', cls: 'btn-ghost' },
          {
            label: '保存修改', cls: 'btn-primary', closeAfter: false,
            onClick: async (btn, close) => {
              const content = $('#f-edit', btn.closest('.modal')).value;
              btn.setAttribute('aria-busy', '1');
              try {
                const r = await api('/files/save', { method: 'POST', body: { root: S.root, path: rel, content } });
                toast(r.message || '已保存', 'ok');
                close(); load();
              } catch (e) { toast(e.message || '保存失败', 'err'); btn.removeAttribute('aria-busy'); }
            },
          },
        ],
      });
    }

    // 根目录切换
    $$('#f-roots .tab', el).forEach(b => b.addEventListener('click', () => {
      S.root = b.dataset.root; S.path = '';
      $$('#f-roots .tab', el).forEach(x => x.classList.toggle('active', x === b));
      load();
    }));

    // 新建文件夹
    $('#f-newdir', el).addEventListener('click', () => {
      openModal({
        title: '新建文件夹',
        html: `<div class="field"><label>文件夹名称（建在当前目录：${esc(S.path || '根目录')}）</label><input class="input" id="f-dirname" placeholder="例如 backup-2026" maxlength="80"></div>`,
        footer: [
          { label: '取消', cls: 'btn-ghost' },
          {
            label: '创建', cls: 'btn-primary', closeAfter: false,
            onClick: async (btn, close) => {
              const name = $('#f-dirname', btn.closest('.modal')).value.trim();
              if (!name || /[\\/]/.test(name) || name === '.' || name === '..') { toast('请输入合法的文件夹名称（不能含斜杠）', 'err'); return; }
              btn.setAttribute('aria-busy', '1');
              try { const r = await api('/files/mkdir', { method: 'POST', body: { root: S.root, path: relJoin(S.path, name) } }); toast(r.message || '已创建', 'ok'); close(); load(); }
              catch (e) { toast(e.message || '创建失败', 'err'); btn.removeAttribute('aria-busy'); }
            },
          },
        ],
        onMount: (body) => { const inp = $('#f-dirname', body); if (inp) { inp.focus(); inp.addEventListener('keydown', e => { if (e.key === 'Enter') { const b = document.querySelector('#modal-root [data-fbtn="1"]'); if (b) b.click(); } }); } },
      });
    });

    // 上传
    const fileInput = $('#f-file', el), uploadBtn = $('#f-upload-btn', el);
    uploadBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const f = fileInput.files && fileInput.files[0];
      if (!f) return;
      if (f.size > 100 * 1024 * 1024) { toast('文件超过 100MB，请到服务器上用命令上传', 'err'); fileInput.value = ''; return; }
      uploadBtn.setAttribute('aria-busy', '1');
      const oldText = uploadBtn.innerHTML;
      uploadBtn.textContent = '上传中…';
      try {
        const r = await api(`/files/upload?root=${encodeURIComponent(S.root)}&dir=${encodeURIComponent(S.path)}&name=${encodeURIComponent(f.name)}`, { method: 'POST', raw: true, body: f });
        toast(r.message || '上传完成', 'ok');
        load();
      } catch (e) { toast(e.message || '上传失败', 'err'); }
      finally { uploadBtn.removeAttribute('aria-busy'); uploadBtn.innerHTML = oldText; fileInput.value = ''; }
    });

    await load();
  };

  // =====================================================================
  // 日志
  // =====================================================================
  PAGES.logs = async function (el) {
    const S = X.state.logs || (X.state.logs = { source: 'cloudnest', lines: 300 });
    el.innerHTML = `<div class="stack">
      <section class="card">
        <div class="log-toolbar">
          <div class="tabs" id="lg-tabs">
            <button class="tab ${S.source === 'cloudnest' ? 'active' : ''}" data-src="cloudnest">小缘总管</button>
            <button class="tab ${S.source === 'nginx_access' ? 'active' : ''}" data-src="nginx_access">Nginx 访问</button>
            <button class="tab ${S.source === 'nginx_error' ? 'active' : ''}" data-src="nginx_error">Nginx 错误</button>
          </div>
          <select class="input" id="lg-lines" style="width:auto;padding:5px 9px;font-size:12.5px">
            ${[100, 300, 500, 1000].map(n => `<option value="${n}" ${n === S.lines ? 'selected' : ''}>最近 ${n} 行</option>`).join('')}
          </select>
          <button class="btn btn-sm" id="lg-refresh">${ic('refresh')}刷新</button>
          <span class="spacer"></span>
          <span class="more" id="lg-meta"></span>
        </div>
        <pre class="pre log" id="lg-pre">加载中…</pre>
      </section>
      <div class="note">${ic('info')}<div>小缘总管日志来自 <code>journalctl -u cloudnest</code>（需要 systemd）；Nginx 日志默认读取 <code>/var/log/nginx/cloudnest.access.log / cloudnest.error.log</code>，不存在时自动回退到 <code>access.log / error.log</code>。</div></div>
    </div>`;
    const pre = $('#lg-pre', el), meta = $('#lg-meta', el);
    async function load() {
      pre.textContent = '加载中…'; meta.textContent = '';
      try {
        const r = await api(`/logs?source=${encodeURIComponent(S.source)}&lines=${S.lines}`);
        pre.textContent = r.text || '（暂无日志）';
        if (!r.ok) pre.classList.add('err'); else pre.classList.remove('err');
        meta.textContent = [r.file || r.label || '', r.mtime ? '更新于 ' + fmtTime(r.mtime) : ''].filter(Boolean).join(' · ');
        pre.scrollTop = pre.scrollHeight;
      } catch (e) { pre.textContent = '读取失败：' + (e.message || e); pre.classList.add('err'); }
    }
    $$('#lg-tabs .tab', el).forEach(b => b.addEventListener('click', () => {
      S.source = b.dataset.src;
      $$('#lg-tabs .tab', el).forEach(x => x.classList.toggle('active', x === b));
      load();
    }));
    $('#lg-lines', el).addEventListener('change', e => { S.lines = Number(e.target.value) || 300; load(); });
    $('#lg-refresh', el).addEventListener('click', load);
    await load();
  };

  // =====================================================================
  // SSL
  // =====================================================================
  PAGES.ssl = async function (el) {
    const d = await api('/ssl');
    const certs = d.certs || [];
    const sites = d.sites || [];
    const certCards = certs.map(c => {
      const days = c.daysLeft;
      const cls = days == null ? 'muted' : days < 0 ? 'danger' : days <= 7 ? 'danger' : days <= 30 ? 'warn' : 'ok';
      const txt = days == null ? '未知' : days < 0 ? `已过期 ${Math.abs(days)} 天` : `剩余 ${days} 天`;
      return `<div class="cert">
        <h3>${esc(c.domain)} ${badge(txt, cls)}</h3>
        <dl class="kv">
          <dt>颁发给</dt><dd>${esc(c.subject || '-')}</dd>
          <dt>签发者</dt><dd>${esc(c.issuer || '-')}</dd>
          <dt>到期时间</dt><dd>${esc(c.notAfter ? fmtDate(c.notAfter) : '-')}</dd>
          <dt>证书路径</dt><dd>${esc(c.certPath || '')}</dd>
        </dl>
      </div>`;
    }).join('');
    const siteRows = sites.map(s => `<tr>
      <td><b>${esc(s.name)}</b><div class="sub">${esc(s.file)}</div></td>
      <td>${(s.domains || []).map(esc).join('<br>') || '<span class="dim">未填域名</span>'}</td>
      <td class="mono">${(s.ports || []).map(p => p.port + (p.ssl ? ' SSL' : '')).join('、')}</td>
      <td>${s.ssl ? badge('已开启', 'ok') : badge('未开启', 'muted')}</td>
      <td class="mono small">${esc(s.cert || '-')}</td>
    </tr>`).join('');
    el.innerHTML = `<div class="stack">
      <section class="card">
        <div class="card-h"><h2>${ic('cert')}证书状态 ${d.certbot && d.certbot.installed ? badge('certbot ' + (d.certbot.version || ''), 'brand') : badge('未安装 certbot', 'muted')}</h2><span class="more">${esc(d.liveDir || '')}</span></div>
        ${certCards ? `<div class="cert-grid">${certCards}</div>` : `<div class="empty"><div class="big">${svg('cert')}</div><div>还没有发现证书（会从 <code>${esc(d.liveDir || '')}</code> 里查找 Let's Encrypt 证书）</div></div>`}
        <div class="note mt12">${ic('info')}<div>申请 / 续期证书在「终端」里操作（需要域名已经解析到这台服务器，且 80/443 能访问）：</div></div>
        <div class="row mt8">
          <code class="inline" style="flex:1 1 auto;padding:8px 10px;word-break:break-all">sudo certbot --nginx -d 你的域名 && sudo certbot renew --dry-run</code>
          <button class="btn btn-sm" id="ssl-copy">${ic('copy')}复制命令</button>
        </div>
        <div class="card-sub mt8">${d.certbot && d.certbot.installed ? '已检测到 certbot，可以直接用。' : '还没装 certbot：先在终端执行 <code class="inline">sudo apt update && sudo apt install -y certbot python3-certbot-nginx</code>。'}</div>
      </section>

      <section class="card">
        <div class="card-h"><h2>${ic('globe')}Nginx 站点的 HTTPS 状态</h2><span class="more">来自站点配置里的 listen / ssl_certificate</span></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>站点</th><th>域名</th><th>监听</th><th>SSL</th><th>证书文件</th></tr></thead><tbody>${siteRows || '<tr><td colspan="5"><div class="empty">没有找到站点配置</div></td></tr>'}</tbody></table></div>
      </section>
    </div>`;
    const copyBtn = $('#ssl-copy', el);
    if (copyBtn) copyBtn.addEventListener('click', () => copyText('sudo certbot --nginx -d 你的域名 && sudo certbot renew --dry-run'));
  };

  // =====================================================================
  // 终端
  // =====================================================================
  PAGES.terminal = async function (el) {
    const info = await api('/terminal');
    const cwds = info.cwds || [{ key: 'root', label: '~（/root）', path: '/root' }];
    const quick = ['systemctl status cloudnest --no-pager', 'nginx -t', 'df -h', 'free -h', 'docker ps', 'ls -la /opt/cloudnest'];
    el.innerHTML = `<div class="stack">
      <div class="note warn">${ic('alert')}<div>命令以面板进程身份执行（通常是 root），<b>请谨慎操作</b>。单条命令最长等 20 秒，输出最多 120KB；交互式程序（如 vim、top）不适合在这里运行。</div></div>
      <div class="card term-wrap">
        <div class="term-bar">
          <span class="dots"><i></i><i></i><i></i></span>
          <span class="mono small muted">星港中枢 · web terminal</span>
          <span class="spacer"></span>
          <label class="small muted" for="t-cwd">工作目录</label>
          <select id="t-cwd" class="input" style="width:auto;padding:4px 9px;font-size:12px">${cwds.map(c => `<option value="${esc(c.key)}">${esc(c.label)} · ${esc(c.path)}</option>`).join('')}</select>
        </div>
        <div class="term-out" id="t-out"><div class="meta">连接就绪。输入命令后回车执行；↑ ↓ 可翻历史命令。</div></div>
        <form class="term-form" id="t-form" autocomplete="off">
          <span class="ps1" id="t-ps1">root@ubuntu:~$</span>
          <input class="term-in" id="t-in" placeholder="输入命令…" autocomplete="off" spellcheck="false">
          <button class="btn btn-sm btn-primary" type="submit" id="t-go">执行</button>
        </form>
      </div>
      <div class="gap8"><span class="small muted">快捷命令：</span>${quick.map(q => `<button class="chip" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>
    </div>`;
    const out = $('#t-out', el), form = $('#t-form', el), input = $('#t-in', el), go = $('#t-go', el), cwdSel = $('#t-cwd', el), ps1 = $('#t-ps1', el);
    const hist = []; let hi = -1; let busy = false;
    const labels = {}; cwds.forEach(c => { labels[c.key] = c.key === 'root' ? '~' : c.path.replace('/tmp/xytest/', ''); });
    function promptText() { return 'root@ubuntu:' + (cwdSel.value === 'root' ? '~' : '') + '$'; }
    function syncPrompt() { ps1.textContent = promptText(); }
    cwdSel.addEventListener('change', syncPrompt);
    function addLine(text, cls) {
      const d = document.createElement('div'); if (cls) d.className = cls;
      d.textContent = text; out.appendChild(d); out.scrollTop = out.scrollHeight;
    }
    async function exec(cmd) {
      if (busy) return;
      const c = cmd.trim();
      if (!c) return;
      if (c === 'clear') { out.innerHTML = ''; input.value = ''; return; }
      hist.push(c); hi = hist.length;
      addLine(promptText() + ' ' + c, 'cmd');
      input.value = '';
      busy = true; go.setAttribute('aria-busy', '1'); input.disabled = true;
      try {
        const r = await api('/terminal', { method: 'POST', body: { cmd: c, cwd: cwdSel.value } });
        if (r.out) addLine(r.out.replace(/\n$/, ''));
        if (r.err) addLine(r.err.replace(/\n$/, ''), r.success ? '' : 'err');
        addLine(`[退出码 ${r.code} · ${r.ms}ms${r.timedOut ? ' · 已超时结束' : ''} · ${r.cwd}]`, 'meta' + (r.success ? '' : ' bad'));
      } catch (e) {
        addLine(e.message || '执行失败', 'err');
      } finally {
        busy = false; go.removeAttribute('aria-busy'); input.disabled = false; input.focus();
      }
    }
    form.addEventListener('submit', e => { e.preventDefault(); exec(input.value); });
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowUp') { e.preventDefault(); if (hi > 0) { hi--; input.value = hist[hi] || ''; } }
      else if (e.key === 'ArrowDown') { e.preventDefault(); if (hi < hist.length - 1) { hi++; input.value = hist[hi] || ''; } else { hi = hist.length; input.value = ''; } }
    });
    $$('[data-q]', el).forEach(b => b.addEventListener('click', () => { input.value = b.dataset.q; input.focus(); }));
    syncPrompt();
    input.focus();
  };

  // =====================================================================
  // 任务计划
  // =====================================================================
  PAGES.cron = async function (el) {
    let d = await api('/cron');
    const preset = (d.presets || [])[0];
    const jobs = d.jobs || [];
    const hasBackup = jobs.some(j => j.name === '小缘总管每日备份');
    const rows = jobs.map(j => `<tr>
      <td><b>${esc(j.name)}</b><div class="sub">${esc(j.cmd)}</div></td>
      <td class="mono nowrap">${esc(j.schedule)}</td>
      <td><span class="dot ${j.enabled ? 'ok' : ''}"></span> ${j.enabled ? '启用' : '停用'}</td>
      <td><div class="acts">
        <button class="btn btn-xs" data-toggle="${esc(j.id)}" data-on="${j.enabled ? '1' : ''}">${j.enabled ? '停用' : '启用'}</button>
        <button class="btn btn-xs" data-edit="${esc(j.id)}">${ic('edit')}编辑</button>
        <button class="btn btn-xs btn-danger" data-del="${esc(j.id)}">${ic('trash')}</button>
      </div></td>
    </tr>`).join('');

    el.innerHTML = `<div class="stack">
      ${preset ? `<section class="card">
        <div class="card-h"><h2>${ic('clock')}推荐：${esc(preset.name)}</h2>${hasBackup ? badge('已添加', 'ok') : `<button class="btn btn-primary btn-sm" id="cron-preset" ${hasBackup ? 'disabled' : ''}>${ic('plus')}一键添加</button>`}</div>
        <div class="card-sub">${esc(preset.note || '')}</div>
        <div class="mono small muted">周期：${esc(preset.schedule)} &nbsp;·&nbsp; 命令：${esc(preset.cmd)}</div>
      </section>` : ''}

      <section class="card">
        <div class="card-h"><h2>${ic('clock')}定时任务</h2><div class="gap8"><span class="more">写入 ${esc(d.cronFile)}</span><button class="btn btn-sm btn-primary" id="cron-add">${ic('plus')}新建任务</button></div></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>任务</th><th>执行周期（分 时 日 月 周）</th><th>状态</th><th class="right">操作</th></tr></thead><tbody>${rows || '<tr><td colspan="4"><div class="empty">还没有任务。可以点上面的「一键添加」加每日备份，或新建自己的任务。</div></td></tr>'}</tbody></table></div>
        <div class="note mt12">${ic('info')}<div>面板只管理自己写进 <code>${esc(d.cronFile)}</code> 的任务（cron.d 格式），不会动系统里已有的 crontab；保存后 cron 服务会自动读取。</div></div>
      </section>
    </div>`;

    function jobModal(job) {
      const isEdit = !!job;
      openModal({
        title: isEdit ? '编辑任务' : '新建任务',
        html: `<div class="field"><label for="j-name">任务名称</label><input class="input" id="j-name" maxlength="60" value="${isEdit ? esc(job.name) : ''}" placeholder="例如：每天 3 点备份小缘总管"></div>
          <div class="field"><label for="j-schedule">执行周期（分 时 日 月 周，5 段）</label><input class="input mono" id="j-schedule" value="${isEdit ? esc(job.schedule) : '0 3 * * *'}" placeholder="0 3 * * *"><div class="small dim">0 3 * * * = 每天 03:00；*/10 * * * * = 每 10 分钟；0 * * * * = 每小时整点</div></div>
          <div class="field"><label for="j-cmd">要执行的命令</label><textarea class="input" id="j-cmd" style="min-height:90px" placeholder="bash /opt/cloudnest/deploy/backup.sh >/dev/null 2>&1">${isEdit ? esc(job.cmd) : ''}</textarea></div>
          <label class="row small" style="cursor:pointer"><input type="checkbox" id="j-enabled" ${!isEdit || job.enabled ? 'checked' : ''}> 启用这个任务</label>`,
        footer: [
          { label: '取消', cls: 'btn-ghost' },
          {
            label: '保存', cls: 'btn-primary', closeAfter: false,
            onClick: async (btn, close) => {
              const modal = btn.closest('.modal');
              const name = $('#j-name', modal).value.trim();
              const schedule = $('#j-schedule', modal).value.trim();
              const cmd = $('#j-cmd', modal).value.trim();
              const enabled = $('#j-enabled', modal).checked;
              if (!name) { toast('请填写任务名称', 'err'); return; }
              btn.setAttribute('aria-busy', '1');
              try {
                const r = await api('/cron/save', { method: 'POST', body: { id: isEdit ? job.id : undefined, name, schedule, cmd, enabled } });
                toast(r.message || '任务已保存', 'ok'); close(); refreshPage();
              } catch (e) { toast(e.message || '保存失败', 'err'); btn.removeAttribute('aria-busy'); }
            },
          },
        ],
      });
    }

    const pre = $('#cron-preset', el);
    if (pre) pre.addEventListener('click', async () => {
      pre.setAttribute('aria-busy', '1');
      try { const r = await api('/cron/preset', { method: 'POST', body: { key: 'backup' } }); toast(r.message || '已添加', 'ok'); refreshPage(); }
      catch (e) { toast(e.message || '添加失败', 'err'); pre.removeAttribute('aria-busy'); }
    });
    $('#cron-add', el).addEventListener('click', () => jobModal(null));
    $$('[data-edit]', el).forEach(b => b.addEventListener('click', () => { const j = jobs.find(x => x.id === b.dataset.edit); if (j) jobModal(j); }));
    $$('[data-toggle]', el).forEach(b => b.addEventListener('click', async () => {
      b.setAttribute('aria-busy', '1');
      try { const r = await api('/cron/toggle', { method: 'POST', body: { id: b.dataset.toggle, enabled: !b.dataset.on } }); toast(r.message || '已更新', 'ok'); refreshPage(); }
      catch (e) { toast(e.message || '操作失败', 'err'); b.removeAttribute('aria-busy'); }
    }));
    $$('[data-del]', el).forEach(b => b.addEventListener('click', async () => {
      const j = jobs.find(x => x.id === b.dataset.del);
      const ok = await confirmBox('删除任务', `确定删除任务 <b>${esc(j ? j.name : '')}</b> 吗？`, { danger: true, okText: '删除' });
      if (!ok) return;
      try { const r = await api('/cron/delete', { method: 'POST', body: { id: b.dataset.del } }); toast(r.message || '已删除', 'ok'); refreshPage(); }
      catch (e) { toast(e.message || '删除失败', 'err'); }
    }));
  };

  // =====================================================================
  // 设置
  // =====================================================================
  PAGES.settings = async function (el) {
    const d = await api('/settings');
    let pwInfo = { local: { id: 'local', name: '主机', user: d.user || '', hasInitialPassword: !!d.defaultPasswordFile }, nodes: [] };
    try { pwInfo = await api('/fleet/password-info'); } catch (_) {}
    const localAcc = pwInfo.local || { id: 'local', name: '主机', user: d.user || '', hasInitialPassword: !!d.defaultPasswordFile };
    const remoteNodes = Array.isArray(pwInfo.nodes) ? pwInfo.nodes : [];
    const onlineRemote = remoteNodes.filter(n => n.online);
    const p = d.paths || {};
    const hostBase = location.protocol + '//' + location.hostname;
    const nestUrl = hostBase + ':3001';
    const panelUrl = hostBase + ':' + d.port;
    const audit = d.audit || [];
    const auditRows = audit.map(a => `<tr>
      <td class="mono small">${esc(fmtTime(a.t))}</td>
      <td class="mono small">${esc(a.ip || '-')}</td>
      <td>${esc(a.action || 'login')}</td>
      <td class="small">${esc(a.user || a.detail || '')}</td>
      <td>${a.ok ? badge('成功', 'ok') : badge('失败', 'danger')}</td>
    </tr>`).join('');
    const accRows = `<tr>
      <td><b>${esc(localAcc.name || '主机主面板')}</b>${localAcc.name ? ' <span class="small muted">主面板</span>' : ''}</td>
      <td><code>${esc(localAcc.user || d.user || '-')}</code></td>
      <td class="small">独立保存（主面板 panel.json）</td>
      <td>${localAcc.hasInitialPassword ? badge('仍在', 'warn') : badge('已删除', 'ok')}</td>
      <td>${badge('当前主面板', 'ok')}</td>
    </tr>` + remoteNodes.map(n => `<tr>
      <td><b>${esc(n.name || '远程节点')}</b>${n.host ? ` · ${esc(n.host)}` : ''}</td>
      <td>${n.online ? `<code>${esc(n.user || '-')}</code>` : '<span class="muted">—</span>'}</td>
      <td class="small">独立保存（节点自己的 panel.json）</td>
      <td>${n.online ? (n.hasInitialPassword ? badge('仍在 · 改密后自动删', 'warn') : badge('已删除', 'ok')) : '<span class="muted">—</span>'}</td>
      <td>${n.online ? badge('在线', 'ok') : badge('离线', 'muted')}</td>
    </tr>`).join('');
    const remoteOpts = remoteNodes.length
      ? remoteNodes.map(n => `<option value="${esc(n.id)}" ${n.online ? '' : 'disabled'}>${esc(n.name || '远程节点')}${n.online ? '' : '（离线）'}</option>`).join('')
      : '<option value="">尚未接入虚拟机 / 远程节点</option>';
    const syncNames = remoteNodes.map(n => esc(n.name || '远程节点')).join('、');
    el.innerHTML = `<div class="stack">
      ${d.defaultPasswordFile ? `<div class="note warn">${ic('alert')}<div>主机数据目录里还存在初始密码明文文件 <code>${esc(d.initialPasswordFile)}</code>。下次在下方修改主机密码时会自动删除；现在也可以到「终端」手动删除：<code>rm -f ${esc(d.initialPasswordFile)}</code>。</div></div>` : ''}
      <div class="grid g2">
        <section class="card">
          <div class="card-h"><h2>${ic('info')}面板信息</h2><span class="more">${esc(d.version || '公测版 1.2.2')}</span></div>
          <dl class="kv">
            <dt>当前账号</dt><dd>${esc(d.user || 'admin')}</dd>
            <dt>版权说明</dt><dd>小缘专属</dd>
            <dt>监听地址</dt><dd>${esc(d.bind)}:${esc(String(d.port))}</dd>
            <dt>运行环境</dt><dd>Node ${esc(d.node || '')} · ${esc(d.appDir || '')}</dd>
            <dt>数据目录</dt><dd>${esc(d.dataDir || '')}</dd>
            <dt>启动时间</dt><dd>${esc(fmtDate(d.startedAt))}</dd>
          </dl>
          <div class="mt12"><a class="btn btn-sm" href="${esc(nestUrl)}" target="_blank" rel="noopener">${ic('external')}打开小缘总管前台</a></div>
        </section>
        <section class="card">
          <div class="card-h"><h2>${ic('folder')}关联路径</h2><span class="more">只读</span></div>
          <dl class="kv">
            <dt>小缘总管目录</dt><dd>${esc(p.cloudnest || '')}</dd>
            <dt>小缘总管数据</dt><dd>${esc(p.cloudnestData || '')}</dd>
            <dt>Nginx 配置</dt><dd>${esc(p.nginx || '')}</dd>
            <dt>Nginx 日志</dt><dd>${esc(p.nginxLog || '')}</dd>
            <dt>备份目录</dt><dd>${esc(p.backups || '')}</dd>
            <dt>任务计划文件</dt><dd>${esc(p.cronFile || '')}</dd>
            <dt>封禁名单</dt><dd>${esc(p.denyFile || '')}</dd>
          </dl>
        </section>
      </div>

      <section class="card">
        <div class="card-h"><h2>${ic('shield')}密码管理 · 主机与虚拟机</h2><span class="more">主机 / 虚拟机是两套独立账号</span></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>面板</th><th>登录账号</th><th>账号存储</th><th>初始密码明文文件</th><th>状态</th></tr></thead><tbody>${accRows}</tbody></table></div>
        <div class="note warn" style="margin-top:12px">${ic('alert')}<div><b>两边目前都用账号 <code>${esc(localAcc.user || d.user || 'admin')}</code>，密码也一样，但不是同一份账号数据库：</b>只改一边，另一边不会跟着变。下面的「主机面板密码」可以勾选同时修改虚拟机；也可以单独修改虚拟机 / 远程节点密码（不需要虚拟机旧密码）。</div></div>
      </section>

      <section class="card">
        <div class="card-h"><h2>${ic('nodes')}接入其他服务器 / 虚拟机</h2><span class="more">互联密钥 · 只给可信设备</span></div>
        <div class="grid g2" style="align-items:start">
          <div>
            <div class="small muted" style="margin-bottom:8px">本机面板地址（对方面板 / 浏览器打开）：</div>
            <div class="copy-row"><code class="code" id="set-panel-url">${esc(panelUrl)}</code><button type="button" class="btn btn-sm btn-ghost" id="copy-panel-url">${ic('copy')}复制</button></div>
            <div class="small muted" style="margin:14px 0 8px">本机互联密钥（在另一台星港中枢的「添加新设备」弹窗里粘贴）：</div>
            <div class="copy-row"><code class="code" id="set-remote-key">${esc(d.remoteKey || '—')}</code><button type="button" class="btn btn-sm btn-ghost" id="copy-remote-key">${ic('copy')}复制</button></div>
          </div>
          <div class="small muted">
            <div>• <b>推荐：一键连接</b>。在「星港矩阵」输入目标机器的 IP，自动生成一条部署命令，粘贴到那台 Ubuntu 的终端执行，装好并自动接入，不用手动抄互联密钥。</div>
            <div style="margin-top:6px">• 手动添加：先点「去星港中枢」→「我的设备」→「手动添加设备」，类型选 <b>虚拟机 / 局域网设备</b>，面板地址填 <code>http://设备IP:8787</code>，粘贴上面的互联密钥，保存后点设备卡即可切换过去。</div>
            <div style="margin-top:6px">• 虚拟机在 NAT 网络里时，先在两台机器都登录同一个 <b>Tailscale</b>，再用 100.x 地址接入，不挑网络环境。</div>
            <div class="mt12 gap8" style="display:flex;flex-wrap:wrap"><a class="btn btn-sm btn-primary" href="#/matrix?connect=1">${ic('terminal')}去一键连接新设备</a><a class="btn btn-sm btn-ghost" href="#/matrix">${ic('orbit')}去星港矩阵</a></div>
          </div>
        </div>
      </section>

      <div class="grid g2">
        <section class="card">
          <div class="card-h"><h2>${ic('key')}主机面板密码</h2><span class="more">主面板 · 账号 ${esc(localAcc.user || d.user || '')}</span></div>
          <div class="small muted" style="margin-bottom:8px">修改主机主面板的登录密码（至少 8 位）。会保留当前这次登录，其他已登录设备需要重新登录；成功后会删除初始密码明文文件。</div>
          <form id="pw-form" autocomplete="off">
            <div class="field"><label>主机原密码</label><input class="input" type="password" id="pw-old" autocomplete="current-password" required></div>
            <div class="field"><label>主机新密码</label><input class="input" type="password" id="pw-new" autocomplete="new-password" minlength="8" maxlength="128" required></div>
            <div class="field"><label>确认主机新密码</label><input class="input" type="password" id="pw-new2" autocomplete="new-password" minlength="8" maxlength="128" required></div>
            <label for="pw-sync-vm" style="display:flex;align-items:flex-start;gap:10px;margin:2px 0 12px;padding:10px 12px;border:1px solid var(--line, #3a342d);border-radius:10px;background:rgba(255,255,255,.025);cursor:pointer">
              <input type="checkbox" id="pw-sync-vm" style="margin-top:2px" ${onlineRemote.length ? 'checked' : 'disabled'}>
              <span style="display:flex;flex-direction:column;gap:3px"><b>同时修改虚拟机 / 远程节点密码</b><small class="muted">${onlineRemote.length ? `把 ${syncNames} 也改成同一个新密码（由主面板直接修改，不需要虚拟机旧密码）` : '当前没有在线的虚拟机 / 远程节点，只修改主机密码'}</small></span>
            </label>
            <button class="btn btn-primary" type="submit" id="pw-btn">${ic('check')}保存主机新密码</button>
          </form>
        </section>
        <section class="card">
          <div class="card-h"><h2>${ic('server')}虚拟机 / 远程节点密码</h2><span class="more">单独改 · 无需旧密码</span></div>
          <div class="small muted" style="margin-bottom:8px">只改虚拟机或某一个远程节点的面板登录密码。主面板已通过互联密钥认证，所以不需要输入虚拟机旧密码；改完该节点其他已登录设备会全部退出。</div>
          <form id="node-pw-form" autocomplete="off">
            <div class="field"><label>选择要改密的节点</label><select class="input" id="np-node">${remoteOpts}</select></div>
            <div class="small muted" id="np-info" style="margin:-2px 0 10px"></div>
            <div class="field"><label>节点新密码</label><input class="input" type="password" id="np-new" autocomplete="new-password" minlength="8" maxlength="128" ${onlineRemote.length ? '' : 'disabled'} required></div>
            <div class="field"><label>确认节点新密码</label><input class="input" type="password" id="np-new2" autocomplete="new-password" minlength="8" maxlength="128" ${onlineRemote.length ? '' : 'disabled'} required></div>
            <button class="btn btn-primary" type="submit" id="np-btn" ${onlineRemote.length ? '' : 'disabled'}>${ic('check')}保存虚拟机新密码</button>
          </form>
        </section>
      </div>

      <section class="card">
        <div class="card-h"><h2>${ic('lock')}安全提示</h2></div>
        <div class="stack" style="gap:8px">
          <div class="note">${ic('info')}<div>面板可管理系统，请使用 <b>强密码</b>；如果服务器有公网 IP，建议只放行面板端口给可信 IP，或用 SSH 隧道 / 内网访问。</div></div>
          <div class="note">${ic('info')}<div>当前监听 <code>${esc(d.bind)}:${esc(String(d.port))}</code>${d.bind === '0.0.0.0' ? '（所有网卡可访问，请确认防火墙/安全组已按需限制）' : '（仅本机可访问）'}。可在服务器上编辑 <code>/opt/xy-panel/deploy/xy-panel.env</code> 改为 <code>XY_BIND=127.0.0.1</code> 再重启面板。</div></div>
        </div>
      </section>

      <section class="card">
        <div class="card-h"><h2>${ic('shield')}登录与操作记录</h2><span class="more">最近 30 条</span></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>时间</th><th>IP</th><th>操作</th><th>账号 / 详情</th><th>结果</th></tr></thead><tbody>${auditRows || '<tr><td colspan="5"><div class="empty">暂无记录</div></td></tr>'}</tbody></table></div>
      </section>
    </div>`;
    const bindCopy = (btnSel, text, okMsg) => {
      const b = $(btnSel, el); if (!b) return;
      b.addEventListener('click', async () => {
        try { if (window.XY && window.XY.copyText) await window.XY.copyText(text); else await navigator.clipboard.writeText(text); toast(okMsg, 'ok'); }
        catch (_) { toast('复制失败，请手动选中复制', 'err'); }
      });
    };
    bindCopy('#copy-remote-key', d.remoteKey || '', '互联密钥已复制');
    bindCopy('#copy-panel-url', panelUrl, '面板地址已复制');

    const npNode = $('#np-node', el);
    const npInfo = $('#np-info', el);
    const updateNpInfo = () => {
      if (!npInfo || !npNode) return;
      const n = remoteNodes.find(x => x.id === npNode.value);
      if (!n) { npInfo.textContent = '先在星港矩阵接入虚拟机 / 远程节点，才能在这里改它的密码。'; return; }
      if (!n.online) { npInfo.textContent = `节点离线（${n.error || '无法连接'}），先确认虚拟机和反向隧道在线。`; return; }
      npInfo.innerHTML = `当前账号 <code>${esc(n.user || '-')}</code> · ${n.hasInitialPassword ? '初始密码明文文件仍在（改密成功后自动删除）' : '初始密码明文文件已删除'}${n.host ? ` · 地址 ${esc(n.host)}` : ''}`;
    };
    updateNpInfo();
    if (npNode) npNode.addEventListener('change', updateNpInfo);

    const form = $('#pw-form', el);
    const syncEl = $('#pw-sync-vm', el);
    const pwBtn = $('#pw-btn', el);
    const syncBtnText = () => { if (pwBtn) pwBtn.innerHTML = ic('check') + (syncEl && syncEl.checked && !syncEl.disabled ? '保存主机和虚拟机新密码' : '保存主机新密码'); };
    syncBtnText();
    if (syncEl) syncEl.addEventListener('change', syncBtnText);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const oldP = $('#pw-old', el).value, n1 = $('#pw-new', el).value, n2 = $('#pw-new2', el).value;
      if (!oldP) { toast('请输入主机原密码', 'err'); return; }
      if (n1.length < 8) { toast('主机新密码至少 8 位', 'err'); return; }
      if (n1.length > 128) { toast('主机新密码最多 128 位', 'err'); return; }
      if (n1 !== n2) { toast('两次输入的主机新密码不一致', 'err'); return; }
      if (n1 === oldP) { toast('新密码不能和原密码相同', 'err'); return; }
      pwBtn.setAttribute('aria-busy', '1');
      try {
        const r = await api('/auth/password', { method: 'POST', body: { oldPassword: oldP, newPassword: n1 } });
        const done = [], failed = [];
        if (syncEl && syncEl.checked && !syncEl.disabled) {
          for (const n of remoteNodes) {
            if (!n.online) { failed.push(`${n.name || '远程节点'}（离线）`); continue; }
            try {
              await api('/fleet/node-password', { method: 'POST', body: { nodeId: n.id, newPassword: n1 } });
              done.push(n.name || '远程节点');
            } catch (ex) { failed.push(`${n.name || '远程节点'}（${ex.message || '失败'}）`); }
          }
        }
        if (failed.length) {
          toast(`主机密码已修改${done.length ? '，' + done.join('、') + ' 也已同步' : ''}；但 ${failed.join('、')} 没改成功，可稍候在右侧单独重试`, 'err', 7500);
        } else if (done.length) {
          toast(`主机和 ${done.join('、')} 的密码都已改成同一个新密码`, 'ok', 5200);
        } else {
          toast(r.message || '主机密码已修改', 'ok', 4600);
        }
        form.reset();
        setTimeout(() => refreshPage(), 900);
      } catch (ex) { toast(ex.message || '修改失败', 'err'); }
      finally { pwBtn.removeAttribute('aria-busy'); }
    });

    const npForm = $('#node-pw-form', el);
    const npBtn = $('#np-btn', el);
    npForm.addEventListener('submit', async e => {
      e.preventDefault();
      const nodeId = npNode ? npNode.value : '';
      const n = remoteNodes.find(x => x.id === nodeId);
      if (!n) { toast('请选择要改密的虚拟机 / 远程节点', 'err'); return; }
      if (!n.online) { toast(`${n.name || '节点'} 当前离线，无法修改`, 'err'); return; }
      const n1 = $('#np-new', el).value, n2 = $('#np-new2', el).value;
      if (n1.length < 8) { toast('节点新密码至少 8 位', 'err'); return; }
      if (n1.length > 128) { toast('节点新密码最多 128 位', 'err'); return; }
      if (n1 !== n2) { toast('两次输入的节点新密码不一致', 'err'); return; }
      npBtn.setAttribute('aria-busy', '1');
      try {
        const r = await api('/fleet/node-password', { method: 'POST', body: { nodeId, newPassword: n1 } });
        toast(r.message || `${n.name || '节点'}密码已修改`, 'ok', 5200);
        npForm.reset();
        updateNpInfo();
        setTimeout(() => refreshPage(), 900);
      } catch (ex) { toast(ex.message || '节点密码修改失败', 'err', 6000); }
      finally { npBtn.removeAttribute('aria-busy'); }
    });
  };

  // =====================================================================
  // 访问与部署（v4.4.0）
  // =====================================================================
  PAGES.access = async function (el) {
    const d = await api('/access');
    const s = d.settings || { mode: 'local', publicEnabled: false, publicBase: '' };
    const rows = d.rows || [];
    const nodes = d.nodes || [];
    const tunnels = d.tunnels || [];
    const isPublic = s.mode === 'public';
    const mode = isPublic ? 'public' : 'local';

    const nodeCards = nodes.map(n => {
      const local = n.id === 'local';
      const count = rows.filter(r => r.nodeId === n.id).length;
      return `<article class="acc-node-card ${local ? 'is-host' : 'is-vm'}" style="--nc:${local ? '#ff8a3d' : '#e3b45c'}">
        <div class="acc-node-top">
          <span class="acc-node-ico">${local ? ic('home') : ic('server')}</span>
          <div class="acc-node-main"><b>${esc(n.name)}</b><small>${esc(n.roleLabel || (local ? '物理主机 · 总控' : '虚拟机'))}${count ? ` · 已部署 ${count} 个应用` : ' · 尚未部署'}</small></div>
        </div>
        <p class="acc-node-desc">${local
          ? `扫描这台主机里所有对外应用，一键接入面板访问网关；每个应用自动分配 40000 段的本机网关端口（例如原端口 3000 → 网关 43000），立即生效。`
          : `扫描虚拟机里所有对外应用，自动更新 SSH 反向隧道（隧道端口 60000 段，约 5 秒重连），再自动分配 45000 段网关端口转发给 Windows 本机浏览器，不与主机的 3000 / 80 等端口撞车。`}</p>
        <button type="button" class="btn btn-primary btn-sm acc-deploy-btn" data-deploy-node="${esc(n.id)}">${ic('layers')}一键部署${local ? '主机' : '虚拟机'}应用</button>
      </article>`;
    }).join('');

    const rowHtml = rows.map(r => {
      const localOpen = r.localUrl || '';
      const pubOpen = r.publicUrl || '';
      const active = r.activeUrl || localOpen;
      return `<tr data-acc-row="${esc(r.nodeId)}:${esc(String(r.port))}">
        <td><b>${esc(r.nodeName || r.nodeId)}</b><div class="sub">原端口 :${esc(String(r.port))}</div></td>
        <td><b>${esc(r.name)}</b><div class="sub">${r.listening ? '<span class="badge ok"><span class="dot ok"></span>网关已启动</span>' : '<span class="badge warn">网关待恢复</span>'} ${r.service ? `<span class="mono small dim">${esc(String(r.service).replace(/\.service$/, ''))}</span>` : ''}</div></td>
        <td class="mono">:${esc(String(r.gatewayPort))}</td>
        <td><a class="port-url" href="${esc(active)}" target="_blank" rel="noopener">${esc(active)}</a>${pubOpen && pubOpen !== active ? `<div class="port-direct">公网：${esc(pubOpen)}</div>` : ''}${pubOpen && pubOpen !== active ? '' : (localOpen && localOpen !== active ? `<div class="port-direct">本地：${esc(localOpen)}</div>` : '')}</td>
        <td><div class="acts">
          <a class="btn btn-xs btn-primary" href="${esc(active)}" target="_blank" rel="noopener">${ic('external')}打开</a>
          ${localOpen && active !== localOpen ? `<a class="btn btn-xs btn-ghost" href="${esc(localOpen)}" target="_blank" rel="noopener">本地</a>` : ''}
          ${pubOpen && active !== pubOpen ? `<a class="btn btn-xs btn-ghost" href="${esc(pubOpen)}" target="_blank" rel="noopener">公网</a>` : ''}
          <button type="button" class="btn btn-xs btn-danger-ghost acc-remove" data-node="${esc(r.nodeId)}" data-port="${esc(String(r.port))}" title="移除这个应用的部署与网关（不会卸载应用）">${ic('trash')}移除部署</button>
        </div></td>
      </tr>`;
    }).join('');

    const tunnelHtml = tunnels.length ? `<div class="acc-tunnel-list">${tunnels.map(t => `<span class="acc-tunnel-chip"><b>${esc(String(t.target))}</b> → <a href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.hostname)}</a><small>${esc(t.nodeId === 'local' ? '主机' : (nodes.find(n => n.id === t.nodeId) || {}).name || '虚拟机')}</small></span>`).join('')}</div>` : '<div class="small muted">暂未检测到 cpolar 公网映射；可在服务器上配置 cpolar，或直接填写自定义公网域名。</div>';

    const uninstallLinux = 'sudo bash /opt/xy-panel/deploy/uninstall.sh --yes --purge';
    const uninstallWin = 'powershell -NoProfile -ExecutionPolicy Bypass -File "E:\\AI\\豆包\\星港中枢\\开发工作区\\scripts\\uninstall-windows.ps1" -RemoveAll';

    el.innerHTML = `<div class="stack access-page">
      <style>
        .access-page .acc-hero { padding: 18px 20px; border-radius: 14px; background: linear-gradient(135deg, rgba(255,138,61,.12), rgba(255,138,61,.03)); border: 1px solid rgba(255,138,61,.28); }
        .access-page .acc-hero h2 { margin: 0 0 6px; font-size: 20px; color: #fff; }
        .access-page .acc-hero p { margin: 0; color: #c9c3b8; font-size: 14px; line-height: 1.7; }
        .access-page .acc-node-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 14px; }
        .access-page .acc-node-card { padding: 16px; border-radius: 12px; background: #1f1d1a; border: 1px solid #35302a; border-left: 3px solid var(--nc, #ff8a3d); }
        .access-page .acc-node-top { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; }
        .access-page .acc-node-ico { width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; background: rgba(255,138,61,.14); color: #ff9a55; }
        .access-page .acc-node-main b { display: block; color: #fff; font-size: 15px; }
        .access-page .acc-node-main small { color: #a9a297; font-size: 12.5px; }
        .access-page .acc-node-desc { margin: 0 0 12px; color: #c9c3b8; font-size: 13.5px; line-height: 1.65; }
        .access-page .acc-node-desc code { color: #ffb37a; }
        .access-page .acc-settings-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; align-items: end; }
        .access-page .acc-mode-opt { display: flex; align-items: flex-start; gap: 10px; padding: 12px; border: 1px solid #3a342d; border-radius: 10px; background: #1c1a17; cursor: pointer; }
        .access-page .acc-mode-opt.on { border-color: #ff8a3d; background: rgba(255,138,61,.10); }
        .access-page .acc-mode-opt input { margin-top: 3px; accent-color: #ff8a3d; }
        .access-page .acc-mode-opt b { color: #fff; font-size: 14px; display: block; }
        .access-page .acc-mode-opt small { color: #a9a297; font-size: 12.5px; line-height: 1.5; display: block; margin-top: 2px; }
        .access-page .acc-switch { display: inline-flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 10px; border: 1px solid #3a342d; background: #1c1a17; cursor: pointer; width: 100%; }
        .access-page .acc-switch input { width: 18px; height: 18px; accent-color: #ff8a3d; }
        .access-page .acc-switch b { color: #fff; font-size: 14px; }
        .access-page .acc-switch small { color: #a9a297; display: block; font-size: 12px; }
        .access-page .acc-tunnel-list { display: flex; flex-wrap: wrap; gap: 8px; }
        .access-page .acc-tunnel-chip { display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px; border-radius: 999px; background: #25211d; border: 1px solid #3b342c; font-size: 12.5px; color: #d7d1c6; }
        .access-page .acc-tunnel-chip a { color: #ff9a55; text-decoration: none; }
        .access-page .acc-tunnel-chip small { color: #8f887d; }
        .access-page .acc-cmd-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-top: 6px; }
        .access-page .acc-cmd-row code { flex: 1 1 360px; padding: 9px 11px; border-radius: 8px; background: #141210; border: 1px solid #332d27; color: #ffd2ad; font-size: 12.5px; word-break: break-all; }
        .access-page .inv-app-deployed { border-color: rgba(255,138,61,.35); }
        .access-page .ov-deploy-act { display: flex; gap: 8px; flex-wrap: wrap; }
      </style>

      <section class="acc-hero">
        <div class="ov-kicker">APPLICATION GATEWAY // 一键部署 · 本机可达</div>
        <h2>让每个应用都能在 Windows 本机浏览器里直接打开</h2>
        <p>如果虚拟机里的应用还在用旧的局域网直连地址，Windows 电脑不在虚拟机内网里时会打不开。现在主服务器统一开网关：主机应用用 <b>40000–44999</b> 的网关端口，虚拟机应用自动经 SSH 反向隧道（<b>60000 段</b>）再由主服务器用 <b>45000 起</b>的网关端口转发成 <code>http://${esc(d.host || '你的服务器IP')}:网关端口</code>，按节点自动分段、不会撞端口，本地浏览器点开即用。</p>
      </section>

      ${(d.version || '').length ? `<div class="note">${ic('info')}<div>当前主面板版本 <b>${esc(d.version || '公测版 1.2.2')}</b> · 主服务器地址 <code>${esc(d.host || '')}</code> · 网关端口段 <code>40000–59999</code>（主服务器按节点分段监听，自动分配） / <code>60000–64999</code>（虚拟机反向隧道内部使用）</div></div>` : ''}

      <section class="card">
        <div class="card-h"><h2>${ic('layers')}第一步：一键部署节点里的所有应用</h2><span class="more">扫描 → 接入矩阵 → 生成可打开地址</span></div>
        <div class="card-sub">点一下就会扫描这台机器上的全部 Web 应用（网站、面板、MyHub、象棋、Ollama 等），自动跳过 MySQL / Redis / DNS 这类纯内部服务。</div>
        <div class="acc-node-grid">${nodeCards}</div>
      </section>

      <section class="card">
        <div class="card-h"><h2>${ic('globe')}第二步：选择访问方式（本地 / 公网）</h2><span class="more">当前：<b>${mode === 'public' ? '公网方式' : '本地方式'}</b>${s.publicEnabled ? ' · 公网已允许' : ' · 公网已关闭'}</span></div>
        <div class="card-sub">本地方式只在你家 Wi-Fi / 局域网 / Tailscale 内访问；公网方式默认关闭，需要时打开，优先复用 cpolar 已映射的域名。</div>
        <form id="acc-settings-form" class="stack" style="gap:14px">
          <div class="acc-settings-grid">
            <label class="acc-mode-opt ${mode === 'local' ? 'on' : ''}" data-mode-opt="local">
              <input type="radio" name="acc-mode" value="local" ${mode === 'local' ? 'checked' : ''}>
              <span><b>本地方式（推荐，稳定）</b><small>Windows 本机通过主服务器网关地址直接打开，不依赖公网隧道。</small></span>
            </label>
            <label class="acc-mode-opt ${mode === 'public' ? 'on' : ''}" data-mode-opt="public">
              <input type="radio" name="acc-mode" value="public" ${mode === 'public' ? 'checked' : ''}>
              <span><b>公网方式（可选，可关）</b><small>优先使用 cpolar 已映射的域名；没映射时使用下方自定义公网域名。</small></span>
            </label>
          </div>
          <div class="acc-settings-grid">
            <label class="acc-switch">
              <input type="checkbox" id="acc-public-enabled" ${s.publicEnabled ? 'checked' : ''}>
              <span><b>允许公网访问</b><small>不勾选 = 公网方式关闭，矩阵只显示本地网关入口</small></span>
            </label>
            <div class="field" style="margin:0">
              <label>自定义公网域名（可选）</label>
              <input class="input" id="acc-public-base" value="${esc(s.publicBase || '')}" placeholder="例如 panel.example.com 或 https://panel.example.com">
              <div class="small muted" style="margin-top:4px">只有 cpolar 没覆盖到的端口才会用这个域名 + 网关端口；不懂就留空。</div>
            </div>
            <div><button class="btn btn-primary" type="submit" id="acc-save">${ic('check')}保存访问方式</button></div>
          </div>
        </form>
        <div style="margin-top:14px">
          <div class="small muted" style="margin-bottom:6px">检测到的 cpolar 公网映射（只读，来自本机和各节点的外网通道）：</div>
          ${tunnelHtml}
        </div>
      </section>

      <section class="card">
        <div class="card-h"><h2>${ic('box')}已部署应用（${rows.length}）</h2><span class="more">本机地址与公网地址都可以直接点开</span></div>
        <div class="card-sub">每行都会同时保留本地和公网两个入口（检测到公网映射时）；移除某一行只撤销部署和网关，不会卸载应用本体。</div>
        ${rows.length ? `<div class="tbl-wrap"><table class="tbl acc-table">
          <thead><tr><th>节点 / 原端口</th><th>应用</th><th>网关端口</th><th>访问地址（当前方式加粗）</th><th>操作</th></tr></thead>
          <tbody>${rowHtml}</tbody>
        </table></div>` : `<div class="empty"><div class="big">${svg('layers')}</div><div>还没有部署任何应用。<br><span class="muted">点上面节点卡片的「一键部署」开始，大约 1–5 秒完成。</span></div></div>`}
      </section>

      <section class="card acc-danger-card">
        <div class="card-h"><h2>${ic('trash')}清理配置与一键删除命令</h2><span class="more">清空配置只撤销部署；彻底卸载才删除软件</span></div>
        <div class="stack" style="gap:12px">
          <div class="note">${ic('info')}<div><b>清空全部配置</b>：停止所有访问网关、撤销所有已部署应用、关闭公网访问并清空部署记录；不会卸载星港中枢，也不会删除服务器上的网站数据。</div></div>
          <div><button type="button" class="btn btn-danger-ghost" id="acc-cleanup">${ic('trash')}清空全部配置（网关 + 部署 + 公网设置）</button></div>
          <div style="border-top:1px solid #2e2923;padding-top:12px">
            <b>一键彻底卸载星港中枢（保留其他网站 / 数据库 / 小缘总管）</b>
            <div class="small muted" style="margin:4px 0 6px">在要卸载的那台 Ubuntu（主机或虚拟机）SSH 终端里执行；卸载面板、网关、虚拟机反向隧道和 <code>/opt/xy-panel</code> 数据：</div>
            <div class="acc-cmd-row"><code>${esc(uninstallLinux)}</code><button type="button" class="btn btn-sm" data-copy-cmd="${esc(uninstallLinux)}">${ic('copy')}复制命令</button></div>
          </div>
          <div style="border-top:1px solid #2e2923;padding-top:12px">
            <b>Windows 桌面端一键清理（C 盘零残留）</b>
            <div class="small muted" style="margin:4px 0 6px">在 Windows PowerShell 里执行；会删除桌面快捷方式、开始菜单快捷方式、C 盘临时缓存与旧测试遗留，并可选删除 E 盘的程序文件：</div>
            <div class="acc-cmd-row"><code>${esc(uninstallWin)}</code><button type="button" class="btn btn-sm" data-copy-cmd="${esc(uninstallWin)}">${ic('copy')}复制命令</button></div>
          </div>
        </div>
      </section>
    </div>`;

    const deploy = async (nodeId, btn) => {
      const node = nodes.find(n => n.id === nodeId) || { name: nodeId, id: nodeId };
      btn.setAttribute('aria-busy', '1'); btn.disabled = true;
      const old = btn.innerHTML; btn.innerHTML = `${ic('refresh')}正在扫描并部署…`;
      toast(nodeId === 'local' ? '正在扫描主机应用并启动访问网关…' : '正在更新虚拟机端口转发（约 5 秒）并启动网关…', 'info', 5000);
      try {
        const r = await api('/access/deploy', { method: 'POST', body: { nodeId } });
        if (X.invalidateAccess) X.invalidateAccess();
        if (X.refreshAccess) await X.refreshAccess(true);
        toast(r.message || '部署完成', r.ok ? 'ok' : 'err', 6000);
        if ((r.failed || []).length) setTimeout(() => toast('部署失败项：' + r.failed.map(f => `${f.name}:${f.error}`).join('；'), 'err', 7000), 300);
        setTimeout(refreshPage, 600);
      } catch (e) { toast(e.message || '一键部署失败', 'err'); }
      finally { btn.disabled = false; btn.innerHTML = old; }
    };
    $$('[data-deploy-node]', el).forEach(b => b.addEventListener('click', () => deploy(b.dataset.deployNode, b)));

    const form = $('#acc-settings-form', el);
    $$('.acc-mode-opt', el).forEach(lab => lab.addEventListener('click', () => {
      $$('.acc-mode-opt', el).forEach(x => x.classList.remove('on')); lab.classList.add('on');
    }));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const modeVal = (form.querySelector('input[name="acc-mode"]:checked') || {}).value || 'local';
      const pubOn = !!$('#acc-public-enabled', el).checked;
      const pubBase = ($('#acc-public-base', el).value || '').trim();
      if (modeVal === 'public' && !pubOn) { toast('要使用公网方式，请先勾选「允许公网访问」', 'err'); return; }
      const btn = $('#acc-save', el); btn.setAttribute('aria-busy', '1');
      try {
        const r = await api('/access/settings', { method: 'POST', body: { mode: modeVal, publicEnabled: pubOn, publicBase: pubBase } });
        if (X.invalidateAccess) X.invalidateAccess();
        if (X.refreshAccess) await X.refreshAccess(true);
        toast(r.message || '访问方式已保存', 'ok');
        setTimeout(refreshPage, 400);
      } catch (ex) { toast(ex.message || '保存失败', 'err'); }
      finally { btn.removeAttribute('aria-busy'); }
    });

    el.querySelectorAll('.acc-remove').forEach(b => b.addEventListener('click', async () => {
      const nodeId = b.dataset.node, port = b.dataset.port;
      const ok = await confirmBox('移除部署', `确定移除端口 <code>${esc(port)}</code> 的访问网关与矩阵入口吗？<br><span class="small muted">只撤销部署，不会卸载应用本体。</span>`, { okText: '移除部署', danger: true });
      if (!ok) return;
      b.setAttribute('aria-busy', '1');
      try {
        const r = await api('/access/undeploy', { method: 'POST', body: { nodeId, port: Number(port) } });
        if (X.invalidateAccess) X.invalidateAccess();
        if (X.refreshAccess) await X.refreshAccess(true);
        toast(r.message || '已移除部署', 'ok');
        setTimeout(refreshPage, 400);
      } catch (ex) { toast(ex.message || '移除失败', 'err'); b.removeAttribute('aria-busy'); }
    }));

    const cleanBtn = $('#acc-cleanup', el);
    if (cleanBtn) cleanBtn.addEventListener('click', async () => {
      const ok = await confirmBox('清空全部配置', '确定清空<b>全部部署、网关和公网访问设置</b>吗？<br><span class="small muted">只撤销接入与配置，不会卸载星港中枢或删除其他网站数据。</span>', { okText: '清空配置', danger: true });
      if (!ok) return;
      cleanBtn.setAttribute('aria-busy', '1');
      try {
        const r = await api('/access/cleanup', { method: 'POST', body: {} });
        if (X.invalidateAccess) X.invalidateAccess();
        if (X.refreshAccess) await X.refreshAccess(true);
        toast(r.message || '已清空全部配置', 'ok');
        setTimeout(refreshPage, 400);
      } catch (ex) { toast(ex.message || '清空失败', 'err'); cleanBtn.removeAttribute('aria-busy'); }
    });

    $$('[data-copy-cmd]', el).forEach(b => b.addEventListener('click', async () => {
      try { if (X.copyText) await X.copyText(b.dataset.copyCmd || ''); else await navigator.clipboard.writeText(b.dataset.copyCmd || ''); toast('命令已复制', 'ok'); }
      catch (_) { toast('复制失败，请手动复制', 'err'); }
    }));
  };

  window.XY_PAGES = PAGES;
})();