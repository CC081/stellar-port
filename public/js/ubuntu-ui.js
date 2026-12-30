/* 星港中枢 · 可视化 Ubuntu 管家 / 全盘文件 / 终端 / 网站全盘识别 / 新服务器一键部署 */
(function () {
  'use strict';
  const X = window.XY;
  const PAGES = window.XY_PAGES = window.XY_PAGES || {};
  const { $, $$, esc, svg, ic, api, apiUrl, toast, openModal, confirmBox, copyText, fmtBytes, fmtTime, fmtUptime } = X;

  function refreshPage() { window.dispatchEvent(new HashChangeEvent('hashchange')); }
  function loadingHtml(t) { return `<div class="loading"><span class="spinner"></span>${esc(t || '加载中')}…</div>`; }
  function nodeName(id) {
    const f = (X.state && X.state.fleet) || {};
    const n = (f.nodes || []).find(x => x.id === id) || (id === 'local' ? { name: '本机（主控服务器）' } : null);
    return n ? n.name : (id || 'local');
  }
  function nodeOptionsHtml(sel) {
    const nodes = ((X.state && X.state.fleet) || {}).nodes || [{ id: 'local', name: '本机（主控服务器）', kind: 'local' }];
    return nodes.map(n => `<option value="${esc(n.id)}" ${n.id === sel ? 'selected' : ''}>${esc(n.name)}${n.id === 'local' ? ' · 主控服务器' : (n.online ? ' · 在线' : '')}</option>`).join('');
  }
  function bindNodeSelect(sel, onDone) {
    if (!sel) return;
    sel.addEventListener('change', () => {
      const id = sel.value;
      if (!id || id === 'all') return;
      if (X.setNode) X.setNode(id);
      if (onDone) onDone(id);
    });
  }
  function jumpFiles(fullPath) {
    let rel = String(fullPath || '').replace(/^\/+/, '');
    try { sessionStorage.setItem('xy_files_jump', JSON.stringify({ root: 'system', path: rel })); } catch (_) {}
    location.hash = '#/files';
  }
  function stPill(ok, text, warn) {
    return `<span class="tag ${ok ? 'tag-ok' : (warn ? 'tag-warn' : 'tag-bad')}">${esc(text)}</span>`;
  }
  function q(s) { return encodeURIComponent(String(s == null ? '' : s)); }

  // =====================================================================
  // 1) 新服务器 · 一键部署（#/onboard）
  // =====================================================================
  PAGES.onboard = async function (el) {
    // v4.7.0：先立即画出标题与加载提示，再读取隧道状态，避免点击后长时间空白
    el.innerHTML = `<div class="stack onboard-page v45-page">
      <section class="onboard-hero">
        <div class="hero-eyebrow"><span class="live-dot"></span>ONBOARDING // 新服务器与隧道一键部署</div>
        <h2>正在加载新服务器 / 隧道一键部署向导…</h2>
        <p>正在读取当前节点的 cpolar、Cloudflare Tunnel、Tailscale 状态和最近部署记录（通常不到 1 秒）。</p>
      </section>
      <div class="loading"><span class="spinner"></span>正在加载一键部署向导…</div>
    </div>`;
    const fleetPromise = (X.state && X.state.fleet && Array.isArray(X.state.fleet.nodes)) ? Promise.resolve(null) : api('/fleet').catch(() => null);
    const [d, fleetRaw, pkgRaw] = await Promise.all([api('/onboard'), fleetPromise, api('/pkgdeploy').catch(() => null)]);
    if (fleetRaw && fleetRaw.ok) X.state.fleet = fleetRaw;
    let pkgOv = (pkgRaw && pkgRaw.ok) ? pkgRaw : { deployments: [] };
    const nodes = ((X.state && X.state.fleet) || {}).nodes || [];
    const curId = (X.state && X.state.nodeId && X.state.nodeId !== 'all') ? X.state.nodeId : 'local';
    const host = d.host || {};
    const tools = d.tools || {};
    const cp = tools.cpolar || {};
    const cf = tools.cloudflared || {};
    const ts = tools.tailscale || {};
    let savedDomainApp = '';
    try { savedDomainApp = sessionStorage.getItem('xy_domain_target_app') || ''; sessionStorage.removeItem('xy_domain_target_app'); } catch (_) {}
    const focusDomain = !!(savedDomainApp && (pkgOv.deployments || []).some(a => a.id === savedDomainApp));

    function cpolarCard() {
      const active = !!(cp.service && cp.service.active);
      const st = !cp.installed ? ['未安装', false] : (active && !cp.authError ? ['在线', true] : (cp.authError ? ['认证失败', false, true] : ['已安装 · 未运行', false, true]));
      const tunnels = (cp.tunnels || []).map(t => `<span class="tag">${esc(t.name)} · ${esc(t.proto || 'http')} ${esc(t.addr || '')}${t.hostname ? ' → https://' + esc(t.hostname) : ''}</span>`).join('');
      const pub = cp.publicUrlForPanel ? `<div class="ob-pub">${ic('globe')}<a class="link" href="${esc(cp.publicUrlForPanel)}" target="_blank" rel="noopener">${esc(cp.publicUrlForPanel)}</a></div>` : '';
      return `<section class="card ob-tool" data-tool="cpolar">
        <div class="card-h"><h2>${ic('satellite')}cpolar 隧道</h2>${stPill(st[1], st[0], st[2])}</div>
        <div class="ob-tool-meta">
          <span>服务：<b>${esc(active ? '运行中' : ((cp.service && cp.service.state) || '未运行'))}</b></span>
          <span>程序：<b>${cp.installed ? esc(cp.binPath || '已安装') : '未检测到'}</b></span>
          <span>Token：<b>${cp.hasToken ? esc(cp.tokenMasked || '已配置') : '未配置'}</b></span>
        </div>
        ${pub}
        ${tunnels ? `<div class="ob-tags">${tunnels}</div>` : ''}
        ${cp.authError ? `<div class="note warn">${ic('alert')}<div>cpolar 日志提示 <b>authtoken 认证失败</b>：请重新复制最新 authtoken 填入下方并部署。</div></div>` : ''}
        <div class="ob-teach">
          <b>${ic('info')}部署前提示（照着做即可）</b>
          <ol>
            <li>打开 <a class="link" href="https://dashboard.cpolar.com/auth" target="_blank" rel="noopener">cpolar 后台 → 验证 → 复制 authtoken ↗</a>；没有账号先注册并登录。</li>
            <li>如果当前节点已检测到 cpolar 和 token，可留空直接点「一键部署」，它会自动启用并重启服务。</li>
            <li>没装 cpolar 也没关系：点一键部署会自动运行 cpolar 官方安装脚本（需要服务器能上外网，约 20–60 秒）。</li>
            <li>成功后页面会显示隧道地址；失败会逐步列出报错（例如认证失败、端口未映射），并按提示修正即可。</li>
          </ol>
        </div>
        <div class="field"><label>cpolar authtoken（已有可留空，重新填写会覆盖并重连）</label>
          <input class="input mono" id="ob-cpolar-token" type="password" placeholder="粘贴 cpolar 后台的 authtoken" autocomplete="new-password"></div>
        <button type="button" class="btn btn-primary ob-deploy-btn" data-deploy="cpolar">${ic('play')}一键部署 cpolar</button>
      </section>`;
    }

    function cloudflaredCard() {
      const st = !cf.installed ? ['未安装', false] : (cf.active ? ['运行中', true] : ['已安装 · 未运行', false, true]);
      const units = (cf.units || []).filter(u => u.installed).map(u => `<span class="tag ${u.active ? 'tag-ok' : ''}">${esc(u.unit)} · ${esc(u.state || '')}</span>`).join('');
      const pub = cf.quickUrl ? `<div class="ob-pub">${ic('globe')}<a class="link" href="${esc(cf.quickUrl)}" target="_blank" rel="noopener">${esc(cf.quickUrl)}（临时地址）</a></div>` : ((cf.configHosts || []).length ? `<div class="ob-pub">${ic('globe')}<a class="link" href="https://${esc(cf.configHosts[0])}" target="_blank" rel="noopener">https://${esc(cf.configHosts[0])}</a></div>` : '');
      return `<section class="card ob-tool" data-tool="cloudflared">
        <div class="card-h"><h2>${ic('globe')}Cloudflare Tunnel</h2>${stPill(st[1], st[0], st[2])}</div>
        <div class="ob-tool-meta">
          <span>程序：<b>${cf.installed ? esc(cf.binPath || 'cloudflared') + (cf.version ? ' · ' + esc(cf.version) : '') : '未检测到'}</b></span>
          <span>服务：<b>${cf.active ? esc(cf.activeUnit || '运行中') : '未运行'}</b></span>
          <span>Token：<b>${(cf.service && cf.service.tokenConfigured) ? '已写入服务' : (cf.hasConfig ? '有配置文件' : '未配置')}</b></span>
        </div>
        ${pub}
        ${units ? `<div class="ob-tags">${units}</div>` : ''}
        <div class="ob-teach">
          <b>${ic('info')}部署前提示（两选一）</b>
          <ol>
            <li><b>正式隧道（推荐，需自己的域名）：</b>打开 <a class="link" href="https://one.dash.cloudflare.com/" target="_blank" rel="noopener">Cloudflare Zero Trust ↗</a> → Networks → Tunnels → Create a tunnel → 选 Cloudflared → 起名保存。</li>
            <li>在安装页复制 <b>Tunnel token</b>（eyJ 开头的一整串，不要带 --token 和引号）；在隧道里添加 Public Hostname，Service 填 <code>http://127.0.0.1:${esc(String(host.panelPort || 8787))}</code>。</li>
            <li>把 token 粘贴到下方输入框 → 点「一键部署 Cloudflare Tunnel」；没装 cloudflared 会自动从官方源下载或 apt 安装。</li>
            <li><b>没有域名：</b>勾选下方「临时试用隧道（trycloudflare）」，一键生成 https://xxx.trycloudflare.com 临时地址；注意重启后地址会变化，不建议长期用。</li>
          </ol>
        </div>
        <div class="field"><label>Cloudflare Tunnel Token（正式隧道必填；勾选临时隧道时不需要）</label>
          <input class="input mono" id="ob-cf-token" type="password" placeholder="粘贴 eyJ... 开头的 Tunnel Token" autocomplete="new-password"></div>
        <label class="ob-check"><input type="checkbox" id="ob-cf-quick"> 没有域名，使用临时试用隧道（trycloudflare，重启后地址变化）</label>
        <button type="button" class="btn btn-primary ob-deploy-btn" data-deploy="cloudflared">${ic('play')}一键部署 Cloudflare Tunnel</button>
      </section>`;
    }

    function tailscaleCard() {
      const running = !!ts.running;
      const st = running ? ['已连接', true] : (ts.installed ? ['已安装 · 等待登录', false, true] : ['未安装', false]);
      return `<section class="card ob-tool" data-tool="tailscale">
        <div class="card-h"><h2>${ic('orbit')}Tailscale 私有星链</h2>${stPill(st[1], st[0], st[2])}</div>
        <div class="ob-tool-meta">
          <span>版本：<b>${ts.installed ? esc(ts.version || '已安装') : '未检测到'}</b></span>
          <span>状态：<b>${esc(ts.state || '未探测')}</b></span>
          <span>100.x：<b>${esc((ts.ips || []).join(', ') || '—')}</b></span>
        </div>
        <div class="ob-teach">
          <b>${ic('info')}部署前提示</b>
          <ol>
            <li>Tailscale 不需要 token、不需要域名：一键部署会自动安装（如未安装），并执行 tailscale up 发起登录。</li>
            <li>如果服务器还没登录过，结果里会给出一个 <code>https://login.tailscale.com/...</code> 授权链接；用浏览器打开并登录你的 Tailscale 账号。</li>
            <li>登录成功后，这台服务器会获得 100.x 地址，在外面用这个地址就能访问星港中枢。</li>
          </ol>
        </div>
        <button type="button" class="btn btn-primary ob-deploy-btn" data-deploy="tailscale">${ic('play')}一键安装 / 连接 Tailscale</button>
      </section>`;
    }

    function domainCard() {
      const ds = d.domains || [];
      const apps = ((pkgOv && pkgOv.deployments) || []);
      const selectedApp = (savedDomainApp && apps.some(a => a.id === savedDomainApp)) ? savedDomainApp : '';
      const targetIsPanel = !selectedApp;
      const curPanelPort = esc(String(host.panelPort || 8787));
      const appOptions = apps.map(a => `<option value="${esc(a.id)}" ${a.id === selectedApp ? 'selected' : ''}>ZIP 应用：${esc(a.name)}（端口 ${esc(String(a.port || ''))}${a.active ? ' · 运行中' : ' · 未运行'}）</option>`).join('');
      const httpsCount = ds.filter(x => x.https).length;
      const st = !ds.length ? ['未配置', false] : (httpsCount ? ['HTTPS 已启用', true] : ['HTTP 已启用', true, true]);
      const list = ds.length ? `<div class="ob-domain-list">${ds.map(x => {
        const recPort = x.target === 'panel' ? (Number(x.port) || Number(x.panelPort) || Number(host.panelPort) || 8787) : (Number(x.port) || 0);
        const pTxt = x.target === 'panel'
          ? ` · 本机端口 ${recPort}${Number(x.panelPort) && recPort !== Number(x.panelPort) ? ' → 面板 ' + x.panelPort : ''}`
          : (recPort ? ` · 端口 ${recPort}` : '');
        return `<div class="ob-domain-row">
        <span class="tag ${x.enabledOk ? 'tag-ok' : 'tag-bad'}">${x.enabledOk ? (x.https ? 'HTTPS' : 'HTTP') : '配置丢失'}</span>
        <div class="ob-domain-main"><b>${esc(x.domain)}</b><span class="small muted">${x.target === 'app' ? 'ZIP 应用「' + esc(x.appName || x.appId || '') + '」' : '星港中枢面板'}${pTxt} · ${esc(x.server === 'apache' ? 'Apache' : 'Nginx')} 反向代理${x.sslWarning ? ' · 自动 HTTPS 未签发（可重新部署重试）' : ''}</span></div>
        <div class="ob-domain-acts"><a class="btn btn-sm" href="${esc(x.url || ('http://' + x.domain))}" target="_blank" rel="noopener">${ic('globe')}打开</a><button type="button" class="btn btn-sm btn-ghost" data-domain-remove="${esc(x.domain)}">移除</button></div>
      </div>`; }).join('')}</div>` : '';
      return `<section class="card ob-tool ob-domain" data-tool="domain">
        <div class="card-h"><h2>${ic('globe')}已有个人域名</h2>${stPill(st[1], st[0], st[2])}</div>
        <div class="ob-tool-meta">
          <span>用途：<b>把面板或 ZIP 网站直接发布到你的域名</b></span>
          <span>已部署域名：<b>${ds.length} 个</b></span>
          <span>HTTPS：<b>${httpsCount ? httpsCount + ' 个已启用' : '未启用'}</b></span>
        </div>
        ${list}
        <div class="ob-teach">
          <b>${ic('info')}部署前提示（照着做即可）</b>
          <ol>
            <li>先到域名服务商把域名解析到这台服务器：加一条 <b>A 记录</b>指向服务器公网 IPv4，或 <b>AAAA 记录</b>指向公网 IPv6；用 Cloudflare 的请先关闭小黄云（改成灰云 / 仅 DNS）。</li>
            <li>在下面填完整域名（例如 panel.example.com），选择要发布的内容：默认是「星港中枢面板」，也可以选已经通过「ZIP 包 · 一键部署」部署好的网站。</li>
            <li>发布「星港中枢面板」时可以选端口：<b>留空</b>会自动找一个没被占用的空闲端口并转发到当前面板；<b>填端口</b>就按你填的用（例如 ${esc(String(host.panelPort || 8787))}）。填写的端口被占用会直接提示，不会影响已有站点。</li>
            <li>点「一键部署到我的域名」：自动检查解析 → 识别 Apache / Nginx → 写独立反向代理站点并重载 → 尝试申请 Let's Encrypt 免费 HTTPS。证书失败会保留 HTTP 并说明原因，不影响域名先能用。</li>
            <li>要发布 ZIP 网站：先到「ZIP 包 · 一键部署」部署，成功后点「绑定到我的域名」，再回这里选它即可。</li>
          </ol>
        </div>
        <div class="field"><label>你的个人域名 *</label><input class="input mono" id="ob-domain-name" maxlength="253" placeholder="panel.example.com" autocomplete="off"></div>
        <div class="grid g2">
          <div class="field"><label>把哪个内容发布到这个域名？</label><select class="input" id="ob-domain-target"><option value="panel">星港中枢面板（${curPanelPort} 端口，可改）</option>${appOptions}</select></div>
          <div class="field"><label>证书邮箱（选填，Let's Encrypt 到期提醒）</label><input class="input mono" id="ob-domain-email" type="email" maxlength="160" placeholder="name@example.com" autocomplete="off"></div>
        </div>
        <div class="field" id="ob-domain-port-row"${targetIsPanel ? '' : ' style="display:none"'}>
          <label>面板本机端口（选填，只发布「星港中枢面板」时生效）</label>
          <div class="copy-row">
            <input class="input mono" id="ob-domain-port" type="number" min="1024" max="65535" inputmode="numeric" placeholder="留空：自动选空闲端口（当前面板 ${curPanelPort} 端口）"${targetIsPanel ? '' : ' disabled'}>
            <button type="button" class="btn btn-sm" id="ob-domain-auto-port" data-ob-auto-port${targetIsPanel ? '' : ' disabled'}>${ic('refresh')}自动选空闲端口</button>
          </div>
          <div class="field-hint" id="ob-domain-port-hint">留空＝自动挑一个没被其他程序占用的空闲端口，并转发到当前星港中枢面板（${curPanelPort} 端口）；想固定就填 1024–65535，例如 ${curPanelPort}。填的端口被占用会提示你换一个，不会改坏已有网站。</div>
        </div>
        <label class="ob-check"><input type="checkbox" id="ob-domain-ssl" checked> 自动申请 Let's Encrypt 免费 HTTPS 证书（需要域名已解析到公网且 80 端口可从公网访问）</label>
        <button type="button" class="btn btn-primary ob-deploy-btn" data-deploy="domain">${ic('play')}一键部署到我的域名</button>
      </section>`;
    }

    function toolsHtml() {
      return `<div class="card-h"><h2>${ic('layers')}在「${esc(nodeName(curId))}」上一键部署隧道 / 个人域名</h2><span class="more">先看提示 → 填参数 → 一键部署 → 看结果</span></div>
        <div class="ob-tools-grid">${cpolarCard()}${cloudflaredCard()}${tailscaleCard()}${domainCard()}</div>`;
    }

    function historyHtml() {
      const h = d.history || [];
      if (!h.length) return '<div class="small muted">这台服务器还没有一键部署记录；部署一次后会在这里留下结果摘要。</div>';
      return `<div class="ob-history">${h.map(x => `<div class="ob-h-row"><span class="tag ${x.ok ? 'tag-ok' : 'tag-bad'}">${x.ok ? '成功' : '失败'}</span><b>${esc(x.kind)}</b><span>${esc(x.message || '')}</span><small class="muted">${esc(fmtTime(x.at))}${x.user ? ' · ' + esc(x.user) : ''}</small></div>`).join('')}</div>`;
    }

    el.innerHTML = `<div class="stack onboard-page v45-page">
      <section class="onboard-hero">
        <div class="hero-eyebrow"><span class="live-dot"></span>ONBOARDING // 新服务器与隧道一键部署</div>
        <h2>服务器还没部署？先看提示，再一次点击完成安装与接入</h2>
        <p>左边是已经在线的主机和虚拟机，直接进星港矩阵总控；右边这些是「还没有星港中枢 / 还没配置隧道」的新机器。支持 cpolar / Cloudflare Tunnel / Tailscale，也可以用「已有个人域名」把星港中枢面板或 ZIP 网站一键发布到自己的域名并尝试自动 HTTPS。下面所有操作只会在当前选中的节点上执行，结果里的每一步都会告诉你成功还是失败，失败会把日志和修正方法列出来。</p>
        <div class="onboard-hero-actions">
          <a class="btn btn-primary" href="#/matrix">${ic('orbit')}已有服务器 · 进入星港矩阵总控</a>
          <a class="btn btn-primary" href="#/pkgdeploy">${ic('box')}上传 ZIP 包 · 识别并一键部署</a>
          <button type="button" class="btn" id="ob-refresh">${ic('refresh')}刷新全部状态</button>
        </div>
      </section>

      <div class="grid g2 onboard-top">
        <section class="card od-card od-card-deployed">
          <div class="card-h"><h2>${ic('orbit')}已有服务器 · 已部署完成</h2><span class="more">总控</span></div>
          <p class="small muted">这些机器已经装好星港中枢，点开星港矩阵就能看节点卡片、切换主机/虚拟机、管理应用与网站。</p>
          <div class="od-nodes">${nodes.length ? nodes.map(n => `<span class="tag">${esc(n.name)}${n.id === 'local' ? ' · 主控' : ''} · ${n.online ? '在线' : '离线'}</span>`).join('') : '<span class="muted small">还没有节点</span>'}</div>
          <div class="od-card-actions"><a class="btn btn-primary btn-sm" href="#/matrix">${ic('orbit')}打开星港矩阵总控</a><a class="btn btn-sm" href="#/access">${ic('globe')}访问与部署</a><a class="btn btn-sm" href="#/ubuntu">${ic('cpu')}Ubuntu 管家</a></div>
        </section>

        <section class="card od-card od-card-new">
          <div class="card-h"><h2>${ic('plus')}未有服务器 / 未部署服务器 · 新机器接入</h2><span class="more">一键命令</span></div>
          <p class="small muted">目标 Ubuntu 新机器不用提前装任何东西：填个名字生成一次性命令，登录新机器终端整段粘贴执行，装好后面板会自动识别主机名和 IP 并上线。</p>
          <div class="ob-new-form">
            <div class="field"><label>新节点名称（自己起，方便在矩阵里认）</label><input class="input" id="ob-new-name" placeholder="例如：实验室服务器 / 阿里云节点"></div>
            <div class="field"><label>主面板地址（新机器需要能访问到，留空自动用当前面板地址）</label><input class="input mono" id="ob-new-base" value="" placeholder="留空自动使用当前面板地址"></div>
            <button type="button" class="btn btn-primary" id="ob-new-gen">${ic('terminal')}生成一次性安装命令</button>
          </div>
          <div id="ob-new-out" class="mt12"></div>
        </section>
      </div>

      <section class="card ob-target">
        <div class="card-h"><h2>${ic('box')}下载了 ZIP 包但不会部署？</h2><span class="more">公测版 1.2.2</span></div>
        <p class="small muted">把 GitHub 等渠道下载的 ZIP 包丢进「ZIP 包 · 一键部署」：系统会先解压、识别项目类型（静态网页 / Vite·React·Vue / Node / Flask·FastAPI / PHP），给出识别报告和部署步骤，再一键部署到当前选中的主机或虚拟机并生成可访问网址；删除部署必须输入「删除」两字。</p>
        <div class="od-card-actions"><a class="btn btn-primary btn-sm" href="#/pkgdeploy">${ic('box')}打开 ZIP 包 · 一键部署</a></div>
      </section>

      <section class="card ob-target">
        <div class="card-h"><h2>${ic('server')}当前要部署到哪台机器？</h2><span class="more">选哪台就在哪台上执行</span></div>
        <div class="ob-target-row">
          <select class="input" id="ob-node" aria-label="选择目标节点">${nodeOptionsHtml(curId)}</select>
          <div class="ob-target-meta small">本页读取到的目标机：<b>${esc(host.hostname || '—')}</b>${host.os ? ' · ' + esc(host.os) : ''}${host.ip ? ' · IP ' + esc(host.ip) : ''}${host.arch ? ' · ' + esc(host.arch) : ''}</div>
        </div>
        <div class="small muted">切换后会记住到全局「当前节点」，矩阵、Ubuntu 管家、网站、文件、终端也会一起切过去。</div>
      </section>

      <section class="card ob-tools" id="ob-tools">${toolsHtml()}</section>

      <section class="card ob-history-card">
        <div class="card-h"><h2>${ic('clock')}最近一键部署记录</h2><span class="more">最多保留最近 30 条，这里显示最新 6 条</span></div>
        <div id="ob-history">${historyHtml()}</div>
      </section>
    </div>`;

    const toolsWrap = $('#ob-tools', el);
    bindNodeSelect($('#ob-node', el));
    $('#ob-refresh', el).addEventListener('click', () => refreshPage());
    if (focusDomain) setTimeout(() => { try { const dEl = $('[data-tool="domain"]', el); if (dEl) dEl.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (_) {} }, 180);

    async function reloadStatusOnly() {
      try {
        const n = await api('/onboard');
        d.tools = n.tools || d.tools; d.history = n.history || []; d.domains = n.domains || d.domains || [];
        try { const p = await api('/pkgdeploy'); if (p && p.ok) pkgOv = p; } catch (_) {}
        const cur = (d.tools || {});
        // 更新闭包里的状态引用
        cp.installed = cur.cpolar.installed; cp.service = cur.cpolar.service; cp.authError = cur.cpolar.authError;
        cp.tunnels = cur.cpolar.tunnels; cp.tokenMasked = cur.cpolar.tokenMasked; cp.hasToken = cur.cpolar.hasToken; cp.publicUrlForPanel = cur.cpolar.publicUrlForPanel; cp.binPath = cur.cpolar.binPath;
        cf.installed = cur.cloudflared.installed; cf.active = cur.cloudflared.active; cf.activeUnit = cur.cloudflared.activeUnit;
        cf.units = cur.cloudflared.units; cf.version = cur.cloudflared.version; cf.binPath = cur.cloudflared.binPath;
        cf.quickUrl = cur.cloudflared.quickUrl; cf.configHosts = cur.cloudflared.configHosts; cf.service = cur.cloudflared.service; cf.hasConfig = cur.cloudflared.hasConfig;
        ts.installed = cur.tailscale.installed; ts.running = cur.tailscale.running; ts.state = cur.tailscale.state; ts.ips = cur.tailscale.ips; ts.version = cur.tailscale.version;
        if (toolsWrap) toolsWrap.innerHTML = toolsHtml();
        const hEl = $('#ob-history', el); if (hEl) hEl.innerHTML = historyHtml();
      } catch (_) {}
    }

    function showDeployResult(r) {
      const steps = r.steps || [];
      const errors = r.errors || [];
      const guide = (steps.find(s => s.guide && s.guide.length) || {}).guide || [];
      const good = !!r.ok;
      const kindName = { cpolar: 'cpolar 隧道', cloudflared: 'Cloudflare Tunnel', tailscale: 'Tailscale', domain: '个人域名' }[r.kind] || r.kind || '一键部署';
      const warns = Array.isArray(r.warnings) ? r.warnings : [];
      const html = `<div class="note ${good ? '' : 'warn'}">${ic(good ? 'check' : 'alert')}<div><b>${good ? '部署成功' : (r.needToken ? '还差一步：需要填写 / 获取 Token' : '部署未完全成功')}</b>：${esc(r.message || '')}${r.needToken ? '（按下面的教学步骤拿到 Token，填好后回来再点一次一键部署）' : ''}</div></div>
        ${r.publicUrl ? `<div class="copy-row mt12"><code class="code">${esc(r.publicUrl)}</code><button type="button" class="btn btn-sm" data-ob-copy="${esc(r.publicUrl)}">${ic('copy')}复制访问地址</button></div>` : ''}
        <div class="ob-result-steps mt12">${steps.map(s => `<div class="ob-step ${s.ok ? 'ok' : 'bad'}"><span class="ic">${svg(s.ok ? 'check' : 'x')}</span><div><b>${esc(s.label)}</b><span>${esc(s.detail || '')}</span></div></div>`).join('')}</div>
        ${warns.length ? `<div class="ob-warn-box mt12"><b>${ic('info')}提醒（不影响已成功部分）</b><ul>${warns.map(w => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
        ${guide.length ? `<div class="note info-note mt12">${ic('info')}<div><b>接下来怎么做：</b><ol class="ob-guide-list">${guide.map(g => `<li>${esc(g)}</li>`).join('')}</ol></div></div>` : ''}
        ${errors.length ? `<div class="ob-errors mt12"><b>${ic('alert')}报错与修正提示</b><ul>${errors.map(e => `<li>${esc(e)}</li>`).join('')}</ul></div>` : ''}`;
      openModal({
        title: `${good ? '✓' : '!'} ${kindName} · ${good ? '部署结果' : (r.needToken ? '部署前必读（还缺 Token）' : '部署失败提示')}`,
        wide: true, html,
        footer: [{ label: '知道了', cls: 'btn-primary' }],
        onMount: (body) => body.addEventListener('click', async (e) => {
          const b = e.target.closest('[data-ob-copy]'); if (b) copyText(b.dataset.obCopy);
        }),
      });
    }

    // 新服务器：生成一次性安装命令 + 自动轮询上线
    let pollTimer = null;
    $('#ob-new-gen', el).addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      const name = ($('#ob-new-name', el).value || '').trim();
      const base = ($('#ob-new-base', el).value || '').trim() || location.origin;
      if (!/^https?:\/\//i.test(base)) { toast('主面板地址需要以 http:// 或 https:// 开头', 'err'); return; }
      const before = new Set(nodes.map(n => n.id));
      btn.setAttribute('aria-busy', '1'); btn.disabled = true;
      try {
        const r = await api('/fleet/join/create', { method: 'POST', body: { panelBase: base, name: name || '', host: '', port: 8787, kind: 'lan' } });
        const out = $('#ob-new-out', el);
        out.innerHTML = `<div class="ob-cmd-box">
          <div class="small muted">把下面这一整条命令，复制到新 Ubuntu 机器的终端里执行（需要 sudo 权限；装完会自动回到星港矩阵）：</div>
          <div class="copy-row"><code class="code ob-cmd">${esc(r.command)}</code><button type="button" class="btn btn-sm btn-primary" id="ob-new-copy">${ic('copy')}复制命令</button></div>
          <div class="ob-poll small" id="ob-poll-state"><span class="spinner"></span> 正在等待新节点上线（节点名：${esc(r.name || name || '新节点')}，有效期 2 小时）…</div>
          <div class="small muted">新机器装好后会自动出现在星港矩阵；如果没安装成功，请把终端报错复制出来排查，确认新机器能访问 ${esc(base)}。</div>
        </div>`;
        $('#ob-new-copy', el).addEventListener('click', () => copyText(r.command));
        if (pollTimer) clearInterval(pollTimer);
        let tries = 0;
        const check = async () => {
          tries++;
          if (!el.isConnected) { clearInterval(pollTimer); return; }
          try {
            const f = await api('/fleet');
            const added = (f.nodes || []).find(n => !before.has(n.id));
            if (added) {
              clearInterval(pollTimer);
              X.state.fleet = f;
              const ps = $('#ob-poll-state', el);
              // v4.7.1：新服务器接入成功（自动连接 Ubuntu 完成）后，自动进入主机主控界面「星港矩阵」
              if (ps) ps.innerHTML = `${ic('check')} <b>新节点已上线：${esc(added.name || '新节点')}</b> · 正在自动进入星港矩阵主控界面…`;
              toast('新节点已上线：' + (added.name || '新节点') + '，正在进入主控', 'ok', 3200);
              const sel = $('#ob-node', el);
              if (sel) sel.innerHTML = nodeOptionsHtml(curId);
              setTimeout(() => {
                if ((location.hash || '#/matrix') === '#/matrix') location.reload();
                else location.hash = '#/matrix';
              }, 1200);
            } else if (tries >= 75) {
              clearInterval(pollTimer);
              const ps = $('#ob-poll-state', el);
              if (ps) ps.innerHTML = `${ic('info')} 5 分钟内没有检测到新节点上线：请确认命令已在新机器上执行完毕，并且新机器能访问主面板地址；可点顶部刷新后到星港矩阵查看。`;
            }
          } catch (_) {}
        };
        pollTimer = setInterval(check, 4000);
        // 页面切换时停止轮询
        const stopOnLeave = () => { if (!el.isConnected && pollTimer) { clearInterval(pollTimer); pollTimer = null; } };
        window.addEventListener('hashchange', stopOnLeave, { once: true });
      } catch (e) {
        toast(e.message || '生成安装命令失败', 'err', 5000);
      } finally { btn.removeAttribute('aria-busy'); btn.disabled = false; }
    });

    // 切换发布目标时显示/隐藏面板端口输入
    el.addEventListener('change', (e) => {
      if (!e.target || e.target.id !== 'ob-domain-target') return;
      const isPanel = e.target.value === 'panel';
      const row = $('#ob-domain-port-row', el), inp = $('#ob-domain-port', el), ab = $('#ob-domain-auto-port', el);
      if (row) row.style.display = isPanel ? '' : 'none';
      if (inp) { inp.disabled = !isPanel; if (!isPanel) inp.value = ''; }
      if (ab) ab.disabled = !isPanel;
    });

    // 一键部署（事件委托，刷新卡片后依然有效）
    el.addEventListener('click', async (e) => {
      const rmBtn = e.target.closest('[data-domain-remove]');
      if (rmBtn) {
        const domain = rmBtn.dataset.domainRemove || '';
        const ok = await confirmBox('移除域名站点', `将从本机 Web 服务器删除 <b>${esc(domain)}</b> 的反向代理站点并取消启用，访问该域名会失效（Let's Encrypt 证书文件保留）。<br><br>确定要移除吗？`, { okText: '移除域名站点' });
        if (!ok) return;
        rmBtn.disabled = true;
        try {
          const r = await api('/onboard/domain/remove', { method: 'POST', body: { domain } });
          toast(r.message || ('已移除 ' + domain), 'ok', 3600);
          await reloadStatusOnly();
        } catch (err) {
          toast(err.message || '移除域名站点失败', 'err', 5000);
          rmBtn.disabled = false;
        }
        return;
      }
      const autoPortBtn = e.target.closest('[data-ob-auto-port]');
      if (autoPortBtn) {
        autoPortBtn.disabled = true;
        try {
          const r = await api('/onboard/panel-port', { method: 'POST', body: { mode: 'auto' } });
          const inp = $('#ob-domain-port', el);
          if (inp) inp.value = String(r.port || '');
          toast(r.message || ('已选择空闲端口 ' + (r.port || '')), 'ok', 3600);
        } catch (err) {
          toast(err.message || '自动选择空闲端口失败', 'err', 4200);
        } finally { if (autoPortBtn.isConnected) autoPortBtn.disabled = false; }
        return;
      }
      const btn = e.target.closest('[data-deploy]');
      if (!btn) return;
      const kind = btn.dataset.deploy;
      const token = kind === 'cpolar' ? (($('#ob-cpolar-token', el) || {}).value || '').trim()
        : (kind === 'cloudflared' ? (($('#ob-cf-token', el) || {}).value || '').trim() : '');
      const quick = kind === 'cloudflared' && !!($('#ob-cf-quick', el) || {}).checked;
      const domain = kind === 'domain' ? (($('#ob-domain-name', el) || {}).value || '').trim() : '';
      const email = kind === 'domain' ? (($('#ob-domain-email', el) || {}).value || '').trim() : '';
      const appId = kind === 'domain' ? (($('#ob-domain-target', el) || {}).value || 'panel') : '';
      const port = kind === 'domain' ? (($('#ob-domain-port', el) || {}).value || '').trim() : '';
      const ssl = kind === 'domain' ? !!($('#ob-domain-ssl', el) || {}).checked : true;
      if (kind === 'domain' && !domain) { toast('请先填写你的个人域名，例如 panel.example.com', 'err', 3200); return; }
      if (kind === 'domain' && appId === 'panel' && port) {
        if (!/^\d+$/.test(port) || Number(port) < 1024 || Number(port) > 65535) {
          toast('端口范围是 1024–65535；留空会自动选一个空闲端口', 'err', 4200);
          return;
        }
        try {
          const pr = await api('/onboard/panel-port', { method: 'POST', body: { port: Number(port) } });
          if (!pr.usable) {
            const sug = pr.suggestedPort ? String(pr.suggestedPort) : '';
            toast((pr.message || ('端口 ' + port + ' 已被占用')) + (sug ? '，已帮你填好空闲端口 ' + sug : ''), 'err', 5600);
            if (sug) { const inp = $('#ob-domain-port', el); if (inp) inp.value = sug; }
            return;
          }
        } catch (err) {
          toast((err && err.message) || '端口不可用，请换一个', 'err', 4600);
          return;
        }
      }
      const nodeLabel = nodeName(curId);
      if (kind === 'cloudflared' && quick && !token) {
        const ok = await confirmBox('临时公网隧道提醒', `将在 <b>${esc(nodeLabel)}</b> 上创建一个临时的 trycloudflare 公网地址，任何拿到地址的人都能打开星港中枢登录页。<br><br>请确认面板密码足够安全；临时地址重启后会变化，不建议长期使用。`, { okText: '继续部署临时隧道' });
        if (!ok) return;
      }
      btn.setAttribute('aria-busy', '1'); btn.disabled = true;
      const old = btn.innerHTML;
      btn.innerHTML = `<span class="spinner"></span>${kind === 'domain' ? '正在检查域名解析并配置反向代理 / HTTPS，最多需要 1–3 分钟…' : '正在部署，最多需要 2–3 分钟，请不要关闭页面…'}`;
      try {
        const r = await api('/onboard/deploy', { method: 'POST', headers: { 'X-XY-Timeout': '295000' }, body: { kind, token, quick, domain, email, appId, port, ssl } });
        showDeployResult(r);
        await reloadStatusOnly();
      } catch (err) {
        // 后端返回 ok:false（例如缺 Token、某一步失败）时 err.data 里带着完整 steps / guide / errors，直接展示详细提示
        const data = err && err.data;
        if (data && (Array.isArray(data.steps) || data.needToken || Array.isArray(data.errors))) {
          showDeployResult(Object.assign({ ok: false, kind }, data));
          await reloadStatusOnly();
          return;
        }
        openModal({
          title: '部署请求没有完成', wide: true,
          html: `<div class="note warn">${ic('alert')}<div><b>${esc(err.message || '请求失败')}</b><br>可能原因：目标节点离线、网络超时（部署安装耗时较长）、或服务器下载安装包失败。<br><br>修正建议：先确认目标节点在线且能访问外网；到「终端」页切到该节点查看相关服务日志（例如 <code>journalctl -u nginx -n 50</code> / <code>journalctl -u apache2 -n 50</code> / <code>journalctl -u cpolar -n 50</code> / <code>journalctl -u cloudflared -n 50</code>），然后再重试。</div></div>`,
          footer: [{ label: '知道了', cls: 'btn-primary' }],
        });
      } finally {
        if (btn.isConnected) { btn.removeAttribute('aria-busy'); btn.disabled = false; btn.innerHTML = old; }
      }
    });
  };

  // =====================================================================
  // 2) 全盘文件管理（#/files）— 全盘 / 编辑 / 重命名 / 移动 / 复制 / 上传 / 强删除
  // =====================================================================
  PAGES.files = async function (el) {
    let roots = [];
    try { const r = await api('/files/roots'); roots = r.roots || []; } catch (e) { roots = []; }
    if (!roots.length) { el.innerHTML = `<div class="note warn">${ic('alert')}<div>读取目录根失败：${esc((e && e.message) || '未知错误')}</div></div>`; return; }
    const S = { root: roots[0].key, path: '' };
    try {
      const j = JSON.parse(sessionStorage.getItem('xy_files_jump') || 'null');
      if (j && j.root && roots.some(r => r.key === j.root)) { S.root = j.root; S.path = j.path || ''; }
      sessionStorage.removeItem('xy_files_jump');
    } catch (_) {}

    const rootOf = (k) => roots.find(r => r.key === k) || roots[0];
    const joinRel = (p, n) => { p = String(p || '').replace(/^\/+|\/+$/g, ''); n = String(n || '').replace(/^\/+/g, ''); return p ? p + '/' + n : n; };
    const relFromAbs = (rootPath, abs) => {
      const rp = rootPath === '/' ? '/' : String(rootPath).replace(/\/+$/, '');
      if (rp === '/') return String(abs).replace(/^\/+/, '');
      if (abs === rp) return '';
      return String(abs).startsWith(rp + '/') ? String(abs).slice(rp.length + 1) : '';
    };
    function toRootRel(input, curRel) {
      let s = String(input || '').trim();
      if (!s) throw new Error('请输入目标位置');
      if (s.startsWith('/')) {
        const rootPath = rootOf(S.root).path;
        const rel = relFromAbs(rootPath, s);
        if (!rel && s !== rootPath && s !== rootPath + '/') throw new Error(`目标必须位于当前根目录 ${rootPath} 之内（换个根请切换顶部目录根）`);
        return rel;
      }
      return joinRel(curRel, s);
    }
    function baseName(p) { return String(p).replace(/\/+$/, '').split('/').pop(); }
    function parentRel(p) { const s = String(p || '').replace(/\/+$/, ''); const i = s.lastIndexOf('/'); return i <= 0 ? '' : s.slice(0, i); }

    el.innerHTML = `<div class="stack files-page v45-page">
      <section class="files-head card">
        <div class="files-head-top">
          <div><div class="hero-eyebrow"><span class="live-dot"></span>FILES // 全盘文件管理 · 当前节点：${esc(nodeName(X.state.nodeId || 'local'))}</div>
            <h2>Ubuntu 全盘文件</h2>
            <p class="small muted">浏览 / 修改 / 重命名 / 移动 / 复制 / 上传 / 下载；删除必须手动输入「删除」两字。<b class="danger-ink">一旦删除无法恢复。</b></p></div>
          <div class="files-head-acts">
            <button type="button" class="btn btn-sm" id="fm-refresh">${ic('refresh')}刷新</button>
            <button type="button" class="btn btn-sm" id="fm-newdir">${ic('plus')}新建文件夹</button>
            <button type="button" class="btn btn-sm btn-primary" id="fm-upload-btn">${ic('upload')}上传文件</button>
            <input type="file" id="fm-file" hidden>
          </div>
        </div>
        <div class="files-roots" id="fm-roots">${roots.map(r => `<button type="button" class="chip ${r.key === S.root ? 'active' : ''}" data-root="${esc(r.key)}">${ic(r.key === 'system' ? 'disk' : 'folder')}${esc(r.label)}</button>`).join('')}</div>
        <div class="files-shortcuts" id="fm-shortcuts"></div>
        <div class="files-crumb-row"><div class="breadcrumb" id="fm-crumb"></div><code class="more mono small" id="fm-abs"></code></div>
        <div class="note danger-soft">${ic('shield')}<div><b>强删除保护：</b>删除不可恢复，必须输入「删除」确认；<code>/proc /sys /dev /run</code> 只读；系统关键顶层目录与 <code>/opt/xy-panel</code> 等面板自身关键目录不可删除/移动；单文件编辑 ≤ 1MB，上传 ≤ 100MB（更大文件请用「数据互通」）。</div></div>
      </section>
      <section class="card files-card">
        <div class="files-list" id="fm-list">${loadingHtml('读取目录')}</div>
        <div class="small muted mt12" id="fm-status"></div>
      </section>
    </div>`;

    const listEl = $('#fm-list', el), crumbEl = $('#fm-crumb', el), absEl = $('#fm-abs', el), shortcutsEl = $('#fm-shortcuts', el), statusEl = $('#fm-status', el), rootsEl = $('#fm-roots', el);
    let cur = null;

    function renderShortcuts() {
      const r = rootOf(S.root);
      if (!r.shortcuts || !r.shortcuts.length) { shortcutsEl.innerHTML = ''; return; }
      shortcutsEl.innerHTML = `<span class="small muted">快捷入口：</span>` + r.shortcuts.map(s => `<button type="button" class="chip chip-ghost" data-shortcut="${esc(s.path)}">${esc(s.label)}</button>`).join('');
    }

    async function load() {
      listEl.innerHTML = loadingHtml('读取目录');
      let d;
      try { d = await api(`/files?root=${q(S.root)}&path=${q(S.path)}`); }
      catch (e) {
        if (S.path) { S.path = ''; return load(); }
        listEl.innerHTML = `<div class="empty">读取失败：${esc(e.message || '未知错误')}</div>`;
        return;
      }
      cur = d;
      S.path = d.rel || '';
      $$('.chip[data-root]', rootsEl).forEach(b => b.classList.toggle('active', b.dataset.root === S.root));
      renderShortcuts();
      absEl.textContent = d.path || rootOf(S.root).path;
      // 面包屑
      const chain = d.ancestors || [];
      crumbEl.innerHTML = chain.map((a, i) => {
        const rel = relFromAbs(rootOf(S.root).path, a.path);
        const isLast = i === chain.length - 1;
        return `${i ? '<span class="sep">/</span>' : ''}${isLast ? `<span class="cur">${esc(a.label)}</span>` : `<button type="button" data-crumb="${esc(rel)}">${esc(a.label)}</button>`}`;
      }).join('');
      $$('[data-crumb]', crumbEl).forEach(b => b.addEventListener('click', () => { S.path = b.dataset.crumb; load(); }));
      statusEl.textContent = `${d.entries.length} 项 · ${d.readonly ? '只读系统区（仅浏览/下载）' : d.protected ? '受保护目录（不能删除/移动，可进入子项）' : '可读写'}`;

      const entries = d.entries || [];
      if (!entries.length) {
        listEl.innerHTML = `<div class="empty">这个文件夹是空的${d.readonly ? '（只读区）' : ''}，可以点上方「上传文件」或「新建文件夹」。</div>`;
        return;
      }
      listEl.innerHTML = entries.map(en => {
        const rel = en.rel;
        const canEdit = en.file && !en.readonly && en.size <= 1024 * 1024;
        const dlUrl = apiUrl(`/files/download?root=${q(S.root)}&path=${q(rel)}`);
        return `<div class="fm-row ${en.dir ? 'is-dir' : ''}" data-rel="${esc(rel)}">
          <div class="fm-main">
            <span class="fm-ico">${ic(en.dir ? 'folder' : (en.link ? 'external' : 'file'))}</span>
            <div class="fm-info">
              <button type="button" class="fm-name" data-open="${esc(en.name)}" data-dir="${en.dir ? '1' : ''}" data-edit="${canEdit ? '1' : ''}" title="${esc(en.path)}">${esc(en.name)}${en.link ? ' <small class="muted">↗ ' + esc(en.linkTarget || '链接') + '</small>' : ''}</button>
              <small class="muted">${en.dir ? '目录' : esc(fmtBytes(en.size))} · ${esc(fmtTime(en.mtime))}${en.hidden ? ' · 隐藏' : ''}${en.readonly ? ' · 只读' : ''}${en.link ? ' · 软链接' : ''}</small>
            </div>
          </div>
          <div class="fm-acts">
            ${en.dir ? `<button type="button" class="btn btn-xs" data-enter="${esc(en.name)}">${ic('chevronRight')}打开</button>` : ''}
            ${en.file ? `<a class="btn btn-xs btn-ghost" href="${esc(dlUrl)}" target="_blank" rel="noopener">${ic('download')}下载</a>` : ''}
            ${canEdit ? `<button type="button" class="btn btn-xs btn-ghost" data-editbtn="${esc(en.name)}">${ic('edit')}编辑</button>` : ''}
            <button type="button" class="btn btn-xs btn-ghost" data-rename="${esc(en.name)}">${ic('edit')}重命名</button>
            <button type="button" class="btn btn-xs btn-ghost" data-move="${esc(en.name)}">${ic('net')}移动</button>
            <button type="button" class="btn btn-xs btn-ghost" data-copy="${esc(en.name)}">${ic('copy')}复制</button>
            <button type="button" class="btn btn-xs btn-danger" data-del="${esc(en.name)}" data-dir="${en.dir ? '1' : ''}">${ic('trash')}删除</button>
          </div>
        </div>`;
      }).join('');
    }

    function entryOf(name) { return (cur && cur.entries || []).find(e => e.name === name); }

    // 编辑文本
    async function openEditor(en) {
      const rel = en.rel;
      let d;
      try { d = await api(`/files/read?root=${q(S.root)}&path=${q(rel)}`); }
      catch (e) { toast(e.message || '无法打开文件', 'err'); return; }
      if (d.binary) {
        openModal({ title: '二进制文件 · ' + en.name, wide: true, html: `<div class="note info-note">${ic('info')}<div>这是二进制文件（${esc(fmtBytes(d.size))}），不能在网页里当文本编辑；请用「下载」后用本地工具打开。</div></div>`, footer: [{ label: '知道了', cls: 'btn-primary' }] });
        return;
      }
      let m;
      m = openModal({
        title: '编辑文件 · ' + d.path, wide: true, lock: true,
        html: `<div class="field"><label>${esc(d.path)} · ${esc(fmtBytes(d.size))} · 修改于 ${esc(fmtTime(d.mtime))}${d.editable ? '' : ' · 只读'}</label>
          <textarea class="input" id="fm-editor" spellcheck="false" style="min-height:50vh;font-family:var(--mono)" ${d.editable ? '' : 'readonly'}>${esc(d.content)}</textarea></div>
          <div class="small muted mt8">保存后会立即写入磁盘；修改 /etc 等系统配置前建议先用「复制」留一份备份。</div>`,
        footer: [
          { label: '取消', cls: 'btn-ghost', onClick: (b, close) => { close(true); return false; } },
          { label: '保存修改', cls: 'btn-primary', closeAfter: false, onClick: async (btn, close) => {
            if (!d.editable) { toast('只读文件不能保存', 'err'); return false; }
            const content = $('#fm-editor', btn.closest('.modal')).value;
            btn.setAttribute('aria-busy', '1');
            try {
              await api('/files/save', { method: 'POST', body: { root: S.root, path: rel, content } });
              toast('已保存：' + d.path, 'ok'); close(true); await load();
            } catch (e) { toast(e.message || '保存失败', 'err', 5000); }
            finally { btn.removeAttribute('aria-busy'); }
            return false;
          } },
        ],
      });
    }

    function openInputModal(title, label, value, okText, onSubmit) {
      let m;
      m = openModal({
        title, lock: true,
        html: `<div class="field"><label>${label}</label><input class="input" id="fm-input" value="${esc(value || '')}" autocomplete="off" spellcheck="false"></div><div class="small muted mt8" id="fm-input-hint"></div>`,
        footer: [
          { label: '取消', cls: 'btn-ghost', onClick: (b, close) => { close(true); return false; } },
          { label: okText || '确定', cls: 'btn-primary', closeAfter: false, onClick: async (btn, close) => {
            const val = ($('#fm-input', btn.closest('.modal')) || {}).value || '';
            if (!val.trim()) { toast('请输入内容', 'err'); return false; }
            btn.setAttribute('aria-busy', '1');
            try { await onSubmit(val.trim(), btn.closest('.modal')); close(true); await load(); }
            catch (e) { toast(e.message || '操作失败', 'err', 5000); }
            finally { btn.removeAttribute('aria-busy'); }
            return false;
          } },
        ],
        onMount: (body) => { const inp = $('#fm-input', body); if (inp) { inp.focus(); inp.select(); } },
      });
      return m;
    }

    function newFolder() {
      openInputModal('新建文件夹', '文件夹名称（支持 a/b 多级创建）', '', '创建', async (val) => {
        if (val.includes('..') || val.startsWith('/')) throw new Error('请输入相对当前目录的文件夹名称，不要带 / 开头或 ..');
        await api('/files/mkdir', { method: 'POST', body: { root: S.root, path: joinRel(S.path, val) } });
        toast('已创建文件夹：' + val, 'ok');
      });
    }

    function renameEntry(en) {
      openInputModal('重命名 · ' + en.name, '新名称（只改名称，不换目录）', en.name, '保存名称', async (val) => {
        if (/[\\/]/.test(val) || val === '.' || val === '..') throw new Error('新名称不能包含斜杠或 ..');
        await api('/files/rename', { method: 'POST', body: { root: S.root, from: en.rel, to: joinRel(parentRel(en.rel), val) } });
        toast('已重命名为：' + val, 'ok');
      });
    }

    function moveEntry(en) {
      openInputModal('移动到… · ' + en.name, `目标文件夹（完整 Ubuntu 路径或相对当前目录，例如 /var/www 或 ../backups）`, cur.path ? cur.path : rootOf(S.root).path, '移动到目标位置', async (val) => {
        if (val === '.' || val === '..') throw new Error('目标目录不能是 . 或 ..，请填目录路径');
        let toRelDir = val;
        if (!val.startsWith('/')) {
          // 相对路径解析（支持 ..）
          const parts = joinRel(S.path, val).split('/'); const out = [];
          for (const p of parts) { if (!p || p === '.') continue; if (p === '..') { if (!out.length) throw new Error('不能移动到当前根目录之外'); out.pop(); } else out.push(p); }
          toRelDir = out.join('/');
        } else {
          toRelDir = toRootRel(val, S.path);
        }
        const targetRel = joinRel(toRelDir, en.name);
        await api('/files/rename', { method: 'POST', body: { root: S.root, from: en.rel, to: targetRel } });
        toast(`已移动：${en.name} → /${targetRel}`, 'ok');
      });
    }

    function copyEntry(en) {
      openInputModal('复制副本 · ' + en.name, '副本名称（默认放在当前目录；也可以填 目录/新名称）', en.name + ' - 副本', '创建副本', async (val) => {
        let targetRel;
        if (val.startsWith('/')) targetRel = toRootRel(val, S.path);
        else targetRel = joinRel(S.path, val);
        await api('/files/copy', { method: 'POST', body: { root: S.root, from: en.rel, to: targetRel } });
        toast(`已复制到：/${targetRel}`, 'ok');
      });
    }

    function deleteEntry(en) {
      let m;
      const rel = en.rel, full = en.path;
      m = openModal({
        title: '危险：删除后无法恢复', lock: true,
        html: `<div class="note danger">${ic('alert')}<div><b>你正在永久删除${en.dir ? '整个文件夹及里面所有内容' : '这个文件'}：</b><div class="mono mt8" style="word-break:break-all">${esc(full)}</div><br>删除后<b>无法恢复、不进回收站</b>。请再次确认路径没有选错。</div></div>
          <div class="field mt12"><label>请输入 <b>删除</b> 两个字再点「永久删除」</label><input class="input" id="fm-del-confirm" placeholder="删除" autocomplete="off" autofocus></div>`,
        footer: [
          { label: '取消（保留文件）', cls: 'btn-ghost', onClick: (b, close) => { close(true); return false; } },
          { label: '永久删除', cls: 'btn-danger', closeAfter: false, onClick: async (btn, close) => {
            const inp = $('#fm-del-confirm', btn.closest('.modal'));
            const v = (inp && inp.value || '').trim();
            if (v !== '删除') { toast('请先输入「删除」两个字，才能永久删除', 'err'); if (inp) inp.focus(); return false; }
            btn.setAttribute('aria-busy', '1');
            try {
              await api('/files/delete', { method: 'POST', body: { root: S.root, path: rel, confirm: '删除' } });
              toast('已永久删除：' + full, 'ok'); close(true); await load();
            } catch (e) { toast(e.message || '删除失败', 'err', 5500); }
            finally { btn.removeAttribute('aria-busy'); }
            return false;
          } },
        ],
        onMount: (body) => { const i = $('#fm-del-confirm', body); if (i) setTimeout(() => i.focus(), 50); },
      });
    }

    rootsEl.addEventListener('click', (e) => { const b = e.target.closest('[data-root]'); if (!b) return; S.root = b.dataset.root; S.path = ''; load(); });
    shortcutsEl.addEventListener('click', (e) => { const b = e.target.closest('[data-shortcut]'); if (!b) return; S.path = relFromAbs(rootOf(S.root).path, b.dataset.shortcut); load(); });
    $('#fm-refresh', el).addEventListener('click', load);
    $('#fm-newdir', el).addEventListener('click', newFolder);
    const fileInput = $('#fm-file', el);
    $('#fm-upload-btn', el).addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const f = fileInput.files && fileInput.files[0];
      if (!f) return;
      if (f.size > 100 * 1024 * 1024) { toast(`文件 ${fmtBytes(f.size)} 超过网页上传上限 100MB，请用「数据互通」摆渡`, 'err', 5000); fileInput.value = ''; return; }
      const btn = $('#fm-upload-btn', el); btn.setAttribute('aria-busy', '1');
      try {
        const res = await fetch(apiUrl(`/files/upload?root=${q(S.root)}&dir=${q(S.path)}&name=${q(f.name)}`), {
          method: 'POST', credentials: 'same-origin',
          headers: { 'X-XY': '1', 'Content-Type': 'application/octet-stream', 'X-XY-Timeout': '280000' }, body: f,
        });
        let j = {}; try { j = await res.json(); } catch (_) {}
        if (!res.ok || j.ok === false) throw new Error(j.error || j.message || ('上传失败 HTTP ' + res.status));
        toast(`已上传：${f.name}（${fmtBytes(f.size)}）`, 'ok'); fileInput.value = ''; await load();
      } catch (e) { toast(e.message || '上传失败', 'err', 5500); }
      finally { btn.removeAttribute('aria-busy'); }
    });

    listEl.addEventListener('click', async (e) => {
      const openBtn = e.target.closest('[data-open]');
      if (openBtn) {
        const en = entryOf(openBtn.dataset.open); if (!en) return;
        if (en.dir) { S.path = en.rel; load(); return; }
        if (openBtn.dataset.edit === '1') openEditor(en);
        else openModal({ title: '文件信息 · ' + en.name, html: `<dl class="kv"><dt>完整路径</dt><dd class="mono">${esc(en.path)}</dd><dt>大小</dt><dd>${esc(fmtBytes(en.size))}</dd><dt>修改时间</dt><dd>${esc(fmtTime(en.mtime))}</dd></dl>`, footer: [{ label: '关闭', cls: 'btn-primary' }] });
        return;
      }
      const enter = e.target.closest('[data-enter]'); if (enter) { const en = entryOf(enter.dataset.enter); if (en) { S.path = en.rel; load(); } return; }
      const editB = e.target.closest('[data-editbtn]'); if (editB) { const en = entryOf(editB.dataset.editbtn); if (en) openEditor(en); return; }
      const ren = e.target.closest('[data-rename]'); if (ren) { const en = entryOf(ren.dataset.rename); if (en) renameEntry(en); return; }
      const mv = e.target.closest('[data-move]'); if (mv) { const en = entryOf(mv.dataset.move); if (en) moveEntry(en); return; }
      const cp = e.target.closest('[data-copy]'); if (cp) { const en = entryOf(cp.dataset.copy); if (en) copyEntry(en); return; }
      const del = e.target.closest('[data-del]'); if (del) { const en = entryOf(del.dataset.del); if (en) deleteEntry(en); return; }
    });

    await load();
  };

  // =====================================================================
  // 3) 网页终端（#/terminal）— 可切换主机 / 虚拟机，cd 持久保存
  // =====================================================================
  PAGES.terminal = async function (el) {
    const nodeId = (X.state && X.state.nodeId && X.state.nodeId !== 'all') ? X.state.nodeId : 'local';
    let info = { cwds: [], host: {} };
    try { info = await api('/terminal'); } catch (_) {}
    const cwds = info.cwds || [];
    const hostInfo = info.host || {};
    const storeKey = `xy_term_cwd_${nodeId}`;
    let cwd = '';
    try { cwd = sessionStorage.getItem(storeKey) || ''; } catch (_) {}
    if (!cwd) cwd = hostInfo.defaultCwd || '/root';
    let prevCwd = '';
    const hist = []; let hi = -1;

    el.innerHTML = `<div class="stack term-page v45-page">
      <section class="card term-head">
        <div class="term-head-top">
          <div><div class="hero-eyebrow"><span class="live-dot"></span>TERMINAL // 网页终端 · 选哪台就操作哪台</div>
            <h2>${esc(nodeName(nodeId))}</h2>
            <p class="small muted">目标机器：<b>${esc(hostInfo.hostname || '—')}</b> · ${esc(hostInfo.platform || 'linux')} ${esc(hostInfo.release || '')} · 命令以面板服务身份运行（通常为 root）。<b>cd 切换目录会被记住</b>，下一条命令就在新目录执行。</p></div>
          <div class="term-node-box"><label class="small muted">切换目标节点</label><select class="input" id="tm-node">${nodeOptionsHtml(nodeId)}</select></div>
        </div>
        <div class="term-quick" id="tm-cwds">${cwds.map(c => `<button type="button" class="chip chip-ghost" data-cd="${esc(c.path)}">${ic('folder')}${esc(c.label)}</button>`).join('')}</div>
      </section>
      <section class="card term-card">
        <div class="term-bar"><span class="term-dot"></span><span class="term-dot"></span><span class="term-dot"></span><b>${esc(hostInfo.hostname || nodeName(nodeId))}</b><span class="muted small" id="tm-cwd-label">${esc(cwd)}</span><button type="button" class="btn btn-xs btn-ghost" id="tm-clear">${ic('trash')}清屏</button></div>
        <div class="term-out" id="tm-out" tabindex="0" aria-live="polite"></div>
        <form class="term-form" id="tm-form" autocomplete="off">
          <span class="term-prompt" id="tm-prompt">root@${esc(hostInfo.hostname || 'ubuntu')}:${esc(cwd)}$</span>
          <input class="input mono term-input" id="tm-input" placeholder="输入命令后回车，例如 cd /var/www 或 ls -la" autocomplete="off" spellcheck="false" autocapitalize="off">
          <button class="btn btn-primary btn-sm" type="submit" id="tm-run">${ic('play')}执行</button>
        </form>
        <div class="term-suggest" id="tm-suggest">
          ${['ls -la', 'pwd', 'df -h', 'free -h', 'ss -ltnp', 'systemctl --failed --no-pager', 'docker ps -a'].map(c => `<button type="button" class="chip chip-ghost" data-fill="${esc(c)}">${esc(c)}</button>`).join('')}
        </div>
        <div class="small muted mt8">提示：输入 <code>cd /路径</code> 或 <code>cd /路径 &amp;&amp; 命令</code> 都可以持久切换目录；<code>cd ~</code> 回家目录、<code>cd -</code> 回上一目录。刷新页面仍保留当前目录（按节点分别记忆）。</div>
      </section>
    </div>`;

    const outEl = $('#tm-out', el), form = $('#tm-form', el), input = $('#tm-input', el), promptEl = $('#tm-prompt', el), cwdLabel = $('#tm-cwd-label', el);
    bindNodeSelect($('#tm-node', el));

    function promptText() { return `root@${hostInfo.hostname || 'ubuntu'}:${cwd}$`; }
    function updatePrompt() { promptEl.textContent = promptText(); if (cwdLabel) cwdLabel.textContent = cwd; try { sessionStorage.setItem(storeKey, cwd); } catch (_) {} }
    function append(kind, text) {
      const div = document.createElement('div');
      div.className = 'term-line ' + (kind || 'out');
      div.textContent = text;
      outEl.appendChild(div);
      outEl.scrollTop = outEl.scrollHeight;
    }
    append('sys', '星港中枢网页终端 · 当前节点：' + nodeName(nodeId) + '（' + (hostInfo.hostname || 'ubuntu') + '）');
    append('sys', '已连接。当前目录：' + cwd + '；输入命令回车执行，cd 会持久切换目录。');
    updatePrompt(); input.focus();

    $('#tm-clear', el).addEventListener('click', () => { outEl.innerHTML = ''; append('sys', '已清屏 · 当前目录：' + cwd); input.focus(); });
    $('#tm-cwds', el).addEventListener('click', (e) => {
      const b = e.target.closest('[data-cd]'); if (!b) return;
      input.value = 'cd ' + (/[\s'"]/.test(b.dataset.cd) ? `'${b.dataset.cd.replace(/'/g, `'\\''`)}'` : b.dataset.cd);
      input.focus(); input.setSelectionRange(input.value.length, input.value.length);
    });
    $('#tm-suggest', el).addEventListener('click', (e) => {
      const b = e.target.closest('[data-fill]'); if (!b) return;
      input.value = b.dataset.fill; input.focus(); input.setSelectionRange(input.value.length, input.value.length);
    });

    async function runCmd(cmd) {
      const c = String(cmd || '').trim();
      if (!c) return;
      hist.push(c); hi = hist.length;
      append('cmd', `${promptText()} ${c}`);
      input.value = ''; input.disabled = true;
      const runBtn = $('#tm-run', el); if (runBtn) runBtn.disabled = true;
      try {
        const r = await api('/terminal', { method: 'POST', body: { cmd: c, cwd, prevCwd }, headers: { 'X-XY-Timeout': '60000' } });
        if (r.cwd && r.cwd !== cwd) { prevCwd = cwd; cwd = r.cwd; updatePrompt(); }
        if (r.out) append('out', String(r.out).replace(/\n+$/, ''));
        if (r.err) append('err', String(r.err).replace(/\n+$/, ''));
        if (!r.out && !r.err) append('sys', r.cd ? `已切换到：${r.cwd}` : `（无输出 · 退出码 ${r.code} · ${r.ms || 0} ms）`);
        if (!r.success) append('err', `[退出码 ${r.code}${r.timedOut ? ' · 执行超时' : ''}]`);
      } catch (e) {
        append('err', '执行失败：' + (e.message || '无法连接面板'));
      } finally {
        input.disabled = false; if (runBtn) runBtn.disabled = false; input.focus();
      }
    }
    form.addEventListener('submit', (e) => { e.preventDefault(); runCmd(input.value); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp') { e.preventDefault(); if (hist.length && hi > 0) { hi--; input.value = hist[hi]; } }
      else if (e.key === 'ArrowDown') { e.preventDefault(); if (hi < hist.length - 1) { hi++; input.value = hist[hi]; } else { hi = hist.length; input.value = ''; } }
      else if (e.key === 'l' && e.ctrlKey) { e.preventDefault(); outEl.innerHTML = ''; append('sys', '已清屏 · 当前目录：' + cwd); }
    });
  };

  // =====================================================================
  // 4) 网站全盘识别（#/sites）— 网站 / Web 服务器 / 非网站应用 / 未接入目录 / 未归类端口
  // =====================================================================
  PAGES.sites = async function (el) {
    let d;
    try { d = await api('/sites/catalog'); }
    catch (e) { el.innerHTML = `<div class="note warn">${ic('alert')}<div>读取网站全盘识别失败：${esc(e.message || '未知错误')}</div></div>`; return; }
    const sm = d.summary || {};
    const websites = d.websites || [];
    const webServers = d.webServers || [];
    const others = d.others || [];
    const loose = d.looseDirectories || [];
    const unknown = d.unknownListeners || [];

    const otherGroups = {};
    others.forEach(o => { const k = o.category || '其他'; (otherGroups[k] = otherGroups[k] || []).push(o); });
    const otherCats = Object.keys(otherGroups);

    el.innerHTML = `<div class="stack sites-page v45-page">
      <section class="sites-hero card">
        <div class="sites-hero-copy">
          <div class="hero-eyebrow"><span class="live-dot"></span>WEBSITE DISCOVERY // 网站全盘识别 · 当前节点：${esc(nodeName(X.state.nodeId || 'local'))}</div>
          <h2>这台 Ubuntu 上有哪些网站？一次全部识别并分类</h2>
          <p class="small muted">主机名 <b>${esc((d.host && d.host.hostname) || '—')}</b>${d.host && d.host.ip ? ' · IP ' + esc(d.host.ip) : ''}。下面自动分成「真正的网站」「Web 服务器」「不是网站的应用 / 后台服务」「未接入 Nginx 的站点目录」和「未归类监听端口」，不再把数据库、模型服务、隧道当成网站。</p>
        </div>
        <div class="sites-hero-acts">
          <button type="button" class="btn btn-sm" id="st-refresh">${ic('refresh')}重新识别</button>
          <button type="button" class="btn btn-sm" id="st-test">${ic('check')}测试 Nginx 配置</button>
          <button type="button" class="btn btn-sm" id="st-reload">${ic('restart')}重载 Nginx</button>
          <button type="button" class="btn btn-sm btn-primary" id="st-takeover">${ic('globe')}一键接管小缘总管</button>
        </div>
        <div class="sites-stats">
          <div><b>${esc(String(sm.websites || 0))}</b><small>网站（Nginx ${esc(String(sm.nginxSites || 0))} + 独立 ${esc(String(sm.standaloneWebsites || 0))}）</small></div>
          <div><b>${esc(String(webServers.filter(s => s.installed).length))}</b><small>Web 服务器</small></div>
          <div><b>${esc(String(sm.others || 0))}</b><small>非网站应用 / 服务</small></div>
          <div><b>${esc(String(sm.looseDirectories || 0))}</b><small>未接入站点目录</small></div>
          <div><b>${esc(String(sm.unknownListeners || 0))}</b><small>未归类监听端口</small></div>
        </div>
      </section>

      <section class="card site-section">
        <div class="card-h"><h2>${ic('globe')}一、网站清单（可访问的网站页面）</h2><span class="more">${websites.length} 个</span></div>
        ${websites.length ? `<div class="site-grid">${websites.map(w => `<article class="site-card">
          <div class="site-card-head"><div><b>${esc(w.title || w.name)}</b><small>${esc(w.typeLabel || w.type || '')}${w.source === 'nginx' ? ' · Nginx' : ' · 独立应用'}</small></div>${stPill(['online', 'ok'].includes(w.status), w.status === 'online' ? '在线' : (w.status === 'offline' ? '未运行' : (w.status || '已配置')), w.status !== 'offline')}</div>
          <div class="site-card-url mono">${w.url ? `<a class="link" href="${esc(w.url)}" target="_blank" rel="noopener">${esc(w.url)}</a>` : '<span class="muted">未生成访问地址（域名未绑定）</span>'}</div>
          <div class="site-kv"><span>域名</span><b>${esc((w.domains || []).join(', ') || '—')}</b></div>
          <div class="site-kv"><span>${w.proxy ? '反代目标' : '站点目录'}</span><code>${esc(w.proxy || w.root || '—')}</code></div>
          ${w.file ? `<div class="site-kv"><span>配置文件</span><code title="${esc(w.file)}">${esc(w.file)}</code></div>` : ''}
          ${w.appName ? `<div class="site-kv"><span>所属应用</span><b>${esc(w.appName)}</b></div>` : ''}
          <div class="site-card-acts">
            ${w.url ? `<a class="btn btn-xs btn-primary" href="${esc(w.url)}" target="_blank" rel="noopener">${ic('external')}打开网站</a>` : ''}
            ${w.adminUrl ? `<a class="btn btn-xs" href="${esc(w.adminUrl)}" target="_blank" rel="noopener">${ic('key')}后台</a>` : ''}
            ${w.file ? `<button type="button" class="btn btn-xs" data-site-config="${esc(w.file)}">${ic('file')}看配置</button>` : ''}
            ${w.root && w.rootExists ? `<button type="button" class="btn btn-xs" data-site-dir="${esc(w.root)}">${ic('folder')}打开目录</button>` : ''}
          </div>
        </article>`).join('')}</div>` : `<div class="empty">还没有识别到网站：Nginx 没有启用的站点，也没有独立网站应用。可以用「一键接管小缘总管」或到「文件」里检查 /etc/nginx。</div>`}
      </section>

      <section class="card site-section">
        <div class="card-h"><h2>${ic('server')}二、Web 服务器</h2><span class="more">Nginx / Apache / Caddy</span></div>
        <div class="site-grid">${webServers.map(s => `<article class="site-card">
          <div class="site-card-head"><div><b>${esc(s.name)}</b><small>${esc(s.unit || '')}</small></div>${stPill(!!s.active, s.active ? '运行中' : (s.installed ? '已安装 · 未运行' : '未安装'), !!s.installed)}</div>
          <div class="site-kv"><span>已识别站点</span><b>${esc(String(s.sites || 0))}</b></div>
          <div class="site-kv"><span>配置位置</span><code title="${esc((s.configDirs || []).join(', '))}">${esc((s.configDirs || []).join(', ') || '—')}</code></div>
          ${(s.siteNames || []).length ? `<div class="ob-tags">${s.siteNames.map(n => `<span class="tag">${esc(n)}</span>`).join('')}</div>` : ''}
          <div class="small muted mt8">${esc(s.note || '')}</div>
          ${s.configDirs && s.configDirs[0] ? `<div class="site-card-acts"><button type="button" class="btn btn-xs" data-site-dir="${esc(s.configDirs[0])}">${ic('folder')}打开配置目录</button></div>` : ''}
        </article>`).join('')}</div>
      </section>

      <section class="card site-section">
        <div class="card-h"><h2>${ic('layers')}三、不是网站的东西（数据库 / 模型服务 / 隧道 / 面板 / 后台服务）</h2><span class="more">${others.length} 项</span></div>
        ${otherCats.length ? otherCats.map(cat => `<div class="other-group"><div class="other-cat">${esc(cat)} <small class="muted">${otherGroups[cat].length} 项</small></div>
          <div class="other-grid">${otherGroups[cat].map(o => `<div class="other-card">
            <div class="other-head"><b>${esc(o.name)}</b>${stPill(o.status === 'online', o.status === 'online' ? '运行中' : '未运行', false)}</div>
            <div class="small muted">${esc(o.kind || o.category || '')}${o.port ? ' · 端口 ' + esc(String(o.port)) : ''}${o.unit ? ' · ' + esc(o.unit) : ''}</div>
            ${o.desc ? `<div class="small muted">${esc(o.desc)}</div>` : ''}
            ${o.url ? `<div class="other-url mono"><a class="link" href="${esc(o.url)}" target="_blank" rel="noopener">${esc(o.url)}</a></div>` : ''}
          </div>`).join('')}</div>`).join('') : `<div class="empty">没有发现非网站类应用或后台服务。</div>`}
      </section>

      <div class="grid g2">
        <section class="card site-section">
          <div class="card-h"><h2>${ic('folder')}四、发现网站目录但还没接入网站服务</h2><span class="more">${loose.length} 个</span></div>
          ${loose.length ? loose.map(x => `<div class="loose-row"><div><b class="mono">${esc(x.path)}</b><small class="muted">入口文件：${esc(x.index)} · 深度 ${esc(String(x.depth))}</small></div><button type="button" class="btn btn-xs" data-site-dir="${esc(x.path)}">${ic('folder')}在文件管理打开</button></div>`).join('') : `<div class="small muted">没有发现未接入的 index.html / index.php 目录（已扫描 /var/www、/srv、/opt、/home 最多 3 层）。</div>`}
        </section>
        <section class="card site-section">
          <div class="card-h"><h2>${ic('info')}五、在监听但未被归类的端口</h2><span class="more">${unknown.length} 个</span></div>
          ${unknown.length ? unknown.map(u => `<div class="loose-row"><div><b class="mono">端口 ${esc(String(u.port))} · ${esc(u.address || '')}</b><small class="muted">${esc(u.process || '未知进程')} · ${esc(u.note || '')}</small></div></div>`).join('') : `<div class="small muted">所有监听端口都已归到网站、应用或已知服务，没有遗漏。</div>`}
        </section>
      </div>

      <div class="note info-note">${ic('info')}<div><b>判定规则：</b>${(d.notes || []).map(n => esc(n)).join(' ')}</div></div>
    </div>`;

    const modalOut = (title, r) => openModal({
      title, wide: true,
      html: `<div class="note ${r && r.ok ? '' : 'warn'}">${ic(r && r.ok ? 'check' : 'alert')}<div>${esc((r && (r.message || (r.passed ? 'Nginx 配置测试通过' : 'Nginx 配置测试未通过'))) || '完成')}</div></div>${r && r.output ? `<pre class="pre mt12" style="max-height:300px">${esc(r.output)}</pre>` : ''}`,
      footer: [{ label: '知道了', cls: 'btn-primary' }],
    });
    $('#st-refresh', el).addEventListener('click', () => refreshPage());
    $('#st-test', el).addEventListener('click', async (ev) => { const b = ev.currentTarget; b.setAttribute('aria-busy', '1'); try { const r = await api('/sites/nginx', { method: 'POST', body: { action: 'test' } }); modalOut('Nginx 配置测试', { ok: !!r.passed, message: r.passed ? 'Nginx 配置测试通过' : 'Nginx 配置测试未通过', output: r.output }); } catch (e) { modalOut('Nginx 配置测试', { ok: false, message: e.message }); } finally { b.removeAttribute('aria-busy'); } });
    $('#st-reload', el).addEventListener('click', async (ev) => {
      const b = ev.currentTarget;
      const ok = await confirmBox('重载 Nginx', '将执行 nginx -t 检查并重载；如果配置有错，重载会失败并保留当前生效配置。继续吗？', { okText: '测试并重载' });
      if (!ok) return;
      b.setAttribute('aria-busy', '1');
      try { const r = await api('/sites/nginx', { method: 'POST', body: { action: 'reload' } }); modalOut('重载 Nginx', r); } catch (e) { modalOut('重载 Nginx', { ok: false, message: e.message }); } finally { b.removeAttribute('aria-busy'); }
    });
    $('#st-takeover', el).addEventListener('click', async (ev) => {
      const b = ev.currentTarget; b.setAttribute('aria-busy', '1');
      try {
        const r = await api('/sites/takeover', { method: 'POST', body: {} });
        openModal({
          title: r.ok ? '一键接管完成' : '接管结果', wide: true,
          html: `<div class="note ${r.ok ? '' : 'warn'}">${ic(r.ok ? 'check' : 'alert')}<div>${esc(r.message || '')}</div></div><div class="ob-result-steps mt12">${(r.steps || []).map(s => `<div class="ob-step ${s.ok ? 'ok' : 'bad'}"><span class="ic">${svg(s.ok ? 'check' : 'x')}</span><div><b>${esc(s.label)}</b><span>${esc(s.detail || '')}</span></div></div>`).join('')}</div>`,
          footer: [{ label: '知道了', cls: 'btn-primary' }], onClose: () => refreshPage(),
        });
      } catch (e) {
        openModal({ title: '一键接管失败', wide: true, html: `<div class="note warn">${ic('alert')}<div>${esc(e.message || '接管失败')}</div></div>`, footer: [{ label: '知道了', cls: 'btn-primary' }] });
      } finally { b.removeAttribute('aria-busy'); }
    });
    el.addEventListener('click', async (e) => {
      const cfg = e.target.closest('[data-site-config]'); if (cfg) {
        const f = cfg.dataset.siteConfig; cfg.setAttribute('aria-busy', '1');
        try { const r = await api('/sites/config?file=' + q(f)); openModal({ title: '站点配置 · ' + f, wide: true, html: `<pre class="pre" style="max-height:62vh">${esc(r.content || '')}</pre>`, footer: [{ label: '关闭', cls: 'btn-primary' }] }); }
        catch (er) { toast(er.message || '读取失败', 'err'); } finally { cfg.removeAttribute('aria-busy'); }
        return;
      }
      const dir = e.target.closest('[data-site-dir]'); if (dir) { jumpFiles(dir.dataset.siteDir); return; }
    });
  };

  // =====================================================================
  // 5) Ubuntu 管家（#/ubuntu）— 可视化总控页
  // =====================================================================
  PAGES.ubuntu = async function (el) {
    const [invRaw, catRaw, rootsRaw] = await Promise.all([
      api('/inventory').catch(() => null),
      api('/sites/catalog').catch(() => null),
      api('/files/roots').catch(() => null),
    ]);
    const inv = invRaw || { apps: [], disks: [], metrics: { latest: {}, mem: {} }, host: {}, summary: {} };
    const cat = catRaw || { summary: {}, websites: [], others: [], looseDirectories: [], unknownListeners: [] };
    const roots = (rootsRaw && rootsRaw.roots) || [];
    const host = inv.host || {};
    const m = inv.metrics || {}; const latest = m.latest || {}; const mem = m.mem || {};
    const apps = inv.apps || [];
    const disks = inv.disks || [];
    const webs = cat.websites || [];
    const others = cat.others || [];
    const sm = cat.summary || {};
    const rootsSys = roots.find(r => r.key === 'system') || { shortcuts: [] };
    const nodeId = (X.state && X.state.nodeId && X.state.nodeId !== 'all') ? X.state.nodeId : 'local';
    const coreUnit = (u) => /^(xy-panel|ssh|sshd|ufw|systemd|network|NetworkManager|dbus|cron|rsyslog|getty|serial-getty|snapd|unattended|apparmor|polkit|tailscaled?)/i.test(String(u || '').replace(/\.service$/, ''));
    const cpuPct = Number(latest.cpuPct != null ? latest.cpuPct : (latest.cpu || 0)) || 0;
    const memPct = Number(mem.percent != null ? mem.percent : 0) || 0;
    const diskBar = (pct) => `<div class="bar ${pct >= 90 ? 'bad' : (pct >= 75 ? 'warn' : '')}"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></div>`;
    const otherCatCounts = {};
    others.forEach(o => { otherCatCounts[o.category || '其他'] = (otherCatCounts[o.category || '其他'] || 0) + 1; });

    el.innerHTML = `<div class="stack ubuntu-page v45-page">
      <section class="ubuntu-hero card">
        <div class="ubuntu-hero-copy">
          <div class="hero-eyebrow"><span class="live-dot"></span>UBUNTU BUTLER // 可视化 Ubuntu 管家 · ${esc(nodeName(nodeId))}</div>
          <h2>${esc(host.hostname || nodeName(nodeId))} · ${esc(host.os || 'Ubuntu Linux')}</h2>
          <p class="small muted">把当前所选 Ubuntu 的磁盘、网站、应用、全盘文件、终端和文件互传集中到这里。星港中枢自有代码 + Ubuntu 标准信息（systemd / /proc / Nginx / 磁盘挂载）自动识别，不照搬任何第三方界面；左侧「当前节点」切到主机或虚拟机，整页跟着切换。</p>
          <div class="ubuntu-hero-acts">
            <select class="input" id="ub-node" aria-label="切换节点">${nodeOptionsHtml(nodeId)}</select>
            <button type="button" class="btn btn-sm" id="ub-refresh">${ic('refresh')}刷新</button>
            <a class="btn btn-sm btn-primary" href="#/files">${ic('folder')}全盘文件</a>
            <a class="btn btn-sm" href="#/terminal">${ic('terminal')}网页终端</a>
            <a class="btn btn-sm" href="#/transfer">${ic('net')}无损摆渡文件</a>
            <a class="btn btn-sm" href="#/sites">${ic('globe')}网站全盘识别</a>
            <a class="btn btn-sm" href="#/onboard">${ic('layers')}隧道一键部署</a>
          </div>
        </div>
        <div class="ubuntu-stats">
          <div><b>${esc(String(sm.websites || 0))}</b><small>网站</small></div>
          <div><b>${esc(String(apps.filter(a => a.status === 'online').length))}/${esc(String(apps.length))}</b><small>应用在线 / 全部</small></div>
          <div><b>${esc(String(disks.length))}</b><small>磁盘分区</small></div>
          <div><b>${esc(String(sm.looseDirectories || 0))}</b><small>未接入站点目录</small></div>
        </div>
      </section>

      <div class="grid g2 ubuntu-top">
        <section class="card">
          <div class="card-h"><h2>${ic('cpu')}系统与磁盘</h2><span class="more">${esc(host.arch || '')} · ${esc(host.kernel || '')}</span></div>
          <div class="ub-meter"><div class="ub-meter-top"><span>${ic('cpu')}CPU</span><b>${cpuPct.toFixed(1)}%</b></div>${diskBar(cpuPct)}<small class="muted">${esc(host.cpuModel || '')}${host.cores ? ' · ' + host.cores + ' 核' : ''}${host.uptime ? ' · 已运行 ' + fmtUptime(host.uptime) : ''}${latest.load ? ' · 负载 ' + esc(String(latest.load)) : ''}</small></div>
          <div class="ub-meter"><div class="ub-meter-top"><span>${ic('mem')}内存</span><b>${memPct.toFixed(1)}%</b></div>${diskBar(memPct)}<small class="muted">${mem.usedText || fmtBytes(mem.used || 0)} / ${mem.totalText || fmtBytes(mem.total || 0)}${mem.swapTotal ? ' · Swap ' + esc(fmtBytes(mem.swapUsed || 0)) + ' / ' + esc(fmtBytes(mem.swapTotal)) : ''}</small></div>
          <div class="ub-disks">${disks.length ? disks.map(dk => { const pct = Number(dk.usePct != null ? dk.usePct : (dk.usedPct || 0)) || 0; return `<div class="ub-disk"><div class="ub-meter-top"><span>${ic('disk')}<code>${esc(dk.mount || dk.target || '/')}</code>${dk.fstype ? ' <small class="muted">' + esc(dk.fstype) + '</small>' : ''}</span><b>${pct}%</b></div>${diskBar(pct)}<small class="muted">${esc(dk.usedText || fmtBytes(dk.used || 0))} / ${esc(dk.sizeText || fmtBytes(dk.size || 0))} · 可用 ${esc(dk.availText || fmtBytes(dk.avail != null ? dk.avail : (dk.free || 0)))}</small></div>`; }).join('') : '<span class="muted small">未读取到磁盘信息</span>'}</div>
        </section>

        <section class="card">
          <div class="card-h"><h2>${ic('folder')}全盘文件快捷入口</h2><span class="more">点一下直接进文件管理</span></div>
          <div class="ub-shortcut-grid">${(rootsSys.shortcuts || []).map(s => `<button type="button" class="ub-shortcut" data-jump="${esc(s.path)}"><span class="ic">${svg('folder')}</span><b>${esc(s.label)}</b><code>${esc(s.path)}</code></button>`).join('') || '<span class="muted small">读取根目录快捷入口失败</span>'}</div>
          <div class="ub-roots-line">${roots.map(r => `<button type="button" class="chip chip-ghost" data-root-jump="${esc(r.key)}">${esc(r.label)} · ${esc(r.path)}</button>`).join('')}</div>
          <div class="note info-note mt12">${ic('shield')}<div>全盘文件支持修改、重命名、移动、复制、上传、下载；删除必须手动输入「删除」两字，<b>一旦删除无法恢复</b>。</div></div>
        </section>
      </div>

      <section class="card">
        <div class="card-h"><h2>${ic('globe')}网站清单（自动识别 ${webs.length} 个）</h2><a class="btn btn-xs" href="#/sites">${ic('external')}网站全盘识别与分类</a></div>
        ${webs.length ? `<div class="ub-site-grid">${webs.map(w => `<article class="ub-site-card">
          <div class="ub-site-head"><b>${esc(w.title || w.name)}</b>${stPill(['online', 'ok'].includes(w.status), w.status === 'online' ? '在线' : (w.status === 'offline' ? '未运行' : (w.status || '已配置')), w.status !== 'offline')}</div>
          <small class="muted">${esc(w.typeLabel || '')}${w.source === 'nginx' ? ' · Nginx 站点' : ' · 独立应用'}${w.domains && w.domains.length ? ' · ' + esc(w.domains.slice(0, 2).join(', ')) : ''}</small>
          <div class="mono small ub-site-url">${w.url ? `<a class="link" href="${esc(w.url)}" target="_blank" rel="noopener">${esc(w.url)}</a>` : '<span class="muted">无访问地址</span>'}</div>
          <div class="small muted">${w.proxy ? '反代 → ' : (w.root ? '目录 → ' : '')}<code>${esc(w.proxy || w.root || '—')}</code></div>
        </article>`).join('')}</div>` : '<div class="empty small">当前节点没有识别到网站。</div>'}
      </section>

      <section class="card">
        <div class="card-h"><h2>${ic('layers')}应用清单与管理（${apps.length} 项）</h2><span class="more">启动 / 停止 / 重启应用服务（核心系统服务受保护）</span></div>
        ${apps.length ? `<div class="tbl-wrap"><table class="tbl ub-app-table"><thead><tr><th>应用</th><th>类型</th><th>状态</th><th>端口</th><th>网址 / 地址</th><th>服务名</th><th class="right">操作</th></tr></thead><tbody>${apps.map(a => {
          const unit = String(a.unit || '').replace(/\.service$/, '');
          const prot = !unit || coreUnit(unit);
          const on = a.status === 'online';
          return `<tr><td><b>${esc(a.name)}</b>${a.desc ? `<small class="muted block">${esc(a.desc)}</small>` : ''}</td><td>${esc(a.kindLabel || a.kind || '应用')}</td><td>${stPill(on, on ? '在线' : '离线', false)}</td><td class="mono small">${esc((a.ports || []).join(', ') || (a.port ? String(a.port) : '—'))}</td><td class="small">${a.url || a.directUrl ? `<a class="link" href="${esc(a.url || a.directUrl)}" target="_blank" rel="noopener">${esc(a.url || a.directUrl)}</a>` : '<span class="muted">仅本机 / 无外部网址</span>'}</td><td><code class="small">${esc(unit || '—')}</code></td><td class="right"><div class="ub-app-acts">${prot ? '<span class="small muted" title="核心系统服务不在这里启停">系统保护</span>' : `${!on ? `<button type="button" class="btn btn-xs" data-app-act="start" data-unit="${esc(unit)}">${ic('play')}启动</button>` : `<button type="button" class="btn btn-xs" data-app-act="stop" data-unit="${esc(unit)}">${ic('stop')}停止</button><button type="button" class="btn btn-xs" data-app-act="restart" data-unit="${esc(unit)}">${ic('restart')}重启</button>`}`}</div></td></tr>`;
        }).join('')}</tbody></table></div>` : '<div class="empty small">没有识别到应用。</div>'}
      </section>

      <div class="grid g2">
        <section class="card">
          <div class="card-h"><h2>${ic('db')}不是网站的东西（另有 ${others.length} 项）</h2><span class="more">数据库 / 模型服务 / 隧道 / 后台服务</span></div>
          <div class="ub-other-cats">${Object.keys(otherCatCounts).map(k => `<span class="tag">${esc(k)} · ${otherCatCounts[k]}</span>`).join('') || '<span class="muted small">无</span>'}</div>
          <div class="ub-other-list">${others.slice(0, 12).map(o => `<div class="ub-other-row"><span>${esc(o.name)}</span><small class="muted">${esc(o.category || '')}${o.port ? ' · :' + esc(String(o.port)) : ''}${o.unit ? ' · ' + esc(o.unit) : ''}</small></div>`).join('') || '<span class="muted small">没有发现额外服务</span>'}</div>
          <div class="small muted mt8">完整分类见 <a class="link" href="#/sites">网站全盘识别</a>。</div>
        </section>

        <section class="card">
          <div class="card-h"><h2>${ic('terminal')}终端 & 无损传文件</h2><span class="more">同一个节点 / Windows ↔ 虚拟机</span></div>
          <div class="ub-entry-grid">
            <a class="ub-entry" href="#/terminal"><span class="ic">${svg('terminal')}</span><b>打开网页终端</b><small>顶部切换主机/虚拟机，cd 目录持久保存；例如 cd /var/www 后 ls</small></a>
            <a class="ub-entry" href="#/transfer"><span class="ic">${svg('net')}</span><b>Windows → 虚拟机无损摆渡</b><small>上传到主机/虚拟机收件箱，SHA-256 端到端校验一致才算完成</small></a>
            <button type="button" class="ub-entry" id="ub-go-files"><span class="ic">${svg('folder')}</span><b>进入 Ubuntu 全盘文件</b><small>从 / 根目录开始看整个 Ubuntu；可编辑、移动、复制、强警告删除</small></button>
            <a class="ub-entry" href="#/services"><span class="ic">${svg('layers')}</span><b>全部 systemd 服务</b><small>更细的服务状态、日志与启停</small></a>
          </div>
        </section>
      </div>
    </div>`;

    bindNodeSelect($('#ub-node', el));
    $('#ub-refresh', el).addEventListener('click', () => refreshPage());
    $('#ub-go-files', el).addEventListener('click', () => jumpFiles('/'));
    el.addEventListener('click', async (e) => {
      const j = e.target.closest('[data-jump]'); if (j) { jumpFiles(j.dataset.jump); return; }
      const rj = e.target.closest('[data-root-jump]'); if (rj) { try { sessionStorage.setItem('xy_files_jump', JSON.stringify({ root: rj.dataset.rootJump, path: '' })); } catch (_) {} location.hash = '#/files'; return; }
      const ab = e.target.closest('[data-app-act]'); if (!ab) return;
      const unit = ab.dataset.unit, action = ab.dataset.appAct;
      const actionLabel = { start: '启动', stop: '停止', restart: '重启' }[action] || action;
      if (action === 'stop') {
        const ok = await confirmBox('停止应用服务', `确定停止应用服务 <code>${esc(unit)}</code> 吗？停止后它对应的网站或功能会暂时打不开，可以随时重新启动。`, { danger: true, okText: '停止服务' });
        if (!ok) return;
      }
      ab.setAttribute('aria-busy', '1'); ab.disabled = true;
      try {
        const r = await api('/apps/action', { method: 'POST', body: { unit, action } });
        toast(r.message || `已执行：${actionLabel} ${unit}`, r.ok ? 'ok' : 'err', 4500);
        if (r.ok) setTimeout(() => refreshPage(), 350);
        else if (r.output) openModal({ title: `${actionLabel}失败 · ${unit}`, wide: true, html: `<div class="note warn">${ic('alert')}<div>${esc(r.message || '')}</div></div><pre class="pre mt12" style="max-height:280px">${esc(r.output)}</pre>`, footer: [{ label: '知道了', cls: 'btn-primary' }] });
      } catch (er) { toast(er.message || `${actionLabel}失败`, 'err', 5000); ab.disabled = false; }
      finally { ab.removeAttribute('aria-busy'); }
    });
  };
})();