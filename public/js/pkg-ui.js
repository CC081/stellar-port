/* 星港中枢 · ZIP 包自动识别与一键部署 */
(function () {
  'use strict';
  const X = window.XY;
  const PAGES = window.XY_PAGES = window.XY_PAGES || {};
  const { $, $$, esc, svg, ic, api, apiUrl, toast, openModal, copyText, fmtBytes, fmtTime } = X;

  function nodeLabel(id) {
    const f = (X.state && X.state.fleet) || {};
    const n = (f.nodes || []).find(x => x.id === id) || (id === 'local' ? { name: '本机（主控服务器）' } : null);
    return n ? n.name : (id || 'local');
  }
  function nodeOptionsHtml(sel) {
    const nodes = ((X.state && X.state.fleet) || {}).nodes || [{ id: 'local', name: '本机（主控服务器）', kind: 'local' }];
    return nodes.map(n => `<option value="${esc(n.id)}" ${n.id === sel ? 'selected' : ''}>${esc(n.name)}${n.id === 'local' ? ' · 主控服务器' : (n.online ? ' · 在线' : ' · 离线')}</option>`).join('');
  }
  function stepRows(steps) {
    return `<div class="ob-result-steps pkg-steps-live">${(steps || []).map(s => `<div class="ob-step ${s.ok ? 'ok' : 'bad'}"><span class="ic">${svg(s.ok ? 'check' : 'x')}</span><div><b>${esc(s.label)}</b><span>${esc(s.detail || '')}${s.ms ? ' · 用时 ' + (s.ms >= 1000 ? (s.ms / 1000).toFixed(1) + ' 秒' : s.ms + ' 毫秒') : ''}</span></div></div>`).join('')}</div>`;
  }
  function envItems(env) {
    env = env || {};
    const node = env.node || {}, npm = env.npm || {}, py = env.python || {}, php = env.php || {}, unzip = env.unzip || {};
    const items = [
      { key: 'unzip', label: '解压 unzip', ok: !!unzip.installed, text: unzip.installed ? (unzip.version || '可用') : '未安装，部署时自动补装', install: 'unzip' },
      { key: 'systemd', label: 'systemd', ok: !!env.systemctl, text: env.systemctl ? '常驻服务可用' : '不可用，无法常驻部署', install: '' },
      { key: 'node', label: 'Node.js', ok: !!node.installed, text: node.installed ? (node.version || '可用') : '未安装，部署时自动补装', install: 'node' },
      { key: 'npm', label: 'npm', ok: !!npm.installed, text: npm.installed ? ('v' + (npm.version || '')) : '未安装，部署时自动补装', install: 'npm' },
      { key: 'python', label: 'Python', ok: !!(py.installed && py.venv), text: py.installed ? ((py.version || 'python3') + (py.venv ? ' · venv 可用' : ' · venv 缺失')) : '未安装', install: (py.installed && !py.venv) ? 'python-venv' : '' },
      { key: 'php', label: 'PHP', ok: !!php.installed, text: php.installed ? (php.version || '可用') : '未安装，部署时自动补装', install: 'php' },
    ];
    const extras = [
      ['git', 'Git'], ['go', 'Go'], ['java', 'Java'], ['ruby', 'Ruby'], ['composer', 'Composer'],
      ['gcc', 'GCC'], ['make', 'Make'], ['sqlite3', 'SQLite'], ['nginx', 'Nginx'],
    ];
    extras.forEach(([key, label]) => {
      const x = env[key] || {};
      items.push({ key, label, ok: !!x.installed, text: x.installed ? (x.version || '可用') : '未安装，可点安装', install: key });
    });
    return items;
  }
  function reqKey(id) { return id === 'python-venv' ? 'python' : id; }
  function reqOk(id, env) {
    env = env || {};
    if (id === 'unzip') return !!(env.unzip && env.unzip.installed);
    if (id === 'systemd') return !!env.systemctl;
    if (id === 'node') return !!(env.node && env.node.installed);
    if (id === 'npm') return !!(env.npm && env.npm.installed);
    if (id === 'python') return !!(env.python && env.python.installed);
    if (id === 'python-venv') return !!(env.python && env.python.installed && env.python.venv);
    if (id === 'php') return !!(env.php && env.php.installed);
    return false;
  }
  // v4.7.1：运行环境拆成三个独立框——未安装（可逐个/一键安装）、正在安装（实时转圈）、已安装；标出当前 ZIP 需要的组件
  function envChips(env, analysis, installing) {
    const items = envItems(env);
    const reqs = (analysis && analysis.requirements) || [];
    const reqMap = {};
    reqs.forEach(r => { if (r && r.required) reqMap[reqKey(r.id)] = r; });
    const inst = installing || {};
    const instKeys = Object.keys(inst);
    const missing = items.filter(it => !it.ok && !inst[it.key]);
    const okList = items.filter(it => it.ok);
    const rankedMissing = missing.slice().sort((a, b) => (reqMap[b.key] ? 1 : 0) - (reqMap[a.key] ? 1 : 0));
    const itemHtml = (it, mode) => {
      const isReq = !!reqMap[it.key];
      const canInstall = mode === 'missing' && !!it.install;
      return `<div class="pe-item ${mode === 'ok' ? 'ok' : 'no'} ${isReq ? 'is-req' : ''}">
        <i></i><div class="pe-item-main"><b>${esc(it.label)}</b>${isReq ? '<span class="pe-req">本包需要</span>' : ''}</div>
        <span class="pe-item-text" title="${esc(it.text)}">${esc(it.text)}</span>
        ${canInstall ? `<button type="button" class="pkg-env-install" data-env-install="${esc(it.install)}" data-env-key="${esc(it.key)}">安装</button>` : ''}
      </div>`;
    };
    const missingInstallable = rankedMissing.filter(it => !!it.install).length;
    const instHtml = instKeys.length
      ? instKeys.map(k => `<div class="pe-item installing"><span class="spinner"></span><div class="pe-item-main"><b>${esc((inst[k] && inst[k].label) || k)}</b></div><span class="pe-item-text">正在目标节点执行安装命令…</span></div>`).join('')
      : '<div class="pe-empty">当前没有正在安装的组件</div>';
    return `<div class="pkg-env-groups">
      <section class="pkg-env-box pe-missing" aria-label="未安装的运行环境">
        <div class="pe-h"><b>未安装</b><span class="pe-count">${missing.length}</span><span class="pe-spacer"></span>${missingInstallable ? `<button type="button" class="pkg-env-install pe-all" data-env-install-all>一键安装缺失（${missingInstallable}）</button>` : ''}</div>
        <div class="pe-list">${rankedMissing.length ? rankedMissing.map(it => itemHtml(it, 'missing')).join('') : '<div class="pe-empty">全部运行环境都已安装</div>'}</div>
      </section>
      <section class="pkg-env-box pe-installing" aria-label="正在安装的运行环境">
        <div class="pe-h"><b>正在安装</b><span class="pe-count">${instKeys.length}</span></div>
        <div class="pe-list">${instHtml}</div>
      </section>
      <section class="pkg-env-box pe-ok" aria-label="已安装的运行环境">
        <div class="pe-h"><b>已安装</b><span class="pe-count">${okList.length}</span></div>
        <div class="pe-list">${okList.map(it => itemHtml(it, 'ok')).join('')}</div>
      </section>
    </div>
    <div class="small muted pkg-env-note">${reqs.length ? '带「本包需要」的是当前 ZIP 识别出的必需环境；缺失项会自动安装到所选目标节点，也可以在上方「未安装」框里单独点安装。' : '上传 ZIP 并识别后，会自动标出「本包需要」的运行环境，并把缺失的必需环境安装到所选目标节点。'}</div>`;
  }

  // 直接走 XHR 上传，拿到真实上传进度（api() 的 fetch 没有进度事件）
  function uploadZip(file, targetNode, onProgress) {
    return new Promise((resolve, reject) => {
      let url;
      try { url = `/api${targetNode && targetNode !== 'local' ? '/node-proxy/' + encodeURIComponent(targetNode) : ''}/pkgdeploy/analyze?filename=` + encodeURIComponent(file.name); }
      catch (_) { reject(new Error('无法生成上传地址')); return; }
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url, true);
      xhr.withCredentials = true;
      xhr.timeout = 295000;
      xhr.setRequestHeader('X-XY', '1');
      xhr.setRequestHeader('Content-Type', 'application/zip');
      xhr.setRequestHeader('X-XY-Timeout', '295000');
      xhr.upload.onprogress = (e) => { if (e.lengthComputable && e.total) { try { onProgress(e.loaded / e.total); } catch (_) {} } };
      xhr.onload = () => {
        let j = null;
        try { j = JSON.parse(xhr.responseText || 'null'); } catch (_) {}
        if (xhr.status >= 200 && xhr.status < 300 && j && j.ok !== false) return resolve(j);
        if (xhr.status === 401) { try { location.reload(); } catch (_) {} }
        const err = new Error((j && (j.error || j.message)) || ('识别失败（HTTP ' + xhr.status + '）'));
        err.data = j;
        reject(err);
      };
      xhr.onerror = () => reject(new Error('上传中断：无法连接主面板或所选节点，请检查节点是否在线'));
      xhr.ontimeout = () => reject(new Error('上传或分析超时：压缩包可能太大或服务器正忙，可换小一点的包重试'));
      xhr.onabort = () => reject(new Error('上传已取消'));
      xhr.send(file);
    });
  }

  PAGES.pkgdeploy = async function (el) {
    let ov = null;
    let accessData = null;
    let analysis = null;
    let deployResult = null;
    let deploying = false;
    let analyzing = false;
    let installingEnv = {}; // v4.7.1：key -> {label, id, target}，支持「正在安装」框实时显示
    let envQueue = Promise.resolve();
    const curId = (X.state && X.state.nodeId && X.state.nodeId !== 'all') ? X.state.nodeId : 'local';

    function targetId() {
      const v = (elNode && elNode.value) ? elNode.value : '';
      return v && v !== 'all' ? v : ((X.state && X.state.nodeId && X.state.nodeId !== 'all') ? X.state.nodeId : 'local');
    }
    function renderEnv() {
      if (!elEnv) return;
      elEnv.innerHTML = envChips(ov && ov.env, analysis, installingEnv);
    }
    // 把一个运行环境安装任务排进串行队列：保证同一时间只有一个 apt 安装，避免服务端 envBusy 409
    function enqueueEnvInstall(item) {
      const key = item.key;
      const label = item.label || key;
      if (installingEnv[key]) return envQueue;
      try { if (reqOk(key, (ov && ov.env) || {})) return envQueue; } catch (_) {}
      installingEnv[key] = { label, id: item.install, target: targetId() };
      renderEnv();
      envQueue = envQueue.then(async () => {
        if (reqOk(key, (ov && ov.env) || {})) { delete installingEnv[key]; renderEnv(); return; }
        try {
          const r = await api('/pkgdeploy/env-install', { method: 'POST', headers: { 'X-XY-Timeout': '295000' }, body: { id: item.install } });
          if (r && r.env) ov = Object.assign({}, ov || {}, { env: r.env });
          toast(r.message || (r.ok ? (label + ' 已安装') : (label + ' 安装失败')), r.ok ? 'ok' : 'err', 5200);
        } catch (er) {
          toast('安装 ' + label + ' 失败：' + (er.message || '请检查目标节点是否可以访问 apt 软件源'), 'err', 6200);
        } finally {
          delete installingEnv[key];
          renderEnv();
          if (analysis) renderReport();
          renderList();
        }
      });
      return envQueue;
    }
    // 识别出 ZIP 需要的运行环境后，自动把缺失项按队列安装到当前所选目标节点
    function autoInstallRequired() {
      if (!analysis || !analysis.supported) return;
      const env = (ov && ov.env) || {};
      const reqs = analysis.requirements || [];
      const items = envItems(env);
      const seen = {};
      const queued = [];
      reqs.forEach(r => {
        if (!r || !r.required || reqOk(r.id, env)) return;
        const key = reqKey(r.id);
        if (seen[key]) return;
        if (r.id === 'npm' && !(env.node && env.node.installed)) { seen[key] = true; return; } // 安装 Node.js 时会一起装 npm
        const it = items.find(x => x.key === key);
        if (!it || !it.install) return;
        seen[key] = true;
        queued.push({ key, label: it.label, install: it.install });
      });
      if (queued.length) {
        queued.forEach(it => enqueueEnvInstall(it));
        toast('已识别当前 ZIP 需要的运行环境，缺少的 ' + queued.length + ' 项会自动安装到「' + nodeLabel(targetId()) + '」', 'ok', 4200);
      }
    }

    // v4.7.0：点击后立刻出页面骨架，不再等网络请求全部结束才显示内容
    el.innerHTML = `<div class="stack pkg-page">
      <section class="card pkg-hero"><div class="pkg-hero-top"><div class="pkg-hero-copy">
        <div class="hero-eyebrow"><span class="live-dot"></span>ZIP DEPLOY // 自动识别 · 一键上线</div>
        <h2>正在准备 ZIP 一键部署页面…</h2>
        <p class="small muted">正在并行读取当前节点的运行环境、已部署应用和访问网关（已启用缓存，通常 1 秒内完成）。</p>
      </div></div></section>
      <div class="loading"><span class="spinner"></span>正在加载 ZIP 一键部署…</div>
    </div>`;

    // 并行读取：节点列表、当前节点概览、访问网关，互不阻塞
    try {
      const [f, ovRes, acRes] = await Promise.all([
        api('/fleet').catch(() => null),
        api('/pkgdeploy'),
        X.refreshAccess(true).catch(() => null),
      ]);
      if (f && f.ok) X.state.fleet = f;
      ov = ovRes;
      accessData = acRes;
    } catch (e) {
      el.innerHTML = `<div class="stack pkg-page"><div class="card"><div class="empty"><div class="big">${svg('alert')}</div><div>加载 ZIP 一键部署失败：${esc(e.message || e || '未知错误')}</div><div class="mt12"><button type="button" class="btn btn-sm" onclick="location.reload()">${ic('refresh')}重新加载</button></div></div></div></div>`;
      return;
    }

    const limits = (ov.env && ov.env.limits) || ov.limits || {};
    const maxMB = limits.uploadMB || 120;

    el.innerHTML = `<div class="stack pkg-page">
      <section class="card pkg-hero">
        <div class="pkg-hero-top">
          <div class="pkg-hero-copy">
            <div class="hero-eyebrow"><span class="live-dot"></span>ZIP DEPLOY // 自动识别 · 一键上线</div>
            <h2>把从 GitHub 等下载的 ZIP 包丢进来，识别后一键部署到当前节点</h2>
            <p class="small muted">上传后先安全解压、识别项目类型并生成报告，不会立刻安装或启动；点击确认后才自动安装依赖、创建 systemd 服务、启动并接入面板访问网关，直接给出可打开网址。</p>
          </div>
          <div class="pkg-target">
            <label class="small muted" for="pkg-node">部署到哪台机器</label>
            <select class="input" id="pkg-node" aria-label="选择目标节点">${nodeOptionsHtml(curId)}</select>
            <span class="small muted">选主机就在主机上部署，选虚拟机就自动经节点代理部署到虚拟机</span>
          </div>
        </div>
        <div class="pkg-env" id="pkg-env">${envChips(ov.env)}</div>
      </section>

      <section class="card pkg-upload-card">
        <div class="card-h"><h2>${ic('upload')}第一步：上传 ZIP 包并识别</h2><span class="more">上传上限 ${esc(String(maxMB))}MB · 解压上限 ${esc(String(limits.extractMB || 500))}MB · 最多 ${esc(String(limits.files || 5000))} 个文件</span></div>
        <div class="pkg-drop" id="pkg-drop" tabindex="0" role="button" aria-label="选择或拖入 ZIP 压缩包">
          <input type="file" id="pkg-file" accept=".zip,application/zip" hidden>
          <div class="pkg-drop-ic">${ic('box')}</div>
          <b>把 ZIP 包拖到这里，或点击选择文件</b>
          <span class="small muted">仅支持 .zip 压缩包 · 拒绝路径穿越与符号链接 · 部署前会展示识别报告和注意事项</span>
        </div>
        <div id="pkg-progress" hidden></div>
        <div id="pkg-report" class="pkg-report"></div>
      </section>

      <section class="card" id="pkg-result-card" hidden>
        <div class="card-h"><h2>${ic('terminal')}部署过程与结果</h2><span class="more" id="pkg-result-more"></span></div>
        <div id="pkg-deploy-result"></div>
      </section>

      <section class="card pkg-list-card">
        <div class="card-h"><h2>${ic('layers')}当前节点已部署的 ZIP 应用</h2><button type="button" class="btn btn-sm" id="pkg-refresh">${ic('refresh')}刷新</button></div>
        <div id="pkg-list"></div>
      </section>
    </div>`;

    const elNode = $('#pkg-node', el);
    const elDrop = $('#pkg-drop', el);
    const elFile = $('#pkg-file', el);
    const elProgress = $('#pkg-progress', el);
    const elReport = $('#pkg-report', el);
    const elResultCard = $('#pkg-result-card', el);
    const elResult = $('#pkg-deploy-result', el);
    const elResultMore = $('#pkg-result-more', el);
    const elList = $('#pkg-list', el);
    const elEnv = $('#pkg-env', el);

    if (elNode) elNode.addEventListener('change', () => { const id = elNode.value; if (id && id !== 'all' && X.setNode) X.setNode(id); else renderList(); });
    if (elEnv) elEnv.addEventListener('click', (e) => {
      const allBtn = e.target.closest('[data-env-install-all]');
      if (allBtn) {
        if (!ov || !ov.env) return;
        const env = ov.env;
        const items = envItems(env).filter(it => !it.ok && it.install);
        if (!items.length) { toast('没有需要安装的运行环境', 'ok', 1800); return; }
        toast('开始依次安装未安装的运行环境（' + items.length + ' 项），全部安装到「' + nodeLabel(targetId()) + '」', 'ok', 3200);
        items.forEach(it => enqueueEnvInstall({ key: it.key, label: it.label, install: it.install }));
        return;
      }
      const btn = e.target.closest('[data-env-install]');
      if (!btn) return;
      const id = btn.getAttribute('data-env-install') || '';
      const key = btn.getAttribute('data-env-key') || id;
      if (!id) return;
      const item = envItems(ov && ov.env).find(x => x.key === key) || { key, label: key, install: id };
      if (installingEnv[key]) { toast(item.label + ' 已在安装队列中，请稍候', 'ok', 1800); return; }
      enqueueEnvInstall({ key, label: item.label, install: id });
      toast('已加入安装队列：' + item.label + '（安装到「' + nodeLabel(targetId()) + '」），可能需要几十秒', 'ok', 3000);
    });
    $('#pkg-refresh', el).addEventListener('click', async () => {
      try {
        ov = await api('/pkgdeploy');
        X.invalidateAccess();
        accessData = await X.refreshAccess(true);
        renderEnv();
        renderList();
        toast('已刷新', 'ok', 1300);
      } catch (e) { toast(e.message || '刷新失败', 'err'); }
    });

    // ---------- 上传交互 ----------
    function pickFile() { if (!analyzing && !deploying && elFile) elFile.click(); }
    elDrop.addEventListener('click', pickFile);
    elDrop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickFile(); } });
    ['dragenter', 'dragover'].forEach(ev => elDrop.addEventListener(ev, (e) => { e.preventDefault(); e.stopPropagation(); if (!analyzing && !deploying) elDrop.classList.add('over'); }));
    ['dragleave', 'dragend'].forEach(ev => elDrop.addEventListener(ev, (e) => { e.preventDefault(); e.stopPropagation(); elDrop.classList.remove('over'); }));
    elDrop.addEventListener('drop', (e) => {
      e.preventDefault(); e.stopPropagation(); elDrop.classList.remove('over');
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) analyzeFile(f);
    });
    elFile.addEventListener('change', () => { const f = elFile.files && elFile.files[0]; elFile.value = ''; if (f) analyzeFile(f); });

    function setUploadStatus(state, msg, pct) {
      if (!elProgress) return;
      if (state === 'clear') { elProgress.hidden = true; elProgress.innerHTML = ''; return; }
      elProgress.hidden = false;
      if (state === 'uploading') {
        const p = Math.max(0, Math.min(100, Math.round((pct || 0) * 100)));
        elProgress.innerHTML = `<div class="pkg-up">
          <div class="pkg-up-row"><span class="spinner"></span><b>正在${p < 100 ? '上传' : '识别'}：${esc(msg)}</b><span>${p < 100 ? p + '%' : '分析中…'}</span></div>
          <div class="pkg-bar"><i style="width:${Math.max(4, p)}%"></i></div>
          <div class="small muted">${p < 100 ? '正在把 ZIP 上传到目标节点…' : '上传完成，正在安全解压并识别项目类型、生成报告（大包请稍等）…'}</div>
        </div>`;
      } else if (state === 'done') {
        elProgress.innerHTML = `<div class="note">${ic('check')}<div><b>识别完成：</b>${esc(msg)} 已生成识别报告，确认后点下方「一键部署」。</div></div>`;
      } else {
        elProgress.innerHTML = `<div class="note danger">${ic('alert')}<div><b>识别失败：</b>${esc(msg || '未知错误')}</div></div>`;
      }
    }

    async function analyzeFile(file) {
      if (analyzing || deploying) { toast('当前有任务正在进行，请稍等', 'err'); return; }
      if (!/\.zip$/i.test(file.name)) { toast('只支持 .zip 压缩包（GitHub 下载请选 Download ZIP）', 'err'); return; }
      if (!file.size) { toast('这个文件是空的', 'err'); return; }
      if (file.size > maxMB * 1024 * 1024) { toast(`ZIP 太大（${fmtBytes(file.size)}），上限 ${maxMB}MB`, 'err', 5000); return; }
      const target = (X.state && X.state.nodeId && X.state.nodeId !== 'all') ? X.state.nodeId : 'local';
      analyzing = true;
      analysis = null; deployResult = null;
      renderEnv(); renderReport(); renderResult();
      setUploadStatus('uploading', file.name, 0);
      try {
        const r = await uploadZip(file, target, (p) => setUploadStatus('uploading', file.name, p));
        r.nodeId = target;
        analysis = r;
        analyzing = false;
        setUploadStatus('done', file.name);
        renderEnv();
        autoInstallRequired();
        renderReport();
        toast(r.supported ? '识别完成：可以一键部署' : '识别完成：这个包暂不支持自动部署', r.supported ? 'ok' : 'err', 3200);
        try { elReport.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (_) {}
      } catch (e) {
        analyzing = false;
        analysis = null;
        setUploadStatus('error', e.message || '分析失败');
        toast(e.message || '识别失败', 'err', 5200);
      }
    }

    // ---------- 识别报告 ----------
    function renderReport() {
      if (!elReport) return;
      if (!analysis) {
        elReport.innerHTML = `<div class="pkg-empty">${ic('info')}上传 ZIP 后，这里会显示：项目类型、是否支持一键部署、入口、部署步骤预览、注意事项和文件线索。</div>`;
        return;
      }
      const a = analysis;
      const ok = !!a.supported;
      const busyEnv = Object.keys(installingEnv).length > 0;
      const reqs = a.requirements || [];
      const reqLine = reqs.length ? `<div class="pkg-req-line"><b>本包需要的运行环境：</b>${reqs.map(r => {
        const installing = !!installingEnv[reqKey(r.id)];
        const nowOk = reqOk(r.id, (ov && ov.env) || {});
        const cls = nowOk ? 'ok' : (installing ? 'installing' : 'no');
        const txt = nowOk ? '已安装' : (installing ? '正在安装…' : (r.install ? '未安装 · 将自动安装' : '未安装 · 无法自动安装'));
        return `<span class="pkg-req-tag ${cls}">${esc(r.label)} · ${esc(txt)}</span>`;
      }).join('')}${busyEnv ? `<span class="pkg-req-wait"><span class="spinner"></span>${Object.keys(installingEnv).length} 项环境正在安装，完成后即可部署</span>` : ''}</div>` : '';
      const plan = (a.plan || []).map(s => `<li>${esc(s)}</li>`).join('');
      const clues = (a.clues || []).map(c => `<span class="tag">${esc(c)}</span>`).join('') || '<span class="small muted">没有明显线索</span>';
      const files = (a.previewFiles || []).slice(0, 14).map(f => `<span class="pkg-file-item mono">${f.dir ? '📁' : '📄'} ${esc(f.name)}${f.size ? ' · ' + esc(fmtBytes(f.size)) : ''}</span>`).join('');
      const warns = (a.warnings || []).map(w => `<li>${esc(w)}</li>`).join('');
      elReport.innerHTML = `<div class="pkg-report-box ${ok ? '' : 'is-bad'}">
        <div class="pkg-report-head">
          <div><span class="tag ${ok ? 'tag-ok' : 'tag-bad'}">${ok ? '✓ 可以自动部署' : '✕ 暂不支持自动部署'}</span> <span class="tag">${esc(a.typeLabel || a.type || '')}</span>${a.runtimeLabel ? ` <span class="tag">${esc(a.runtimeLabel)}</span>` : ''}</div>
          <div class="small muted mono">${esc(a.filename || '')} · ${esc(fmtBytes(a.size || 0))} · ${esc(String(a.totalFiles || 0))} 个文件</div>
        </div>
        <div class="pkg-summary">${esc(a.summary || '')}</div>
        <div class="pkg-meta-line small muted">根目录：<span class="mono">${esc(a.rootLabel || '压缩包根目录')}</span>${a.entry ? ` · 入口：<span class="mono">${esc(a.entry)}</span>` : ''}</div>
        ${reqLine}
        ${!ok ? `<div class="note danger pkg-reason">${ic('alert')}<div><b>为什么不能一键部署：</b>${esc(a.reason || '暂不支持该类型')}</div></div>` : ''}
        ${ok ? `<div class="field pkg-name-field"><label for="pkg-app-name">部署后的应用名称（可改，会显示在矩阵与访问列表里）</label><input class="input" id="pkg-app-name" maxlength="40" value="${esc(a.suggestedName || '')}" placeholder="给应用起个名字"></div>` : ''}
        <div class="pkg-two">
          <div class="pkg-col"><b class="pkg-mini-h">${ic('layers')}部署步骤预览</b><ol class="pkg-plan">${plan || '<li>暂无</li>'}</ol></div>
          <div class="pkg-col"><b class="pkg-mini-h">${ic('folder')}识别线索与文件</b><div class="pkg-clues">${clues}</div><div class="pkg-files">${files || '<span class="small muted">无</span>'}</div></div>
        </div>
        <div class="pkg-warn"><b>${ic('alert')}注意事项（${(a.warnings || []).length} 条）</b><ul>${warns}</ul></div>
        ${ok ? `<div class="pkg-deploy-row">
          <button type="button" class="btn btn-primary" id="pkg-do-deploy" ${(deploying || busyEnv) ? 'disabled' : ''}>${deploying ? '<span class="spinner"></span>正在部署…' : (busyEnv ? '<span class="spinner"></span>正在安装缺少的运行环境…' : ic('play') + '一键部署到「' + esc(nodeLabel(a.nodeId || curId)) + '」')}</button>
          <span class="small muted">部署后可得到网关地址；若目标节点缺少 Node.js / npm / PHP / python3-venv，部署前会自动先安装；删除部署会先输入「删除」两字，删除后不可恢复。</span>
        </div>` : `<div class="small muted pkg-unsupported-tip">可以到「终端」里手动部署，或者换一个受支持的 ZIP 包（例如纯静态网页、Vite 项目源码、Node/Flask/FastAPI/PHP 项目）再试。</div>`}
      </div>`;
      const db = $('#pkg-do-deploy', elReport);
      if (db) db.addEventListener('click', doDeploy);
    }

    async function registerGateway(target, r) {
      return api('/access/register-pkg', {
        method: 'POST',
        headers: { 'X-XY-Timeout': '300000' },
        body: { nodeId: target, port: r.port, name: r.name, service: r.unit, pkgId: r.id, desc: r.desc },
      });
    }

    async function doDeploy() {
      if (!analysis || !analysis.supported || deploying) return;
      if (Object.keys(installingEnv).length) { toast('正在安装缺少的运行环境，请等安装完成后再点部署', 'err', 3200); return; }
      await envQueue;
      const inp = $('#pkg-app-name', elReport);
      const name = ((inp && inp.value) || analysis.suggestedName || '').trim().slice(0, 40) || analysis.suggestedName || 'ZIP 部署应用';
      const target = (X.state && X.state.nodeId && X.state.nodeId !== 'all') ? X.state.nodeId : 'local';
      const label = nodeLabel(target);
      deploying = true;
      deployResult = { phase: 'deploying', name, target, nodeLabel: label };
      renderResult();
      renderReport();
      try { elResultCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (_) {}
      try {
        const r = await api('/pkgdeploy/deploy', {
          method: 'POST',
          headers: { 'X-XY-Timeout': '295000' },
          body: { uploadId: analysis.uploadId, name },
        });
        let gw = null, gwErr = '';
        try { gw = await registerGateway(target, r); } catch (e) { gwErr = e.message || '网关注册失败'; }
        X.invalidateAccess();
        try { accessData = await X.refreshAccess(true); } catch (_) {}
        try { ov = await api('/pkgdeploy'); } catch (_) {}
        deploying = false;
        deployResult = { phase: 'done', r, target, nodeLabel: label, gw, gwErr };
        analysis = null;
        renderEnv(); renderResult(); renderReport(); renderList();
        if (gwErr) toast('服务已启动，但接入网关失败：' + gwErr, 'err', 6500);
        else toast('部署成功：' + ((gw && gw.localUrl) || r.name), 'ok', 4200);
      } catch (e) {
        deploying = false;
        deployResult = { phase: 'failed', error: e.message || '部署失败', r: e.data || null, target, nodeLabel: label, name };
        renderResult();
        renderReport();
        toast('部署失败：' + (e.message || ''), 'err', 5600);
      }
    }

    // ---------- 部署结果 ----------
    function renderResult() {
      if (!elResult) return;
      if (!deployResult) { elResultCard.hidden = true; elResult.innerHTML = ''; elResultMore.textContent = ''; return; }
      elResultCard.hidden = false;
      const res = deployResult;
      if (res.phase === 'deploying') {
        elResultMore.textContent = '正在部署…';
        elResult.innerHTML = `<div class="pkg-running"><span class="spinner"></span><div><b>正在把「${esc(res.name)}」部署到 ${esc(res.nodeLabel || res.target)}…</b>
          <div class="small muted">正在执行：安全复制 → 安装依赖（如有）→ 创建 systemd 服务并启动 → 接入访问网关。前端构建 / Node / Python 首次安装依赖可能要 1–3 分钟，请不要关闭页面。</div></div></div>`;
        return;
      }
      if (res.phase === 'failed') {
        elResultMore.textContent = '部署失败';
        const r = res.r || {};
        elResult.innerHTML = `<div class="note danger">${ic('alert')}<div><b>部署失败：</b>${esc(res.error || '未知错误')}</div></div>
          ${r.steps && r.steps.length ? stepRows(r.steps) : ''}
          ${r.logs ? `<details class="pkg-details" open><summary>完整失败日志（可复制给开发者排查）</summary><pre class="pkg-logs">${esc(r.logs)}</pre></details>` : ''}
          <div class="small muted mt8">失败时已自动回滚：停掉并清理这次创建的服务、单元文件和临时应用目录，不会留下半启动的应用。如果识别报告还在，可以修正问题后再点一次部署，或重新上传新的 ZIP。</div>`;
        return;
      }
      const r = res.r || {};
      const gw = res.gw;
      const url = (gw && gw.localUrl) || '';
      const nodeL = res.nodeLabel || nodeLabel(res.target);
      const secs = r.durationMs ? (r.durationMs / 1000).toFixed(1) + ' 秒' : '';
      elResultMore.textContent = '部署成功';
      elResult.innerHTML = `<div class="note">${ic('check')}<div><b>部署成功！</b>「${esc(r.name || res.name)}」已运行在 ${esc(nodeL)}，内部端口 ${esc(String(r.port || ''))}${secs ? '，总耗时 ' + esc(secs) : ''}。</div></div>
        ${url ? `<div class="pkg-url-box"><div class="small muted">访问地址（电脑和手机在同一局域网 / Tailscale 下都能打开）</div>
          <div class="copy-row"><code class="code" id="pkg-url-code">${esc(url)}</code><button type="button" class="btn btn-sm" id="pkg-copy-url">${ic('copy')}复制</button><a class="btn btn-primary btn-sm" href="${esc(url)}" target="_blank" rel="noopener">${ic('globe')}打开应用</a></div></div>`
          : `<div class="note warn">${ic('alert')}<div><b>服务已经启动，但还没有拿到访问网址。</b>${res.gwErr ? '网关注册报错：' + esc(res.gwErr) : '请点下方「重试接入网关」。'}</div></div>`}
        ${res.gwErr ? `<div class="note warn pkg-gw-warn">${ic('alert')}<div><b>接入访问网关失败：</b>${esc(res.gwErr)}。应用本身已经在内部端口 ${esc(String(r.port || ''))} 运行，可以点右侧重试（不会重复安装应用）。<button type="button" class="btn btn-sm" id="pkg-retry-gw">${ic('refresh')}重试接入网关</button></div></div>` : ''}
        ${res.target === 'local' ? `<div class="pkg-domain-cta mt8"><button type="button" class="btn btn-sm btn-primary" id="pkg-bind-domain">${ic('globe')}绑定到我的域名（一键部署）</button><span class="small muted">想用自己的域名直接打开这个网站：点这里会跳到「新服务器 · 一键部署」的「已有个人域名」，已自动选中本应用，填上你的域名即可自动配反代和 HTTPS。</span></div>` : ''}
        ${r.steps && r.steps.length ? `<div class="pkg-steps-title"><b>${ic('layers')}执行步骤</b></div>${stepRows(r.steps)}` : ''}
        ${(r.warnings || []).length ? `<details class="pkg-details"><summary>注意事项（${r.warnings.length} 条）</summary><ul class="pkg-warn-list">${r.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul></details>` : ''}
        ${r.logs ? `<details class="pkg-details"><summary>查看部署日志</summary><pre class="pkg-logs">${esc(r.logs)}</pre></details>` : ''}
        <div class="small muted mt8">应用已写入「星港矩阵」和「访问与部署」清单；以后可以在下方列表停止日志查看，删除需要先输入「删除」两字。</div>`;
      const copyBtn = $('#pkg-copy-url', elResult);
      if (copyBtn) copyBtn.addEventListener('click', async () => { try { await copyText(url); toast('已复制访问地址', 'ok'); } catch (_) { toast('复制失败，请手动选中复制', 'err'); } });
      const bindDomainBtn = $('#pkg-bind-domain', elResult);
      if (bindDomainBtn) bindDomainBtn.addEventListener('click', () => {
        try { sessionStorage.setItem('xy_domain_target_app', deployResult.r.id); } catch (_) {}
        location.hash = '#/onboard';
      });
      const retry = $('#pkg-retry-gw', elResult);
      if (retry) retry.addEventListener('click', async () => {
        if (!deployResult || !deployResult.r) return;
        retry.disabled = true;
        try {
          const gw2 = await registerGateway(deployResult.target, deployResult.r);
          deployResult.gw = gw2; deployResult.gwErr = '';
          X.invalidateAccess();
          try { accessData = await X.refreshAccess(true); } catch (_) {}
          renderResult(); renderList();
          toast('已接入访问网关', 'ok');
        } catch (e) { toast('仍然失败：' + (e.message || ''), 'err', 5000); retry.disabled = false; }
      });
    }

    // ---------- 已部署列表 ----------
    function accessRowFor(d) {
      const rows = (accessData && accessData.rows) || [];
      return rows.find(r => r.nodeId === curId && Number(r.port) === Number(d.port)) || null;
    }
    function renderList() {
      if (!elList) return;
      const list = (ov && ov.deployments) || [];
      if (!list.length) {
        elList.innerHTML = `<div class="pkg-empty">${ic('box')}这台节点还没有通过 ZIP 部署的应用。上传一个 ZIP 包体验一下：识别 → 确认 → 一键部署。</div>`;
        return;
      }
      elList.innerHTML = `<div class="pkg-list">${list.map(d => {
        const ap = accessRowFor(d);
        const url = ap ? (ap.activeUrl || ap.localUrl || '') : '';
        const live = !!(d.active && d.listening);
        return `<div class="pkg-row" data-id="${esc(d.id)}">
          <div class="pkg-row-main">
            <div class="pkg-row-title"><span class="tag ${live ? 'tag-ok' : 'tag-bad'}">${live ? '运行中' : '未运行'}</span><b>${esc(d.name)}</b><span class="tag">${esc(d.typeLabel || d.type || '')}</span>${d.port ? `<span class="tag">内部端口 ${esc(String(d.port))}</span>` : ''}</div>
            <div class="small muted">${esc(d.summary || '')}${d.filename ? ' · 来源：' + esc(d.filename) : ''}${d.createdAt ? ' · ' + esc(fmtTime(d.createdAt)) : ''}</div>
            ${url ? `<div class="pkg-row-url"><a class="link mono" href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a>${ap && ap.publicUrl ? ` <span class="tag">公网 ${esc(ap.publicUrl)}</span>` : ''}</div>` : `<div class="small muted">尚未接入访问网关，可在「访问与部署」注册，或点结果区的重试。</div>`}
          </div>
          <div class="pkg-row-actions">
            ${url ? `<a class="btn btn-primary btn-sm" href="${esc(url)}" target="_blank" rel="noopener">${ic('globe')}打开</a>` : ''}
            <button type="button" class="btn btn-sm" data-pkg-logs="${esc(d.id)}">${ic('terminal')}日志</button>
            <button type="button" class="btn btn-danger btn-sm" data-pkg-remove="${esc(d.id)}">${ic('trash')}删除</button>
          </div>
        </div>`;
      }).join('')}</div>`;
    }

    elList.addEventListener('click', async (e) => {
      const logBtn = e.target.closest('[data-pkg-logs]');
      const delBtn = e.target.closest('[data-pkg-remove]');
      if (logBtn) { const d = ((ov && ov.deployments) || []).find(x => x.id === logBtn.dataset.pkgLogs); if (d) openLogs(d); return; }
      if (delBtn) { const d = ((ov && ov.deployments) || []).find(x => x.id === delBtn.dataset.pkgRemove); if (d) openRemove(d); return; }
    });

    async function openLogs(d) {
      const m = openModal({ title: '运行日志 · ' + d.name, wide: true, html: `<div class="loading"><span class="spinner"></span>正在读取 systemd 日志…</div>` });
      try {
        const r = await api('/pkgdeploy/logs?id=' + encodeURIComponent(d.id));
        m.bodyEl.innerHTML = `<div class="small muted mb8">服务：<span class="mono">${esc(r.unit || d.unit || '')}</span> · 状态：<b>${r.active ? '运行中' : '未运行'}</b> · 内部端口：<b>${esc(String(d.port || ''))}</b> · 最近 120 行</div>
          <pre class="pkg-logs">${esc(r.logs || '（还没有日志输出）')}</pre>`;
      } catch (e) {
        m.bodyEl.innerHTML = `<div class="note danger">${ic('alert')}<div>读取日志失败：${esc(e.message || '')}</div></div>`;
      }
    }

    function openRemove(d) {
      const target = curId;
      const label = nodeLabel(target);
      openModal({
        title: '删除部署 · 不可恢复',
        lock: true,
        html: `<div class="note danger">${ic('alert')}<div><b>危险操作：一旦删除，无法恢复！</b>
          <div class="mt8">即将永久删除部署 <b>「${esc(d.name)}」</b>（${esc(d.typeLabel || d.type || '')}，内部端口 ${esc(String(d.port || ''))}，节点：${esc(label)}）：</div>
          <ul class="pkg-del-list">
            <li>停止并禁用 systemd 服务 <span class="mono">${esc(d.unit || '')}</span>，并删除服务单元文件；</li>
            <li>删除服务器上的应用目录、依赖和上传文件（<span class="mono">data/pkgdeploy/apps/${esc(d.id)}</span>）；</li>
            <li>关闭对应的访问网关与虚拟机隧道映射，矩阵里的入口一并移除。</li>
          </ul>
          <div class="mt8"><b>删除后无法找回，需要重新上传 ZIP 再部署。</b></div></div></div>
          <div class="field mt12"><label for="pkg-del-confirm">请输入「删除」两个字确认（直接点永久删除不会生效）</label><input class="input mono" id="pkg-del-confirm" autocomplete="off" placeholder="删除"></div>`,
        footer: [
          { label: '取消', cls: 'btn-ghost' },
          { label: '永久删除', cls: 'btn-danger', onClick: async (btn) => {
            const inp = $('#pkg-del-confirm');
            if (!inp || inp.value.trim() !== '删除') { toast('请先输入「删除」两个字确认', 'err'); if (inp) { try { inp.focus(); } catch (_) {} } return false; }
            btn.disabled = true; btn.textContent = '正在删除…';
            try {
              const rr = await api('/pkgdeploy/remove', { method: 'POST', body: { id: d.id, confirm: '删除' } });
              let gwErr = '';
              try { await api('/access/undeploy', { method: 'POST', body: { nodeId: target, port: d.port } }); }
              catch (e) { gwErr = e.message || ''; }
              X.invalidateAccess();
              try { accessData = await X.refreshAccess(true); } catch (_) {}
              try { ov = await api('/pkgdeploy'); } catch (_) {}
              renderList();
              toast('已停止并删除部署「' + (rr.name || d.name) + '」', 'ok', 3600);
              if (gwErr && !/没有|未找到|不存在|尚未部署|未部署/.test(gwErr)) toast('网关清理提示：' + gwErr, 'err', 5200);
              return true;
            } catch (e) {
              toast('删除失败：' + (e.message || ''), 'err', 5200);
              btn.disabled = false; btn.textContent = '永久删除';
              return false;
            }
          } },
        ],
        onMount: (body) => { const inp = $('#pkg-del-confirm', body); if (inp) setTimeout(() => { try { inp.focus(); } catch (_) {} }, 60); },
      });
    }

    renderReport();
    renderList();
  };
})();