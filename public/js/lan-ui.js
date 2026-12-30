/* 星港中枢 · 连接管理 / 局域网扫描（公测版 1.2.2）
 * 连接管理：手机怎么连到这台主机，主机有哪些地址，一键复制连接指引，并说明手机接入主主机（自动上报设备信息）。
 * 局域网扫描：扫描当前主机所在 Wi-Fi / 局域网内在线设备；IP 直接显示不遮罩，设备名扫不到就写「未获取名称」，不影响用 IP 认手机。
 */
(function () {
  'use strict';
  const X = window.XY;
  const { $, $$, esc, ic, api, toast, copyText, fmtTime, badge } = X;
  const PAGES = window.XY_PAGES = window.XY_PAGES || {};
  const ACTION_LABEL = { login: '登录面板', logout: '退出登录', fleet_node_save: '接入节点', settings_save: '保存设置', password_change: '修改密码', mobile_join: '手机接入主主机', mobile_remove: '移除手机记录' };

  function refreshPrivacy() {
    try { if (window.XY_PRIVACY && window.XY_PRIVACY.refresh) window.XY_PRIVACY.refresh(); } catch (_) {}
  }

  PAGES.connect = async function (el) {
    el.innerHTML = `<div class="stack">
      <section class="card"><div class="card-h"><h2>${ic('phone')}连接管理</h2><span class="more">手机连接这台主机</span></div>
        <div class="conn-loading">${ic('refresh')}正在读取主机连接地址…</div></section>
    </div>`;
    refreshPrivacy();
    let data = null, settings = {};
    try {
      const res = await Promise.all([
        api('/fleet/self-urls'),
        api('/settings').catch(() => ({})),
      ]);
      data = res[0] || {};
      settings = res[1] || {};
    } catch (e) {
      el.innerHTML = `<div class="stack"><section class="card"><div class="card-h"><h2>${ic('phone')}连接管理</h2></div>
        <div class="note danger">${ic('alert')}<div>读取连接地址失败：${esc(e.message || '请稍后再试')}<br><button type="button" class="btn btn-sm" id="conn-retry">${ic('refresh')}重新读取</button></div></div></section></div>`;
      const btn = $('#conn-retry', el); if (btn) btn.addEventListener('click', () => PAGES.connect(el));
      refreshPrivacy();
      return;
    }
    if (!el.isConnected && !document.body.contains(el)) return;
    const lan = (data.lan || []).filter(Boolean);
    const ts = (data.tailscale || []).filter(Boolean);
    const pub = (data.public || []).filter(x => x && x.url);
    const recommended = data.recommended || '';
    const primary = lan[0] || recommended || ts[0] || (pub[0] && pub[0].url) || '';
    const port = data.port || settings.port || 8787;
    const user = settings.user || '';
    const hostname = data.hostname || '';
    const rows = [];
    const addRow = (url, tag, note, cls) => { rows.push({ url, tag, note, cls: cls || '' }); return rows.length - 1; };
    let htmlRows = '';
    if (lan.length) {
      htmlRows += `<div class="conn-group"><div class="conn-group-t">${ic('wifi')}同一个 Wi-Fi / 局域网 <span class="tag ok">在家 / 同一路由器优先用</span></div>`;
      for (const u of lan) {
        const i = addRow(u, '同一个 Wi-Fi', '手机和主机连同一个路由器 / 同一个 Wi-Fi 时使用');
        htmlRows += `<div class="conn-row"><div class="conn-row-main"><code class="code conn-url">${esc(u)}</code><div class="small muted">${esc(rows[i].note)}</div></div><button type="button" class="btn btn-sm btn-ghost" data-conn-copy="${i}">${ic('copy')}复制</button></div>`;
      }
      htmlRows += '</div>';
    } else {
      htmlRows += `<div class="conn-group"><div class="conn-group-t">${ic('wifi')}同一个 Wi-Fi / 局域网</div><div class="note warn">${ic('alert')}<div>没有检测到主机的局域网地址。请确认这台 Ubuntu 主机插了网线或连着 Wi-Fi，并且「外网通道 / 网络」里能看到它的局域网 IP。</div></div></div>`;
    }
    if (ts.length) {
      htmlRows += `<div class="conn-group"><div class="conn-group-t">${ic('satellite')}Tailscale 组网 <span class="tag">不在家 / 用流量时用</span></div>`;
      for (const u of ts) {
        const i = addRow(u, 'Tailscale', '手机和主机都登录同一个 Tailscale 账号后可用');
        htmlRows += `<div class="conn-row"><div class="conn-row-main"><code class="code conn-url">${esc(u)}</code><div class="small muted">${esc(rows[i].note)}</div></div><button type="button" class="btn btn-sm btn-ghost" data-conn-copy="${i}">${ic('copy')}复制</button></div>`;
      }
      htmlRows += '</div>';
    } else {
      htmlRows += `<div class="conn-group"><div class="conn-group-t">${ic('satellite')}Tailscale 组网</div><div class="small muted">还没有 Tailscale 地址。外出用流量想连主机时，去「外网通道」按引导在主机和手机登录同一个 Tailscale 账号，这里会自动出现地址。</div></div>`;
    }
    if (pub.length) {
      htmlRows += `<div class="conn-group"><div class="conn-group-t">${ic('globe')}公网域名 / 隧道 <span class="tag">任何网络都能试</span></div>`;
      for (const p of pub) {
        const i = addRow(p.url, p.label || '公网地址', '已发布到公网 / 隧道的面板地址，手机用流量也能打开');
        htmlRows += `<div class="conn-row"><div class="conn-row-main"><code class="code conn-url">${esc(p.url)}</code><div class="small muted">${esc(p.label || '')} · ${esc(rows[i].note)}</div></div><button type="button" class="btn btn-sm btn-ghost" data-conn-copy="${i}">${ic('copy')}复制</button></div>`;
      }
      htmlRows += '</div>';
    } else {
      htmlRows += `<div class="conn-group"><div class="conn-group-t">${ic('globe')}公网域名 / 隧道</div><div class="small muted">还没有公网地址。需要在外网直接打开时，去「外网通道」配置 cpolar / Cloudflare，或到「新服务器 · 一键部署 → 已有个人域名」发布星港中枢面板。</div></div>`;
    }
    const guide = [
      '【星港中枢 · 手机连接指引】',
      hostname ? `主机：${hostname}` : '主机：星港中枢主控服务器',
      '',
      '第 1 步：手机和主机连同一个 Wi-Fi（外出时手机和主机都登录同一个 Tailscale 账号）。',
      '第 2 步：打开手机上的星港中枢（公测版 1.2.2）→ 底部「设备」→ 点「添加新设备」。',
      `第 3 步：面板地址填：${primary || '（先到主机「连接管理」页复制地址）'}`,
      '第 4 步：点「测试连接」，成功后点「保存设备」。',
      '第 5 步：回首页点「进入主控」，账号和密码填这台主机面板的登录账号和密码。',
      '第 6 步：登录后手机型号、Android 版本、IP、电量会自动登记到主主机首页「我的设备 → 已接入的手机」。',
      '',
      '小提示：如果地址里没写端口，APP 会用默认端口；打不开时换下面其它地址试（比如从同一个 Wi-Fi 换成 Tailscale 或公网地址）。',
    ].join('\n');
    const audit = Array.isArray(settings.audit) ? settings.audit.slice(-8).slice().reverse() : [];
    const auditRows = audit.length ? audit.map(a => `<tr>
      <td class="mono small">${esc(fmtTime(a.t))}</td>
      <td class="mono small">${esc(a.ip || '-')}</td>
      <td>${esc(ACTION_LABEL[a.action] || a.action || '登录面板')}</td>
      <td class="small">${esc(a.user || a.detail || '')}</td>
      <td>${a.ok ? badge('成功', 'ok') : badge('失败', 'danger')}</td>
    </tr>`).join('') : '<tr><td colspan="5" class="muted small">还没有连接 / 登录记录。</td></tr>';
    el.innerHTML = `<div class="stack">
      <section class="card conn-hero">
        <div class="card-h"><h2>${ic('phone')}连接管理 · 手机怎么连这台主机</h2><span class="more">${
          lan.length ? '同一 Wi-Fi 优先用「局域网地址」' : (ts.length ? '用 Tailscale 地址' : (pub.length ? '用公网地址' : '只在同一个 Wi-Fi 下可用'))
        }</span></div>
        <div class="conn-primary">
          <div>
            <div class="conn-primary-label">推荐手机填的面板地址</div>
            <code class="code conn-primary-url">${esc(primary || '暂未检测到可用地址')}</code>
          </div>
          <div class="conn-primary-btns">
            <button type="button" class="btn btn-primary" id="conn-copy-guide">${ic('copy')}一键复制连接指引</button>
          </div>
        </div>
        <ol class="conn-steps">
          <li><b>手机和主机连同一个 Wi-Fi</b><span class="small muted">在家或宿舍用这个最省事；在外面就用 Tailscale 或公网地址。</span></li>
          <li><b>打开手机星港中枢，点底部「设备」→「添加新设备」</b><span class="small muted">会弹出一个让填「面板地址」的小窗口。</span></li>
          <li><b>把上面的推荐地址粘贴进「面板地址」</b><span class="small muted">点地址旁边的复制按钮，或点「一键复制连接指引」后粘贴到手机。</span></li>
          <li><b>点「测试连接」，成功后点「保存设备」</b><span class="small muted">提示连不上时，换同一张卡片里的其它地址（Tailscale / 公网）再试。</span></li>
          <li><b>回首页点「进入主控」，输入主机面板账号和密码</b><span class="small muted">${user ? `这台主机的登录账号是 ${esc(user)}；` : ''}星港中枢没有通用默认密码，密码就是你在主机设置里使用的面板密码。登录后手机会自动登记到这台主机的「已接入的手机」。</span></li>
        </ol>
      </section>

      <section class="card conn-phone-card">
        <div class="card-h"><h2>${ic('phone')}手机能当服务器吗？现在手机怎么接入主主机</h2><span class="more">公测版 1.2.2</span></div>
        <div class="conn-phone-grid">
          <div class="conn-phone-col">
            <b>普通安卓手机不能直接当星港中枢服务器</b>
            <p class="small muted">不 root 的手机装不了 Ubuntu 服务端，没有 systemd / Docker，息屏后系统还会清理后台；手机没有常驻节点信息，所以以前手机连上主机后，主机的「我的设备」里看不到它。</p>
            <p class="small muted">满足条件可以跑临时轻量服务：Android 7.0 以上、剩余存储 ≥ 2GB、内存 ≥ 4GB、能安装 Termux；在 Termux 里装 Node.js 可以跑简单网页或文件服务，但要关闭电池优化并保持常亮，只适合临时测试，不建议拿它替主主机。</p>
          </div>
          <div class="conn-phone-col">
            <b>现在：手机装上公测版 1.2.2 就会自动接入</b>
            <p class="small muted">手机端安装「星港中枢 公测版 1.2.2」APK → 添加这台主机地址 → 登录并进入主控。APP 会自动上报手机型号、Android 版本、局域网 IP、电量、网络和 APP 版本，主主机首页「我的设备」下面就会出现「已接入的手机」。</p>
            <p class="small muted">不用 root，不用额外给手机装服务器或插件；手机一上线电脑端立刻提醒并刷新卡片（每 8 秒一次心跳），关闭 APP 约 30 秒后显示离线。局域网扫描也会用上报的 IP 直接显示手机型号，扫不到设备名也能认出来。</p>
          </div>
        </div>
      </section>

      <div class="grid g2" style="align-items:start">
        <section class="card">
          <div class="card-h"><h2>${ic('link')}主机连接地址</h2><span class="more">点地址旁的复制按钮直接复制原文</span></div>
          <div class="conn-addr-list">${htmlRows}</div>
          <div class="note" style="margin-top:12px">${ic('info')}<div>当前主机面板端口：<code class="code">${esc(String(port))}</code>。同一个 Wi-Fi 用<b>局域网地址</b>最稳；手机用流量时用 <b>Tailscale</b> 或<b>公网地址</b>。IP / 域名地址默认被小眼睛遮住，端口直接显示；点卡片右上角大眼睛可以一次看清整块。</div></div>
        </section>

        <div class="stack">
          <section class="card">
            <div class="card-h"><h2>${ic('wifi')}现在适合用哪种连接</h2><span class="more">按手机所在网络选</span></div>
            <dl class="kv conn-kv">
              <dt>同一个 Wi-Fi</dt><dd>${lan.length ? `可用 · 共 ${lan.length} 个局域网地址` : '未检测到局域网地址'}</dd>
              <dt>外出用流量</dt><dd>${ts.length ? `可用 · Tailscale 共 ${ts.length} 个地址` : '未检测到 Tailscale 地址'}</dd>
              <dt>公网 / 域名</dt><dd>${pub.length ? `可用 · 共 ${pub.length} 个公网地址` : '未配置公网地址'}</dd>
              <dt>本机端口</dt><dd>${esc(String(port))}</dd>
            </dl>
            <div class="mt12 conn-links">
              <a class="btn btn-sm" href="#/remote">${ic('satellite')}去外网通道配置</a>
              <a class="btn btn-sm" href="#/onboard">${ic('layers')}已有个人域名 / 新服务器部署</a>
              <a class="btn btn-sm" href="#/lan">${ic('wifi')}扫描局域网里的手机</a>
            </div>
            <div class="note" style="margin-top:12px">${ic('info')}<div>${esc(data.hint || '局域网地址只适合同一个 Wi-Fi；Tailscale 需手机与主机登录同一账号；公网地址需要你已配置个人域名或隧道。')}</div></div>
          </section>

          <section class="card">
            <div class="card-h"><h2>${ic('clock')}最近连接 / 登录记录</h2><span class="more">最近 ${audit.length} 条</span></div>
            <div class="tbl-wrap"><table class="tbl"><thead><tr><th>时间</th><th>来源 IP</th><th>动作</th><th>账号</th><th>结果</th></tr></thead><tbody>${auditRows}</tbody></table></div>
          </section>
        </div>
      </div>
    </div>`;

    const copyOne = async (text, okMsg) => {
      const ok = await copyText(text);
      if (ok === false) toast('复制失败，请手动选中复制', 'err');
      else toast(okMsg || '已复制', 'ok');
    };
    $$('[data-conn-copy]', el).forEach(b => b.addEventListener('click', () => {
      const r = rows[Number(b.dataset.connCopy)];
      if (r) copyOne(r.url, '地址已复制，粘贴到手机「添加新设备 → 面板地址」即可');
    }));
    const gbtn = $('#conn-copy-guide', el);
    if (gbtn) gbtn.addEventListener('click', () => copyOne(guide, '连接指引已复制，粘贴到手机照着填就行'));
    refreshPrivacy();
  };

  PAGES.lan = async function (el) {
    let busy = false;
    const shell = (inner) => { el.innerHTML = `<div class="stack">${inner}</div>`; refreshPrivacy(); };
    shell(`<section class="card"><div class="card-h"><h2>${ic('wifi')}局域网扫描</h2><span class="more">同一 Wi-Fi / 局域网内的在线设备 · 直接显示 IP</span></div>
      <div class="lan-loading">${ic('refresh')}<div><b>正在扫描当前网段里的设备…</b><div class="small muted">会向当前网段发探测并读取设备的 IP、名称和 MAC，通常需要几秒钟，请不要关闭页面。</div></div></div></section>`);

    const doScan = async (force) => {
      if (busy) return;
      busy = true;
      let d = null;
      try { d = await api('/lan/scan' + (force ? '?force=1' : '')); }
      catch (e) { d = { ok: false, error: e.message || '请求扫描接口失败', devices: [] }; }
      busy = false;
      if (!document.body.contains(el)) return;
      const devices = Array.isArray(d.devices) ? d.devices : [];
      const subnets = Array.isArray(d.subnets) ? d.subnets : [];
      const subnetRows = subnets.length ? subnets.map(s => `<div class="lan-sub"><span class="tag">${esc(s.iface)}</span><code class="code">${esc(s.cidr)}</code><span class="small muted">本机 ${esc(s.ip)}${s.gateway ? ' · 网关 ' + esc(s.gateway) : ''}</span></div>`).join('') : '<span class="muted small">暂无网段信息</span>';
      if (!d.ok) {
        shell(`<section class="card"><div class="card-h"><h2>${ic('wifi')}局域网扫描</h2><span class="more">扫描暂时不可用</span></div>
          <div class="note warn">${ic('alert')}<div><b>没有完成扫描：</b>${esc(d.error || '当前环境无法扫描局域网')}</div></div>
          <p class="small muted">局域网扫描需要在 Ubuntu 主机（连着 Wi-Fi 或网线）上运行；如果你在虚拟机或离线节点，可能找不到局域网网卡。</p>
          <button type="button" class="btn btn-primary" id="lan-rescan">${ic('refresh')}重新扫描</button></section>`);
        const b = $('#lan-rescan', el); if (b) b.addEventListener('click', () => doScan(true));
        refreshPrivacy();
        return;
      }
      const knownPhone = devices.filter(x => x.kind === 'phone').length;
      const guessPhone = devices.filter(x => x.kind === 'phone-guess').length;
      const registeredPhone = devices.filter(x => x.registeredPhone).length;
      const rows = devices.length ? devices.map(x => {
        const kindCls = x.kind === 'self' ? 'ok' : (x.kind === 'gateway' ? 'warn' : ((x.kind === 'phone' || x.kind === 'phone-guess') ? 'brand' : ''));
        const icon = (x.kind === 'phone' || x.kind === 'phone-guess') ? ic('phone') : (x.kind === 'gateway' ? ic('globe') : (x.kind === 'self' ? ic('cpu') : ic('server')));
        const nm = x.name || '';
        const unknown = !nm && !x.isSelf && !x.isGateway;
        const extra = [x.nameSource, x.registeredPhone ? x.android : '', x.registeredPhone && x.batteryLevel != null ? ('电量 ' + x.batteryLevel + '%') : ''].filter(Boolean).join(' · ');
        return `<tr class="${x.registeredPhone ? 'lan-row-phone' : ''}">
          <td><code class="code lan-ip">${esc(x.ip)}</code>${x.registeredPhone ? '<span class="tag brand lan-reg-tag">已接入手机</span>' : ''}</td>
          <td><div class="lan-name ${unknown ? 'is-unknown' : ''}">${icon}${nm ? `<b>${esc(nm)}</b>` : '<span class="lan-unknown">未获取名称</span>'}</div>${unknown ? '<div class="small muted">扫不到名字不影响，看 IP 就能对照手机</div>' : (extra ? `<div class="small muted">${esc(extra)}</div>` : '')}${x.kind === 'phone-guess' && !x.registeredPhone ? '<div class="small muted">未广播名字 · 随机 MAC 推测为手机 / 平板</div>' : ''}</td>
          <td><code class="code">${esc(x.mac || '—')}</code></td>
          <td><span class="tag ${kindCls}">${esc(x.kindLabel || '局域网设备')}</span></td>
          <td class="small muted">${esc(x.source || 'ARP 邻居表')}</td>
        </tr>`;
      }).join('') : '<tr><td colspan="5" class="muted small">这次扫描没有发现在线设备。请确认手机和主机连的是同一个 Wi-Fi / 路由器，然后点「重新扫描」；手机装了公测版 1.2.2 并登录过这台主机也会自动出现在这里。</td></tr>';
      shell(`
        <section class="card">
          <div class="card-h"><h2>${ic('wifi')}局域网扫描</h2><span class="more">${esc(d.time ? fmtTime(d.time) : '')}${d.cached ? ' · 6 秒内缓存' : ''}</span></div>
          <div class="lan-top">
            <div class="lan-stats">
              <div class="lan-stat"><span class="small muted">发现在线设备</span><b>${esc(String(devices.length))}</b><span class="small muted">台（手机 / 平板 ${esc(String(knownPhone + guessPhone))} 台${registeredPhone ? '，其中已接入星港手机端 ' + esc(String(registeredPhone)) + ' 台' : ''}）</span></div>
              <div class="lan-stat"><span class="small muted">扫描耗时</span><b>${esc((Number(d.elapsedMs || 0) / 1000).toFixed(1))}</b><span class="small muted">秒 · 探测 ${esc(String(d.scanned || 0))} 个地址</span></div>
            </div>
            <div class="lan-actions">
              <button type="button" class="btn btn-primary" id="lan-rescan">${ic('refresh')}重新扫描</button>
            </div>
          </div>
          <div class="lan-subnets"><div class="small muted">当前扫描网段（这台主机所在的局域网）：</div>${subnetRows}</div>
          ${d.warning || d.partial ? `<div class="note warn" style="margin-top:12px">${ic('alert')}<div>${esc(d.warning || '当前只显示已接入的手机，网段扫描暂不可用')}</div></div>` : ''}
          <div class="note" style="margin-top:12px">${ic('info')}<div>本页<b>不启用小眼睛遮罩</b>：IP 地址直接显示，设备名扫不到就写「未获取名称」，不影响用 IP 认手机（手机「设置 → WLAN → 当前网络」里能看到它的 IP）。手机装了星港中枢手机端并登录过这台主机后，这里会直接用上报的 IP 显示手机型号、Android 版本和电量。</div></div>
        </section>
        <section class="card">
          <div class="card-h"><h2>${ic('server')}在线设备列表</h2><span class="more">IP 在最前面 · 按 本机 → 路由器 → 手机 → 其他 排序</span></div>
          <div class="tbl-wrap"><table class="tbl lan-tbl"><thead><tr><th>IP 地址</th><th>设备名称（扫到就显示）</th><th>MAC 地址</th><th>类型</th><th>发现方式</th></tr></thead><tbody>${rows}</tbody></table></div>
          ${d.note ? `<div class="small muted lan-foot-note" style="margin-top:10px">${ic('info')} ${esc(d.note)}</div>` : ''}
        </section>`);
      const b = $('#lan-rescan', el); if (b) b.addEventListener('click', () => doScan(true));
      refreshPrivacy();
    };
    await doScan(false);
  };
})();