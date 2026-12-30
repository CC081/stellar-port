/* 星港中枢 · 数据互通（星桥摆渡）页面 */
(function () {
  'use strict';
  const X = window.XY;
  const PAGES = window.XY_PAGES || (window.XY_PAGES = {});
  const { $, $$, esc, svg, ic, api, toast, openModal, confirmBox, copyText, fmtBytes, fmtTime } = X;

  function stat(i, iconName, k, vHtml, s) {
    return `<div class="stat" style="--i:${i}"><div class="k"><span>${esc(k)}</span>${ic(iconName)}</div><div class="v">${vHtml}</div>${s ? `<div class="s">${esc(s)}</div>` : ''}</div>`;
  }
  function reloadPage() { window.dispatchEvent(new HashChangeEvent('hashchange')); }

  // ---------- 浏览器端增量 SHA-256（HTTP 局域网也能用；用于上传前源文件校验） ----------
  const K256 = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const rotr = (x, n) => ((x >>> n) | (x << (32 - n))) >>> 0;
  function shaNew() {
    return { h: new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]), buf: new Uint8Array(64), len: 0, total: 0 };
  }
  function shaBlock(st, b, off) {
    const w = new Uint32Array(64);
    for (let i = 0; i < 16; i++) { const j = off + i * 4; w[i] = ((b[j] << 24) | (b[j + 1] << 16) | (b[j + 2] << 8) | b[j + 3]) >>> 0; }
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15], y = w[i - 2];
      const s0 = (rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3)) >>> 0;
      const s1 = (rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    const h = st.h;
    let a = h[0], b1 = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (let i = 0; i < 64; i++) {
      const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const t1 = (hh + S1 + ch + K256[i] + w[i]) >>> 0;
      const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b1) ^ (a & c) ^ (b1 & c)) >>> 0;
      const t2 = (S0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b1; b1 = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b1) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }
  function shaUpdate(st, data) {
    let off = 0;
    st.total += data.length;
    if (st.len > 0) {
      const need = 64 - st.len, take = Math.min(need, data.length);
      st.buf.set(data.subarray(0, take), st.len); st.len += take; off += take;
      if (st.len === 64) { shaBlock(st, st.buf, 0); st.len = 0; }
    }
    for (; off + 64 <= data.length; off += 64) shaBlock(st, data, off);
    if (off < data.length) { st.buf.set(data.subarray(off), 0); st.len = data.length - off; }
  }
  function shaFinal(st) {
    const total = st.total;
    const padLen = st.len < 56 ? 56 - st.len : 120 - st.len;
    const tail = new Uint8Array(padLen + 8);
    tail[0] = 0x80;
    const bits = total * 8;
    const hi = Math.floor(bits / 0x100000000) >>> 0, lo = bits >>> 0;
    tail[padLen] = hi >>> 24; tail[padLen + 1] = (hi >>> 16) & 255; tail[padLen + 2] = (hi >>> 8) & 255; tail[padLen + 3] = hi & 255;
    tail[padLen + 4] = lo >>> 24; tail[padLen + 5] = (lo >>> 16) & 255; tail[padLen + 6] = (lo >>> 8) & 255; tail[padLen + 7] = lo & 255;
    shaUpdate(st, tail);
    return Array.from(st.h).map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
  }
  async function sha256File(file, onProgress) {
    const st = shaNew(), CH = 4 * 1024 * 1024;
    for (let off = 0; off < file.size; off += CH) {
      const buf = await file.slice(off, off + CH).arrayBuffer();
      shaUpdate(st, new Uint8Array(buf));
      if (onProgress) onProgress(Math.min(1, (off + CH) / Math.max(1, file.size)));
      await new Promise(r => setTimeout(r, 0));
    }
    return shaFinal(st);
  }
  async function sha256ArrayBuffer(buf) {
    const st = shaNew(); shaUpdate(st, new Uint8Array(buf)); return shaFinal(st);
  }
  window.XY_SHA256 = { file: sha256File, buffer: sha256ArrayBuffer };
  function outModal(title, r, fallback) {
    openModal({
      title,
      html: `<div class="note ${r && r.ok === false ? 'warn' : 'info'}">${ic(r && r.ok === false ? 'alert' : 'check')}<div>${esc((r && (r.message || r.error)) || fallback || '完成')}</div></div>${r && r.output ? `<pre class="pre mt12" style="max-height:280px">${esc(r.output)}</pre>` : ''}`,
      footer: [{ label: '知道了', cls: 'btn-primary' }],
    });
  }

  // =====================================================================
  // 数据互通 · 星桥摆渡
  // =====================================================================
  PAGES.transfer = async function (el) {
    const d = await api('/transfer');
    const nodes = d.nodes || [];
    if (!nodes.some(n => n.local)) nodes.unshift({ id: 'local', name: '本机（零号星港）', local: true, online: true });
    const localNode = nodes.find(n => n.local) || nodes[0];
    const maxFile = Number(d.maxFile || 200 * 1024 * 1024);
    let srcId = localNode.id;
    let dstId = (nodes.find(n => n.id !== srcId) || localNode).id;
    let srcFiles = [], dstFiles = [], srcErr = '', dstErr = '', selected = '';
    let listSeq = 0;

    const nodeOpts = (sel) => nodes.map(n => {
      const ip = (n.ips && n.ips.find(x => !/^127\./.test(x))) || n.host || n.hostname || '';
      const tag = n.local ? '主控服务器' : (n.online ? '在线' : (n.hasPanel === false ? '未配置面板地址' : '离线'));
      return `<option value="${esc(n.id)}" ${n.id === sel ? 'selected' : ''}>${esc(n.name)} · ${esc(tag)}${ip ? ' · ' + esc(ip) : ''}</option>`;
    }).join('');
    const nodeName = (id) => { const n = nodes.find(x => x.id === id); return n ? n.name : id; };
    const nodeOf = (id) => nodes.find(x => x.id === id) || localNode;
    const onlineCount = nodes.filter(n => n.online || n.local).length;

    el.innerHTML = `<div class="stack tr-page">
      <section class="tr-hero">
        <div class="tr-hero-copy">
          <div class="hero-eyebrow"><span class="live-dot"></span>STAR BRIDGE // 数据互通</div>
          <h2>Windows ↔ 主机 / 虚拟机：SHA-256 校验的无损文件摆渡</h2>
          <p>把你这台 Windows 电脑的文件上传到主机或虚拟机，或把节点 A 收件箱里的文件经中枢送到节点 B。每传一次都计算 <b>SHA-256</b>：发送端、中转端、接收端三方比对一致才算「已校验无损」，不一致立即报错中止。文件只保存在各节点的<code>收件箱</code>，不会覆盖系统文件。</p>
        </div>
        <div class="tr-hero-stats">
          <div><b>${nodes.length}</b><small>可选中节点</small></div>
          <div><b>${onlineCount}</b><small>在线</small></div>
          <div><b>${esc(fmtBytes(maxFile))}</b><small>单文件上限</small></div>
        </div>
      </section>

      <div class="note info-note">${ic('info')}<div><b>收件箱位置：</b><code>${esc(d.inboxDir || '/opt/xy-panel/data/transfer/inbox')}</code>。上传 = 从你打开浏览器的 Windows 电脑无损传到所选节点；摆渡 = 从节点 A 的收件箱经中枢转到节点 B 的收件箱。远程节点需要已经接入、在线，并且双方面板网络互通（局域网或 Tailscale）；<b>SHA-256 一致</b>才显示校验通过，否则会报错提示重传。</div></div>

      <section class="card tr-upload" id="tr-upload-card">
        <div class="card-h"><h2>${ic('upload')}上传文件到节点收件箱（Windows → 主机 / 虚拟机）</h2><span class="more">单文件上限 ${esc(fmtBytes(maxFile))}</span></div>
        <div class="tr-upload-row">
          <div class="field"><label>目标节点</label><select class="input" id="tr-up-node">${nodeOpts(srcId)}</select></div>
          <div class="field tr-file-field"><label>选择要上传的文件（也可以直接拖进来）</label><input type="file" id="tr-up-file"></div>
          <button type="button" class="btn btn-primary" id="tr-up-btn">${ic('upload')}上传到收件箱</button>
        </div>
        <div class="tr-drop-zone" id="tr-drop-zone">${ic('upload')}<span>把文件拖到这个上传框里也可以：松手后自动选中，再点右侧「上传到收件箱」</span></div>
        <div class="tr-picked small" id="tr-up-picked" hidden></div>
        <div class="field-hint">上传的是你正在使用的 Windows 电脑上的文件。浏览器会先算一遍 SHA-256，面板转发到目标节点后再由目标节点复核；一致才算无损成功。</div>
        <div class="small muted" id="tr-up-state"></div>
      </section>

      ${nodes.length < 2 ? `<div class="note warn">${ic('info')}<div>现在只有一台节点。要测试摆渡或者同步到另一台服务器，请先到「我的设备 → 一键连接新设备」，把虚拟机或另一台服务器接进来。</div></div>` : ''}

      <section class="tr-relay card">
        <div class="card-h"><h2>${ic('net')}双向摆渡：选中文件 → 传到另一台服务器</h2><span class="more">先拉取 → 再推送，经本中枢中转</span></div>
        <div class="tr-relay-grid">
          <div class="tr-pane">
            <div class="tr-pane-head"><span class="tr-pane-title">起点 · 文件所在节点</span><select class="input" id="tr-src-node">${nodeOpts(srcId)}</select><button type="button" class="btn btn-xs btn-ghost" id="tr-src-refresh">${ic('refresh')}刷新</button></div>
            <div class="tr-list" id="tr-src-list"></div>
          </div>
          <div class="tr-mid">
            <div class="tr-selected" id="tr-selected"></div>
            <button type="button" class="btn btn-primary tr-relay-btn" id="tr-relay-btn" ${(nodes.length < 2) ? 'disabled' : ''}>${ic('net')}通过中枢传送到终点</button>
            <small class="muted">左侧点选一个文件，再点这里</small>
          </div>
          <div class="tr-pane">
            <div class="tr-pane-head"><span class="tr-pane-title">终点 · 要送到的节点</span><select class="input" id="tr-dst-node">${nodeOpts(dstId)}</select><button type="button" class="btn btn-xs btn-ghost" id="tr-dst-refresh">${ic('refresh')}刷新</button></div>
            <div class="tr-list" id="tr-dst-list"></div>
          </div>
        </div>
      </section>

      <section class="card tr-migrate-card" id="tr-migrate">
        <div class="card-h"><h2>${ic('orbit')}整站迁移 A → B（文件 + 端口 + 访问网关/隧道）</h2><span class="more">先检查方案，再确认迁移</span></div>
        <p class="small muted">把节点 A 上能整站搬运的静态网站（Nginx 静态目录、ZIP 部署的静态站点/已构建前端）完整搬到节点 B：自动打包、SHA-256 校验、解压启动，分配独立内部端口（18000–18999），并在主面板登记访问网关（目标是虚拟机时自动同步 SSH 隧道），直接给出新访问网址。<b>不会删除 A 上的原网站</b>，确认新站正常后再自行决定旧站去留。</p>
        <div class="tr-mig-grid">
          <div class="field"><label for="tr-mig-from">① 源节点 A（要搬走的网站在哪）</label><select class="input" id="tr-mig-from"></select></div>
          <div class="field"><label for="tr-mig-site">② 选择 A 上的网站</label><select class="input" id="tr-mig-site"></select></div>
          <div class="field"><label for="tr-mig-to">③ 目标节点 B（要搬到哪里）</label><select class="input" id="tr-mig-to"></select></div>
          <div class="field"><label for="tr-mig-name">迁移后的站点名称（可修改）</label><input class="input" id="tr-mig-name" maxlength="60" placeholder="例如：官网-整站迁移"></div>
        </div>
        <div class="tr-mig-actions">
          <button type="button" class="btn" id="tr-mig-check">${ic('search')}第一步：检查并生成迁移方案</button>
          <button type="button" class="btn btn-primary" id="tr-mig-run" disabled>${ic('orbit')}第二步：开始整站迁移到 B</button>
        </div>
        <div id="tr-mig-report"></div>
        <div class="tr-mig-list-head"><h3>${ic('layers')}已迁移的站点</h3><button type="button" class="btn btn-xs btn-ghost" id="tr-mig-refresh">${ic('refresh')}刷新</button></div>
        <div id="tr-mig-list"><div class="loading"><span class="spinner"></span>读取已迁移站点…</div></div>
      </section>

      <section class="card tr-help">
        <div class="card-h"><h2>${ic('info')}数据互通怎么用？</h2></div>
        <ul class="guide-ul">
          <li><b>无损校验：</b>上传时浏览器先算 SHA-256，目标节点落盘后再算一遍并回传，中枢确认一致才提示成功；任意一端不一致会直接报错，不会悄悄留下坏文件。</li>
          <li><b>第一步 · 上传：</b>在上面选目标节点（Windows → 虚拟机就选虚拟机节点）、点「选择文件」或直接把文件拖进上传框，再点「上传到收件箱」。</li>
          <li><b>整站迁移 A → B：</b>选源节点 A 的网站 → 选目标节点 B → 点「检查并生成迁移方案」；通过后再点「开始整站迁移」。只自动搬运纯静态网站（含 ZIP 部署的静态站）；反向代理/Django/数据库等动态站会明确说明原因，不会乱搬；迁移完成后删除需输入「删除」且不可恢复。</li>
          <li><b>第二步 · 摆渡：</b>左边选源节点（文件在这里），点选文件；右边选目标节点；点中间「通过中枢传送到终点」，中枢会先拉取再推送到目标的收件箱。</li>
          <li><b>小缘总管怎么同步：</b>先在源服务器「本地总览 → 立即完整备份」，到「文件 → 备份目录」找到备份包；在本页把源节点选为那台服务器，如果收件箱里没有备份，先在源服务器把备份复制/上传到收件箱；再摆渡到另一台节点的收件箱，最后到目标服务器的「文件」页解压恢复。</li>
          <li><b>下载 / 删除：</b>文件行上的「下载」会保存到当前浏览器电脑；「删除」只删收件箱里的这个文件，不能恢复。</li>
          <li><b>注意：</b>这是手动文件摆渡，不是数据库实时同步；两边同时改同一个数据库仍需你自己避免冲突。</li>
        </ul>
      </section>
    </div>`;

    const srcListEl = $('#tr-src-list', el), dstListEl = $('#tr-dst-list', el);
    const selEl = $('#tr-selected', el), relayBtn = $('#tr-relay-btn', el);

    function fileRowHtml(f, nodeId) {
      const isSel = nodeId === srcId && f.name === selected;
      const dl = '/api/transfer/download?nodeId=' + encodeURIComponent(nodeId) + '&name=' + encodeURIComponent(f.name);
      return `<div class="tr-file ${isSel ? 'selected' : ''}" data-name="${esc(f.name)}" data-node="${esc(nodeId)}" ${nodeId === srcId ? 'role="button" tabindex="0"' : ''}>
        <div class="tr-file-main">
          <span class="tr-file-ico">${ic('file')}</span>
          <div class="tr-file-info"><b title="${esc(f.name)}">${esc(f.name)}</b><small>${esc(fmtBytes(f.size))} · ${esc(fmtTime(f.mtime))}${f.from ? ' · 来自 ' + esc(f.from) : ''}${f.sha256 ? ` · <span class="tag ${f.hashVerified ? 'tag-hash-ok' : 'tag-hash'}" title="SHA-256：${esc(f.sha256)}">${f.hashVerified ? 'SHA-256 已校验无损' : 'SHA-256 已记录'} ${esc(f.sha256.slice(0, 10))}…</span>` : ''}</small></div>
        </div>
        <div class="tr-file-acts">
          ${nodeId === srcId ? `<span class="tr-pick">${isSel ? '已选中' : '点选'}</span>` : ''}
          <a class="btn btn-xs btn-ghost" href="${dl}" target="_blank" rel="noopener" title="下载到当前电脑">${ic('download')}下载</a>
          <button type="button" class="btn btn-xs btn-ghost tr-del" title="删除收件箱里的该文件">${ic('trash')}删除</button>
        </div>
      </div>`;
    }
    function renderLists() {
      if (srcErr) srcListEl.innerHTML = `<div class="note warn">${ic('alert')}<div>${esc(srcErr)}</div></div>`;
      else if (!srcFiles.length) srcListEl.innerHTML = '<div class="empty small">收件箱是空的。可以在上面上传文件，或先把另一台服务器的文件摆渡过来。</div>';
      else srcListEl.innerHTML = srcFiles.map(f => fileRowHtml(f, srcId)).join('');
      if (dstErr) dstListEl.innerHTML = `<div class="note warn">${ic('alert')}<div>${esc(dstErr)}</div></div>`;
      else if (!dstFiles.length) dstListEl.innerHTML = '<div class="empty small">这个节点的收件箱是空的；摆渡成功后文件会出现在这里。</div>';
      else dstListEl.innerHTML = dstFiles.map(f => fileRowHtml(f, dstId)).join('');
      selEl.innerHTML = selected ? `<span class="small muted">已选中文件</span><b class="mono">${esc(selected)}</b><span class="small muted">${esc(nodeName(srcId))} → ${esc(nodeName(dstId))}</span>` : '<span class="small muted">还没有选中文件：点左侧文件列表里的一行</span>';
      relayBtn.disabled = !(selected && nodes.length > 1 && srcId !== dstId && !srcErr && !dstErr);
    }
    async function loadFiles(which) {
      const seq = ++listSeq;
      if (which === 'src' || which === 'both') {
        srcErr = '';
        try { const r = await api('/transfer/files?nodeId=' + encodeURIComponent(srcId)); if (seq === listSeq || which === 'both') srcFiles = r.files || []; }
        catch (e) { srcErr = e.message || '读取文件列表失败'; srcFiles = []; }
      }
      if (which === 'dst' || which === 'both') {
        dstErr = '';
        try { const r = await api('/transfer/files?nodeId=' + encodeURIComponent(dstId)); if (seq === listSeq || which === 'both') dstFiles = r.files || []; }
        catch (e) { dstErr = e.message || '读取文件列表失败'; dstFiles = []; }
      }
      renderLists();
    }
    async function refreshBoth() {
      srcListEl.innerHTML = '<div class="loading"><span class="spinner"></span>读取收件箱…</div>';
      dstListEl.innerHTML = '<div class="loading"><span class="spinner"></span>读取收件箱…</div>';
      await loadFiles('both');
    }

    $('#tr-src-node', el).addEventListener('change', (e) => {
      srcId = e.target.value; selected = '';
      if (dstId === srcId) { const other = nodes.find(n => n.id !== srcId); if (other) { dstId = other.id; $('#tr-dst-node', el).value = dstId; } }
      renderLists(); loadFiles('both');
    });
    $('#tr-dst-node', el).addEventListener('change', (e) => {
      dstId = e.target.value;
      if (dstId === srcId) { const other = nodes.find(n => n.id !== dstId); if (other) { srcId = other.id; $('#tr-src-node', el).value = srcId; selected = ''; } }
      renderLists(); loadFiles('both');
    });
    $('#tr-src-refresh', el).addEventListener('click', () => loadFiles('src'));
    $('#tr-dst-refresh', el).addEventListener('click', () => loadFiles('dst'));

    srcListEl.addEventListener('click', async (e) => {
      const row = e.target.closest('.tr-file'); if (!row) return;
      const name = row.dataset.name;
      if (e.target.closest('.tr-del')) {
        const ok = await confirmBox('删除收件箱文件', `确定删除 <b>${esc(nodeName(srcId))}</b> 收件箱里的 <code>${esc(name)}</code> 吗？删除后无法恢复。`, { danger: true, okText: '删除' });
        if (!ok) return;
        try { const r = await api('/transfer/delete', { method: 'POST', body: { nodeId: srcId, name } }); toast(r.message || '已删除', 'ok'); if (selected === name) selected = ''; loadFiles('src'); }
        catch (er) { toast(er.message || '删除失败', 'err'); }
        return;
      }
      if (e.target.closest('a')) return;
      selected = (selected === name) ? '' : name;
      renderLists();
    });
    dstListEl.addEventListener('click', async (e) => {
      const row = e.target.closest('.tr-file'); if (!row) return;
      const name = row.dataset.name;
      if (e.target.closest('.tr-del')) {
        const ok = await confirmBox('删除收件箱文件', `确定删除 <b>${esc(nodeName(dstId))}</b> 收件箱里的 <code>${esc(name)}</code> 吗？删除后无法恢复。`, { danger: true, okText: '删除' });
        if (!ok) return;
        try { const r = await api('/transfer/delete', { method: 'POST', body: { nodeId: dstId, name } }); toast(r.message || '已删除', 'ok'); loadFiles('dst'); }
        catch (er) { toast(er.message || '删除失败', 'err'); }
        return;
      }
      if (e.target.closest('a')) return;
      selected = (selected === name) ? '' : name;
      renderLists();
    });

    relayBtn.addEventListener('click', async () => {
      if (!selected) { toast('请先在左侧点选要传送的文件', 'err'); return; }
      if (srcId === dstId) { toast('起点和终点不能是同一个节点', 'err'); return; }
      const ok = await confirmBox('通过中枢摆渡文件', `确定把 <code>${esc(selected)}</code> 从 <b>${esc(nodeName(srcId))}</b> 的收件箱，经中枢传到 <b>${esc(nodeName(dstId))}</b> 的收件箱吗？<br>如果文件较大，请耐心等待，期间不要关闭页面。`, { okText: '开始传送' });
      if (!ok) return;
      relayBtn.setAttribute('aria-busy', '1'); relayBtn.disabled = true;
      try {
        const r = await api('/transfer/relay', { method: 'POST', body: { fromNodeId: srcId, toNodeId: dstId, name: selected } });
        toast(r.message || '摆渡完成', 'ok', 4200);
        selected = '';
        await loadFiles('both');
      } catch (e) { toast(e.message || '摆渡失败', 'err', 5000); }
      finally { relayBtn.removeAttribute('aria-busy'); renderLists(); }
    });

    const upNode = $('#tr-up-node', el), upFile = $('#tr-up-file', el), upBtn = $('#tr-up-btn', el), upState = $('#tr-up-state', el);
    const upCard = $('#tr-upload-card', el), upZone = $('#tr-drop-zone', el), upPicked = $('#tr-up-picked', el);
    let droppedFile = null;
    upNode.value = srcId;
    function showPicked(f) {
      if (!upPicked) return;
      if (!f) { upPicked.hidden = true; upPicked.innerHTML = ''; return; }
      upPicked.hidden = false;
      upPicked.innerHTML = `${ic('check')}已选中：<b>${esc(f.name)}</b>（${esc(fmtBytes(f.size))}）${droppedFile ? ' · 来自拖拽' : ''}，点右侧「上传到收件箱」即可开始上传。`;
    }
    upFile.addEventListener('change', () => {
      droppedFile = null;
      const f = upFile.files && upFile.files[0];
      showPicked(f || null);
    });
    // v4.7.0：整个上传卡片都可以拖入文件，和「选择文件」并存
    if (upCard) {
      let dragDepth = 0;
      const hasFiles = (e) => !!(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'));
      upCard.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.stopPropagation(); dragDepth++; upCard.classList.add('dragover'); });
      upCard.addEventListener('dragover', (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; upCard.classList.add('dragover'); });
      upCard.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.stopPropagation(); dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth || !upCard.contains(e.relatedTarget)) { dragDepth = 0; upCard.classList.remove('dragover'); } });
      upCard.addEventListener('drop', (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault(); e.stopPropagation(); dragDepth = 0; upCard.classList.remove('dragover');
        const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (!f) { toast('没有读取到拖入的文件，请重试或点「选择文件」', 'err'); return; }
        if (f.size > maxFile) { toast(`文件 ${fmtBytes(f.size)} 超过单文件上限 ${fmtBytes(maxFile)}`, 'err', 4600); return; }
        droppedFile = f;
        try { upFile.value = ''; } catch (_) {}
        showPicked(f);
        toast(`已选中拖入的文件：${f.name}（${fmtBytes(f.size)}），点「上传到收件箱」开始上传`, 'ok', 3600);
      });
    }
    upBtn.addEventListener('click', async () => {
      const f = droppedFile || (upFile.files && upFile.files[0]);
      if (!f) { toast('请先点「选择文件」选择文件，或把文件直接拖进上传框', 'err'); return; }
      if (f.size > maxFile) { toast(`文件 ${fmtBytes(f.size)} 超过单文件上限 ${fmtBytes(maxFile)}`, 'err', 4200); return; }
      const target = upNode.value;
      upBtn.setAttribute('aria-busy', '1'); upBtn.disabled = true;
      const old = upBtn.innerHTML; upBtn.innerHTML = `${ic('upload')}正在上传…`;
      upState.textContent = `正在计算源文件 SHA-256（${f.name} · ${fmtBytes(f.size)}）…`;
      let digest = '';
      try {
        digest = window.XY_SHA256 ? await window.XY_SHA256.file(f, (p) => { upState.textContent = `正在计算源文件 SHA-256… ${Math.round(p * 100)}%`; }) : '';
        upState.textContent = `SHA-256 已算出：${digest.slice(0, 16)}…，正在发送到「${nodeName(target)}」并等待目标节点复核…`;
        const headers = { 'X-XY': '1', 'Content-Type': 'application/octet-stream' };
        if (digest) headers['X-Content-Sha256'] = digest;
        const res = await fetch('/api/transfer/upload?nodeId=' + encodeURIComponent(target) + '&name=' + encodeURIComponent(f.name), {
          method: 'POST', credentials: 'same-origin', headers, body: f,
        });
        let j = {}; try { j = await res.json(); } catch (_) {}
        if (!res.ok || j.ok === false) throw new Error(j.error || j.message || ('上传失败（HTTP ' + res.status + '）'));
        const verified = !!j.hashVerified || !!j.sha256;
        const okMsg = j.message || '上传成功';
        const okVerified = verified || /SHA-256/i.test(okMsg);
        toast(okMsg + (okVerified && !/SHA-256/i.test(okMsg) ? '（SHA-256 已校验一致）' : ''), 'ok', 4200);
        upFile.value = ''; droppedFile = null; upState.textContent = ''; showPicked(null);
        if (target === srcId) loadFiles('src');
        if (target === dstId) loadFiles('dst');
        if (target !== srcId && target !== dstId) loadFiles('src');
      } catch (e) { upState.textContent = ''; toast(e.message || '上传失败，请检查节点是否在线', 'err', 5000); }
      finally { upBtn.removeAttribute('aria-busy'); upBtn.disabled = false; upBtn.innerHTML = old; }
    });

    // =====================================================================
    // 整站迁移 A → B（v4.7.0）
    // =====================================================================
    const migFrom = $('#tr-mig-from', el), migSite = $('#tr-mig-site', el), migTo = $('#tr-mig-to', el), migName = $('#tr-mig-name', el);
    const migCheckBtn = $('#tr-mig-check', el), migRunBtn = $('#tr-mig-run', el), migReport = $('#tr-mig-report', el), migList = $('#tr-mig-list', el);
    let migNodes = [];
    let migPlan = null;
    let migBusy = false;

    function migNodeName(id) { const n = migNodes.find(x => x.nodeId === id); return n ? n.nodeName : id; }
    function migStepsHtml(steps) {
      return `<div class="ob-result-steps pkg-steps-live">${(steps || []).map(s => `<div class="ob-step ${s.ok ? 'ok' : 'bad'}"><span class="ic">${svg(s.ok ? 'check' : 'x')}</span><div><b>${esc(s.label)}</b><span>${esc(s.detail || '')}${s.ms ? ' · 用时 ' + (s.ms >= 1000 ? (s.ms / 1000).toFixed(1) + ' 秒' : s.ms + ' 毫秒') : ''}</span></div></div>`).join('')}</div>`;
    }
    function migResetPlan(msg) {
      migPlan = null;
      if (migRunBtn) migRunBtn.disabled = true;
      if (migReport && msg !== false) migReport.innerHTML = msg || '';
    }
    function refreshMigSites() {
      if (!migSite) return;
      const node = migNodes.find(x => x.nodeId === migFrom.value);
      const list = (node && node.sites) || [];
      if (!node || !node.online) {
        migSite.innerHTML = `<option value="">${node && node.error ? '读取失败：' + esc(node.error) : '这个节点当前离线或无法读取'}</option>`;
        migSite.disabled = true;
        migResetPlan(false);
        return;
      }
      migSite.disabled = !list.length;
      migSite.innerHTML = list.length ? list.map(s => `<option value="${esc(s.key)}">${s.supported ? '✓ 可迁移' : '✕ 不可自动迁移'} · ${esc(s.name)} · ${esc(s.typeLabel || s.kind || '')}${s.port ? ' · 端口 ' + esc(String(s.port)) : ''}</option>`).join('') : '<option value="">没有识别到这个节点上的网站</option>';
      migResetPlan(false);
    }
    function refreshMigTo(prefer) {
      if (!migTo) return;
      const fromId = migFrom.value;
      const prev = prefer || migTo.value;
      const opts = migNodes.filter(n => n.nodeId !== fromId);
      migTo.innerHTML = opts.length ? opts.map(n => `<option value="${esc(n.nodeId)}">${esc(n.nodeName)}${n.local ? ' · 主控' : ''} · ${n.online ? '在线' : '离线/读取失败'}</option>`).join('') : '<option value="">没有其他节点可选</option>';
      const keep = opts.find(n => n.nodeId === prev);
      if (keep) migTo.value = keep.nodeId;
      else { const firstOnline = opts.find(n => n.online) || opts[0]; if (firstOnline) migTo.value = firstOnline.nodeId; }
      migResetPlan(false);
    }
    async function loadMigOptions() {
      if (!migFrom) return;
      try {
        const r = await api('/sitemigrate/options');
        migNodes = r.nodes || [];
      } catch (e) {
        migReport.innerHTML = `<div class="note danger">${ic('alert')}<div><b>读取节点与网站列表失败：</b>${esc(e.message || '未知错误')}</div></div>`;
        return;
      }
      const prevFrom = migFrom.value || localNode.id;
      migFrom.innerHTML = migNodes.map(n => `<option value="${esc(n.nodeId)}">${esc(n.nodeName)}${n.local ? ' · 主控' : ''} · ${n.online ? '在线' : '离线/读取失败'}</option>`).join('');
      migFrom.value = migNodes.some(n => n.nodeId === prevFrom) ? prevFrom : ((migNodes.find(n => n.online) || migNodes[0] || {}).nodeId || 'local');
      refreshMigSites();
      refreshMigTo(migTo.value || dstId);
    }
    function renderMigPlan(r, toNodeId) {
      if (!migReport) return;
      const s = r.source || {};
      if (!r.supported) {
        migRunBtn.disabled = true;
        migReport.innerHTML = `<div class="tr-mig-report-box is-bad">
          <div class="pkg-report-head"><div><span class="tag tag-bad">✕ 暂不支持自动整站迁移</span> <span class="tag">${esc(s.typeLabel || s.kind || '')}</span></div><div class="small muted mono">${esc(s.name || '')}${s.port ? ' · 端口 ' + esc(String(s.port)) : ''}</div></div>
          <div class="note danger pkg-reason">${ic('alert')}<div><b>原因：</b>${esc(r.reason || '该网站暂不支持自动迁移')}</div></div>
          ${(r.warnings || []).length ? `<div class="pkg-warn"><b>${ic('info')}说明</b><ul>${r.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
          <div class="small muted mt8">可以换一个纯静态网站试试；动态网站请到「ZIP 包 · 一键部署」重新上传原 ZIP 包到目标节点，或手动处理数据库与后端。</div>
        </div>`;
        return;
      }
      const st = r.stats || {};
      const warns = r.warnings || [];
      migRunBtn.disabled = false;
      migReport.innerHTML = `<div class="tr-mig-report-box">
        <div class="pkg-report-head"><div><span class="tag tag-ok">✓ 检查通过，可以整站迁移</span> <span class="tag">${esc(s.typeLabel || '')}</span>${s.status === 'offline' ? ' <span class="tag tag-warn">源站当前离线</span>' : ''}</div><div class="small muted mono">${esc(s.name || '')}${s.root ? ' · ' + esc(s.root) : ''}</div></div>
        <div class="tr-mig-stats">
          <div><b>${esc(fmtBytes(st.bytes || 0))}</b><small>${esc(String(st.files || 0))} 个文件（未压缩）</small></div>
          <div><b>${esc(String(st.archiveMB || 120))}MB</b><small>迁移包上限</small></div>
          <div><b>18000–18999</b><small>目标节点内部端口段</small></div>
          <div><b>${esc(migNodeName(toNodeId))}</b><small>目标节点 B</small></div>
        </div>
        <div class="pkg-two"><div class="pkg-col"><b class="pkg-mini-h">${ic('layers')}迁移方案（逐步执行）</b><ol class="pkg-plan">${(r.plan || []).map(x => `<li>${esc(x)}</li>`).join('')}</ol></div>
        <div class="pkg-col"><b class="pkg-mini-h">${ic('info')}注意事项</b><ul class="pkg-warn-list">${warns.length ? warns.map(w => `<li>${esc(w)}</li>`).join('') : '<li>没有发现额外风险；迁移不会删除源节点 A 的原网站。</li>'}<li>迁移完成会在 B 上生成新的端口和新访问网址，原 A 上的网站保持不动。</li></ul></div></div>
      </div>`;
    }
    function renderMigResult(r) {
      if (!migReport) return;
      const g = r.gateway || null;
      const url = g && g.localUrl ? g.localUrl : '';
      migRunBtn.disabled = true;
      migReport.innerHTML = `<div class="tr-mig-report-box">
        <div class="pkg-report-head"><div><span class="tag ${r.ok ? 'tag-ok' : 'tag-bad'}">${r.ok ? '✓ 整站迁移完成' : '✕ 整站迁移失败'}</span> <span class="tag">${r.ok ? '目标：' + esc(r.toNodeName || '') : '未完成'}</span></div><div class="small muted mono">${r.ok ? esc(r.name || '') + ' · 内部端口 ' + esc(String(r.port || '')) : ''}</div></div>
        ${r.ok ? `<div class="note">${ic('check')}<div><b>${esc(r.fromNodeName || '')} → ${esc(r.toNodeName || '')}：</b>${esc(r.message || '迁移完成')}${r.durationMs ? '（总耗时 ' + esc((r.durationMs / 1000).toFixed(1)) + ' 秒）' : ''}</div></div>
          ${url ? `<div class="pkg-url-box"><div class="small muted">新访问地址（已注册访问网关${r.toNodeId !== 'local' ? '并同步虚拟机隧道' : ''}，局域网 / Tailscale 可打开）</div><div class="copy-row"><code class="code" id="tr-mig-url">${esc(url)}</code><button type="button" class="btn btn-sm" id="tr-mig-copy">${ic('copy')}复制</button><a class="btn btn-primary btn-sm" href="${esc(url)}" target="_blank" rel="noopener">${ic('globe')}打开新站</a></div>${g.publicUrl ? `<div class="small muted mt8">公网地址：${esc(g.publicUrl)}</div>` : ''}</div>` : `<div class="note warn">${ic('alert')}<div><b>站点已在目标节点启动（内部端口 ${esc(String(r.port || ''))}），但接入访问网关失败：</b>${esc(r.gwError || '未知原因')}。可到「访问与部署」页手动部署该端口，或删除迁移后重试。</div></div>`}
          <div class="small muted">文件 ${esc(String(r.files || 0))} 个 · ${esc(fmtBytes(r.totalBytes || 0))} → 迁移包 ${esc(fmtBytes(r.archiveBytes || 0))} · SHA-256 ${esc(String(r.sha256 || '').slice(0, 16))}…</div>`
        : `<div class="note danger">${ic('alert')}<div><b>失败原因：</b>${esc(r.error || '未知错误')}</div></div>`}
        ${r.steps && r.steps.length ? `<div class="pkg-steps-title"><b>${ic('layers')}执行步骤</b></div>${migStepsHtml(r.steps)}` : ''}
        ${(r.warnings || []).length ? `<details class="pkg-details"><summary>注意事项（${r.warnings.length} 条）</summary><ul class="pkg-warn-list">${r.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul></details>` : ''}
        ${r.logs ? `<details class="pkg-details" open><summary>目标节点日志</summary><pre class="pkg-logs">${esc(r.logs)}</pre></details>` : ''}
      </div>`;
      const cp = $('#tr-mig-copy', migReport);
      if (cp) cp.addEventListener('click', async () => { try { await copyText(url); toast('已复制新站地址', 'ok'); } catch (_) { toast('复制失败，请手动选中复制', 'err'); } });
    }
    if (migFrom) migFrom.addEventListener('change', () => { refreshMigSites(); refreshMigTo(); });
    if (migSite) migSite.addEventListener('change', () => migResetPlan(''));
    if (migTo) migTo.addEventListener('change', () => migResetPlan(''));
    if (migCheckBtn) migCheckBtn.addEventListener('click', async () => {
      if (migBusy) return;
      const fromNodeId = migFrom.value, sourceKey = migSite.value, toNodeId = migTo.value;
      if (!fromNodeId || !sourceKey) { toast('请先选择源节点 A 和要迁移的网站', 'err'); return; }
      if (!toNodeId) { toast('请选择目标节点 B', 'err'); return; }
      if (fromNodeId === toNodeId) { toast('源节点 A 和目标节点 B 不能是同一台机器', 'err'); return; }
      migBusy = true; migRunBtn.disabled = true;
      const old = migCheckBtn.innerHTML; migCheckBtn.disabled = true; migCheckBtn.innerHTML = '<span class="spinner"></span>正在检查…';
      migReport.innerHTML = '<div class="loading"><span class="spinner"></span>正在检查源网站文件与可迁移性…</div>';
      try {
        const r = await api('/sitemigrate/analyze?fromNodeId=' + encodeURIComponent(fromNodeId) + '&sourceKey=' + encodeURIComponent(sourceKey));
        migPlan = { r, fromNodeId, sourceKey, toNodeId };
        if (r.supported && migName && (!migName.value.trim() || migName.dataset.auto === '1')) {
          migName.value = (r.source.name || '').slice(0, 50); migName.dataset.auto = '1';
        }
        renderMigPlan(r, toNodeId);
        if (!r.supported) toast('检查结果：这个网站暂不支持自动整站迁移', 'err', 3600);
      } catch (e) {
        migPlan = null; migRunBtn.disabled = true;
        migReport.innerHTML = `<div class="note danger">${ic('alert')}<div><b>检查失败：</b>${esc(e.message || '未知错误')}</div></div>`;
        toast('检查失败：' + (e.message || ''), 'err', 4800);
      } finally { migBusy = false; migCheckBtn.disabled = false; migCheckBtn.innerHTML = old; }
    });
    if (migRunBtn) migRunBtn.addEventListener('click', async () => {
      if (migBusy || !migPlan || !migPlan.r.supported) return;
      const { fromNodeId, sourceKey, toNodeId } = migPlan;
      if (fromNodeId === toNodeId) { toast('源节点 A 和目标节点 B 不能是同一台机器', 'err'); return; }
      const name = ((migName && migName.value) || migPlan.r.source.name || '').trim().slice(0, 60) || migPlan.r.source.name || '迁移站点';
      const ok = await confirmBox('开始整站迁移 A → B', `确定把 <b>${esc(migNodeName(fromNodeId))}</b> 上的 <b>${esc(migPlan.r.source.name || name)}</b> 整站迁移到 <b>${esc(migNodeName(toNodeId))}</b> 吗？<br><br>• 会在 B 上启动一个独立副本，分配新内部端口和新访问网址；<br>• <b>不会删除 A 上的原网站</b>；<br>• 迁移过程自动校验 SHA-256，期间请不要关闭页面。`, { okText: '开始迁移' });
      if (!ok) return;
      migBusy = true; migRunBtn.disabled = true; migCheckBtn.disabled = true;
      const old = migRunBtn.innerHTML; migRunBtn.innerHTML = '<span class="spinner"></span>正在整站迁移…';
      migReport.innerHTML = `<div class="pkg-running"><span class="spinner"></span><div><b>正在把「${esc(migPlan.r.source.name || name)}」整站迁移到「${esc(migNodeName(toNodeId))}」…</b><div class="small muted">正在打包 → 校验 SHA-256 → 推送到 B → 解压 → 分配端口并启动 → 注册访问网关/隧道。请耐心等待，不要关闭页面。</div></div></div>`;
      try {
        const r = await api('/sitemigrate/run', { method: 'POST', headers: { 'X-XY-Timeout': '295000' }, body: { fromNodeId, sourceKey, toNodeId, name } });
        migPlan = null;
        renderMigResult(r);
        toast(r.message || '整站迁移完成', 'ok', 5200);
        loadMigList();
      } catch (e) {
        const d = e.data || { ok: false, error: e.message || '迁移失败', steps: [] };
        if (!d.steps || !d.steps.length) d.steps = [{ key: 'error', label: '整站迁移中止', ok: false, detail: e.message || '迁移失败' }];
        renderMigResult(d);
        toast('整站迁移失败：' + (e.message || ''), 'err', 5600);
      } finally {
        migBusy = false; migCheckBtn.disabled = false; migRunBtn.innerHTML = old;
        if (migPlan && migPlan.r && migPlan.r.supported) migRunBtn.disabled = false;
      }
    });
    async function loadMigList() {
      if (!migList) return;
      try {
        const r = await api('/sitemigrate/all');
        const list = r.migrations || [];
        if (!list.length) {
          migList.innerHTML = `<div class="pkg-empty">${ic('box')}还没有整站迁移记录。选一个纯静态网站，点上方「检查并生成迁移方案」开始体验。</div>`;
          return;
        }
        migList.innerHTML = `<div class="tr-mig-rows">${list.map(m => {
          const g = m.gateway;
          const live = !!(m.active && m.listening);
          const url = g ? (g.activeUrl || g.localUrl || '') : '';
          return `<div class="tr-mig-row" data-mig-id="${esc(m.id)}" data-mig-node="${esc(m.nodeId)}">
            <div class="tr-mig-row-main">
              <div class="pkg-row-title"><span class="tag ${live ? 'tag-ok' : 'tag-bad'}">${live ? '运行中' : '未运行'}</span><b>${esc(m.name)}</b><span class="tag">${esc(m.sourceTypeLabel || m.kind || '静态站点')}</span><span class="tag">${esc(m.sourceNodeName || '')} → ${esc(m.nodeName || '')}</span>${m.port ? `<span class="tag">内部端口 ${esc(String(m.port))}</span>` : ''}</div>
              <div class="small muted">${esc(m.sourceSite || '')} · ${esc(String(m.fileCount || 0))} 个文件 / ${esc(fmtBytes(m.totalBytes || 0))} · ${esc(fmtTime(m.createdAt))}${m.sha256 ? ' · SHA-256 ' + esc(String(m.sha256).slice(0, 10)) + '…' : ''}</div>
              ${url ? `<div class="pkg-row-url"><a class="link mono" href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a>${g && g.publicUrl ? ` <span class="tag">公网 ${esc(g.publicUrl)}</span>` : ''}${g && g.gatewayPort ? ` <span class="small muted">网关端口 ${esc(String(g.gatewayPort))}</span>` : ''}</div>` : `<div class="small muted">未找到访问网关（可能已被手动移除）。</div>`}
            </div>
            <div class="pkg-row-actions">
              ${url ? `<a class="btn btn-primary btn-sm" href="${esc(url)}" target="_blank" rel="noopener">${ic('globe')}打开</a>` : ''}
              <button type="button" class="btn btn-sm" data-mig-logs="${esc(m.id)}">${ic('terminal')}日志</button>
              <button type="button" class="btn btn-danger btn-sm" data-mig-remove="${esc(m.id)}">${ic('trash')}删除</button>
            </div>
          </div>`;
        }).join('')}</div>`;
        migList._migs = list;
      } catch (e) {
        migList.innerHTML = `<div class="note warn">${ic('alert')}<div>读取已迁移站点失败：${esc(e.message || '未知错误')}</div></div>`;
      }
    }
    if (migList) migList.addEventListener('click', async (e) => {
      const list = migList._migs || [];
      const logBtn = e.target.closest('[data-mig-logs]'), delBtn = e.target.closest('[data-mig-remove]');
      if (logBtn) {
        const m = list.find(x => x.id === logBtn.dataset.migLogs); if (!m) return;
        const modal = openModal({ title: '迁移站点运行日志 · ' + m.name, wide: true, html: '<div class="loading"><span class="spinner"></span>正在读取 systemd 日志…</div>' });
        try {
          const r = await api('/sitemigrate/logs-all?nodeId=' + encodeURIComponent(m.nodeId) + '&id=' + encodeURIComponent(m.id));
          modal.bodyEl.innerHTML = `<div class="small muted mb8">节点：<b>${esc(m.nodeName || m.nodeId)}</b> · 服务：<span class="mono">${esc(r.unit || m.unit || '')}</span> · 状态：<b>${r.active ? '运行中' : '未运行'}</b> · 内部端口：<b>${esc(String(m.port || ''))}</b> · 最近 120 行</div><pre class="pkg-logs">${esc(r.logs || '（还没有日志输出）')}</pre>`;
        } catch (er) { modal.bodyEl.innerHTML = `<div class="note danger">${ic('alert')}<div>读取日志失败：${esc(er.message || '')}</div></div>`; }
        return;
      }
      if (delBtn) {
        const m = list.find(x => x.id === delBtn.dataset.migRemove); if (!m) return;
        openModal({
          title: '删除迁移站点 · 不可恢复', lock: true,
          html: `<div class="note danger">${ic('alert')}<div><b>危险操作：一旦删除，无法恢复！</b>
            <div class="mt8">即将永久删除迁移到 <b>${esc(m.nodeName || m.nodeId)}</b> 的站点 <b>「${esc(m.name)}」</b>（内部端口 ${esc(String(m.port || ''))}）：</div>
            <ul class="pkg-del-list">
              <li>停止并禁用 systemd 服务 <span class="mono">${esc(m.unit || '')}</span>，并删除服务单元文件；</li>
              <li>删除目标节点上的迁移站点目录（<span class="mono">data/sitemigrate/apps/${esc(m.id)}</span>）；</li>
              <li>删除主面板上为它登记的访问网关${m.nodeId !== 'local' ? '，并同步移除虚拟机隧道映射' : ''}；矩阵里的入口一并移除。</li>
              <li><b>只删除迁移到 B 的副本，不会影响源节点 A 上的原网站。</b></li>
            </ul>
            <div class="mt8"><b>删除后无法找回；需要先输入「删除」两个字确认。</b></div></div></div>
            <div class="field mt12"><label for="tr-mig-del-confirm">请输入「删除」两个字确认</label><input class="input mono" id="tr-mig-del-confirm" autocomplete="off" placeholder="删除"></div>`,
          footer: [
            { label: '取消', cls: 'btn-ghost' },
            { label: '永久删除', cls: 'btn-danger', onClick: async (btn) => {
              const inp = $('#tr-mig-del-confirm');
              if (!inp || inp.value.trim() !== '删除') { toast('请先输入「删除」两个字确认', 'err'); if (inp) { try { inp.focus(); } catch (_) {} } return false; }
              btn.disabled = true; btn.textContent = '正在删除…';
              try {
                const rr = await api('/sitemigrate/delete', { method: 'POST', body: { nodeId: m.nodeId, id: m.id, confirm: '删除' } });
                toast(rr.message || '已删除迁移站点', 'ok', 4200);
                X.invalidateAccess();
                loadMigList(); loadMigOptions();
                return true;
              } catch (er) {
                toast('删除失败：' + (er.message || ''), 'err', 5200);
                btn.disabled = false; btn.textContent = '永久删除'; return false;
              }
            } },
          ],
          onMount: (body) => { const inp = $('#tr-mig-del-confirm', body); if (inp) setTimeout(() => { try { inp.focus(); } catch (_) {} }, 60); },
        });
      }
    });
    if (migName) migName.addEventListener('input', () => { migName.dataset.auto = '0'; });
    const migRefreshBtn = $('#tr-mig-refresh', el);
    if (migRefreshBtn) migRefreshBtn.addEventListener('click', async () => { migList.innerHTML = '<div class="loading"><span class="spinner"></span>刷新已迁移站点…</div>'; await Promise.allSettled([loadMigOptions(), loadMigList()]); });

    renderLists();
    await Promise.allSettled([loadFiles('both'), loadMigOptions(), loadMigList()]);
  };
})();
