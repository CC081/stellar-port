/* 星港中枢 · 敏感数据小眼睛（公测版 1.2.2）
 * 默认（smart）：只隐藏 IP / MAC / 域名地址、邮箱、长密钥哈希；端口、普通数字、版本、时间、磁盘和 CPU 数据全部直接显示。
 * 本地总览 / Ubuntu 管家：只隐藏 IP / MAC（不动域名文字）；
 * 局域网扫描：继续保持完整遮罩（设备名、IP、MAC、数量、耗时都遮）。
 * 点小眼睛才显示原文，点旁边的复制按钮直接复制原文（不显示明文）。
 * 不处理实时终端 / 日志输出区、图表 SVG 和装饰性图形，避免破坏交互。
 */
(function () {
  'use strict';

  const EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.2A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a17.8 17.8 0 0 1-3.2 4.2"/><path d="M6.3 6.5C3.7 8.2 2 12 2 12s3.6 7 10 7c1.7 0 3.2-.4 4.5-1.1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
  const COPY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 0 1 1-1h10"/></svg>';

  const patterns = [
    // 0 URL
    'https?:\\/\\/[^\\s<>"\'\u3002\uff0c\uff1b\u3001\uff09\u3011]+',
    // 1 Email
    '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}',
    // 2 UUID
    '\\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\\b',
    // 3 MAC
    '\\b(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}\\b',
    // 4 Date (+ time)
    '\\b\\d{4}[-/]\\d{1,2}[-/]\\d{1,2}(?:[ T]\\d{1,2}:\\d{2}(?::\\d{2})?)?\\b',
    // 5 Time
    '(?<![\\d:])\\d{1,2}:\\d{2}(?::\\d{2})?(?![\\d:])',
    // 6 占位 IP，例如 100.x.x.x / 192.168.1.x
    '(?<![\\w.])100\\.x(?:\\.[\\dx]{1,3}){0,3}(?![\\w.])',
    '(?<![\\w.])(?:\\d{1,3}\\.){2}\\d{1,3}\\.x(?![\\w.])',
    // 7 IPv4 (+ CIDR / port)
    '(?<![\\d.])(?:\\d{1,3}\\.){3}\\d{1,3}(?:\\/\\d{1,2})?(?::\\d{1,5})?(?![\\d.])',
    // 8 IPv4-mapped IPv6
    '(?<![0-9a-fA-F:])::ffff:\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}(?![0-9a-fA-F:])',
    // 9 IPv6（含 :: 压缩、%网卡、/前缀）
    '(?<![0-9a-fA-F:])(?:(?=[0-9a-fA-F:]*::)[0-9a-fA-F]{0,4}(?::[0-9a-fA-F]{0,4}){2,8}|(?:[0-9a-fA-F]{1,4}:){2,7}[0-9a-fA-F]{0,4})(?:%[A-Za-z0-9_.-]+)?(?:\\/\\d{1,3})?(?::\\d{1,5})?(?![0-9a-fA-F:])',
    // 10 域名 / 公网主机（+ 可选端口 / 路径），后缀黑名单在 skipMatch 里过滤文件名
    '\\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,12}(?::\\d{1,5})?(?:\\/[^\\s<>"\'\u3002\uff0c\uff1b\u3001\uff09\u3011]*)?',
    // 11 长 token / 哈希 / 密钥（至少包含一个数字）
    '\\b(?=[A-Za-z0-9_-]{10,}\\b)(?=[A-Za-z0-9_-]*\\d)[A-Za-z0-9_-]{10,}\\b',
    // 12 版本号 / 内核版本（含 -85-generic 后缀）
    '\\bv?\\d+(?:\\.\\d+){2,}(?:-[A-Za-z0-9._-]+)?\\b',
    // 13 连写时长：2 天 5 小时 13 分钟（可选“平均”）
    '\\d+\\s*(?:\u5929|\u5c0f\u65f6|\u5206\u949f|\u79d2)(?:\\s*\\d+\\s*(?:\u5929|\u5c0f\u65f6|\u5206\u949f|\u79d2))*(?:\\s*\u5e73\u5747)?',
    // 14 连写比值：1.2 GB / 7.8 GB、3 / 4
    '\\d+(?:\\.\\d+)?\\s*(?:%|GB|MB|KB|TB|G|M|B)?(?:\\s*\\/\\s*\\d+(?:\\.\\d+)?\\s*(?:%|GB|MB|KB|TB|G|M|B)?)+',
    // 15 数值范围：18000–18999、1-2
    '\\d+(?:\\.\\d+)?\\s*[-\u2013\u2014~]\s*\\d+(?:\\.\\d+)?',
    // 16 服务端已打码的 token 片段：Y2Qx••••••••MDY4
    '[A-Za-z0-9_-]{2,}\u2022{2,}[A-Za-z0-9_-]{2,}',
    // 17 带数字的英文/型号/标识符整段遮挡：G1820、x64、IPv4、apache2.service、SHA-256、2FA 等
    '\\b(?=[A-Za-z0-9_.-]*\\d)(?=[A-Za-z0-9_.-]*[A-Za-z])[A-Za-z0-9_][A-Za-z0-9_.-]*\\b',
  ];
  const GENERIC_NUMBER = '(?<![A-Za-z0-9_.])(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?(?:\\s?(?:[KMGT]?B\\/s|%|GB|MB|KB|TB|Gb\\/s|Mb\\/s|Gbps|Mbps|Kbps|GHz|MHz|ms|min|sec|W|V|A|\u00b0C|\u2103|\u6838|\u7ebf\u7a0b|\u9879|\u53f0|\u4e2a|\u8def|\u6b21|\u6761|\u4eba|\u5929|\u5c0f\u65f6|\u5206\u949f|\u79d2|\u50cf\u7d20|px))?(?![A-Za-z0-9_])';
  const FULL_RE = new RegExp(patterns.join('|') + '|' + GENERIC_NUMBER, 'gi');
  // HUD 只遮 IP / 地址，不遮时钟
  const HUD_RE = new RegExp([patterns[0], patterns[1], patterns[3], patterns[6], patterns[7], patterns[8], patterns[9], patterns[10], patterns[11], patterns[17]].join('|'), 'gi');
  // 只遮地址本身，端口 / CIDR 前缀留在外面可见（例：192.168.10.20:8787 → ••••:8787）
  const IPV4_ONLY = '(?<![\\d.])(?:\\d{1,3}\\.){3}\\d{1,3}(?![\\d.])';
  const IPV6_ONLY = '(?<![0-9a-fA-F:])(?:(?=[0-9a-fA-F:]*::)[0-9a-fA-F]{0,4}(?::[0-9a-fA-F]{0,4}){2,8}|(?:[0-9a-fA-F]{1,4}:){2,7}[0-9a-fA-F]{0,4})(?:%[A-Za-z0-9_.-]+)?(?![0-9a-fA-F:])';
  // 域名地址只遮主机名本身，协议、端口、路径保持可见（例：https://panel.example.com:8443/x → https://••••:8443/x）
  const DOMAIN_ONLY = '(?<![A-Za-z0-9_.-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,12}(?![A-Za-z0-9_-]|\\.[A-Za-z0-9])';
  // 长 token / 哈希 / 密钥（至少 24 位且同时含字母与数字，避免误伤普通型号、路径名和文件名）
  const SMART_TOKEN = '\\b(?=[A-Za-z0-9_-]{24,}\\b)(?=[A-Za-z0-9_-]*\\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{24,}\\b';
  // 本地总览 / Ubuntu 管家：只遮 IP（含 IPv6 / MAC），磁盘、CPU、内存、运行时间等正常数字直接显示
  const IP_ONLY_RE = new RegExp([patterns[3], patterns[6], patterns[7], IPV4_ONLY, patterns[9], IPV6_ONLY].join('|'), 'gi');
  // 其他页面默认：只遮 IP / MAC / 域名 / 邮箱 / 长密钥哈希，不遮端口、普通数字、版本号、时间和硬件参数
  const SMART_RE = new RegExp([patterns[1], patterns[3], patterns[6], patterns[7], IPV4_ONLY, patterns[9], IPV6_ONLY, DOMAIN_ONLY, SMART_TOKEN, patterns[17]].join('|'), 'gi');
  // 按页面分流（公测版 1.2.2）：局域网扫描直接显示 IP 和数量，不自动加遮罩；overview/ubuntu 只遮 IP；其余页面用 smart（只遮地址和重要敏感数据）
  const PAGE_MODES = { lan: 'none', overview: 'ip', ubuntu: 'ip' };
  function currentPageKey() {
    const raw = String(location.hash || '#/matrix').replace(/^#\/?/, '');
    return raw.split(/[?#/]/)[0] || 'matrix';
  }
  function currentMode() {
    return PAGE_MODES[currentPageKey()] || 'smart';
  }
  const FILE_TLDS = new Set(['js','json','html','htm','css','md','txt','yml','yaml','conf','service','log','sh','py','php','zip','gz','tar','bak','db','sql','png','jpg','jpeg','svg','ico','xml','ini','env','lock','vue','ts','tsx','jsx','woff','woff2','map','pid','sock','local','internal','list','cfg','cnf','example','dist','so','o','a','dll','exe','bin','dat','tmp','save','swp','old','orig','html5','vue3','tsx']);
  const SKIP_SEL = '.pe-mask, .pe-block-cover, .pe-input-wrap, .pe-region-eye, .pe-region-bar, pre.pe-block, pre.pe-skip, script, style, noscript, textarea, input, select, option, svg, canvas, [data-pe-skip], [aria-hidden="true"], .term-out, #t-out, #tm-out, #lg-pre, #dk-run-out';
  const SCAN_ROOTS = ['#view', '#node-context', '#pg-sub', '#modal-root'];
  const LIVE_PRE_IDS = ['t-out', 'tm-out', 'lg-pre', 'dk-run-out'];
  let regionApplying = false;

  function dotsFor() { return '\u2022\u2022\u2022\u2022'; }

  function makeBtn(cls, label, svg) {
    const b = document.createElement('span');
    b.className = 'pe-btn ' + cls;
    b.setAttribute('role', 'button');
    b.setAttribute('tabindex', '0');
    b.setAttribute('aria-label', label);
    b.title = label;
    b.draggable = false;
    b.innerHTML = svg;
    return b;
  }

  function setMaskState(mask, on) {
    const val = mask.dataset.peVal || '';
    const txt = mask.querySelector('.pe-text');
    const eye = mask.querySelector('.pe-eye');
    mask.dataset.peOn = on ? '1' : '0';
    mask.classList.toggle('is-on', !!on);
    if (txt) txt.textContent = on ? val : dotsFor();
    if (eye) {
      eye.innerHTML = on ? EYE_OFF : EYE;
      eye.title = on ? '\u70b9\u51fb\u9690\u85cf' : '\u70b9\u51fb\u67e5\u770b';
      eye.setAttribute('aria-label', on ? '\u9690\u85cf\u654f\u611f\u6570\u636e' : '\u67e5\u770b\u654f\u611f\u6570\u636e');
      eye.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function buildMask(raw) {
    const span = document.createElement('span');
    span.className = 'pe-mask';
    span.dataset.peVal = raw;
    span.dataset.peOn = '0';
    span.draggable = false;
    span.title = '\u654f\u611f\u6570\u636e\u5df2\u9690\u85cf\uff1a\u70b9\u773c\u775b\u67e5\u770b\uff0c\u70b9\u590d\u5236\u6309\u94ae\u76f4\u63a5\u590d\u5236';
    const txt = document.createElement('span');
    txt.className = 'pe-text';
    txt.textContent = dotsFor();
    const eye = makeBtn('pe-eye', '\u70b9\u51fb\u67e5\u770b', EYE);
    const copy = makeBtn('pe-copy', '\u76f4\u63a5\u590d\u5236', COPY);
    span.append(txt, eye, copy);
    return span;
  }

  function skipMatch(raw, before, opts) {
    const mode = opts && opts.hud ? 'hud' : ((opts && opts.mode) || 'smart');
    // 非完整遮罩模式不把普通时钟（HH:MM / HH:MM:SS）误认成 IPv6
    if (mode !== 'full' && /^\d{1,2}:\d{2}(?::\d{2})?$/.test(raw)) return true;
    // “公测版 1.2.2”这类版本标题保持可读，不当作敏感数字
    if (/^\d+(?:\.\d+)+$/.test(raw) && /\u516c\u6d4b\u7248\s*$/.test(before)) return true;
    // 域名匹配过滤常见文件名后缀，避免把 nginx.conf / apache2.service / server.js 当成网址
    if (!/^https?:/i.test(raw)) {
      const hostPart = raw.split('/')[0].split(':')[0].toLowerCase();
      const tld = hostPart.split('.').pop();
      if (FILE_TLDS.has(tld)) return true;
    }
    return false;
  }

  function processTextNode(node, opts) {
    const val = node.nodeValue;
    if (!val || !val.trim()) return;
    const mode = (opts && opts.mode) || 'smart';
    const re = opts && opts.hud ? HUD_RE : (mode === 'full' ? FULL_RE : (mode === 'ip' ? IP_ONLY_RE : SMART_RE));
    re.lastIndex = 0;
    const matches = [];
    let m;
    while ((m = re.exec(val))) {
      if (!m[0]) { re.lastIndex++; continue; }
      if (skipMatch(m[0], val.slice(0, m.index), opts)) continue;
      matches.push([m.index, m.index + m[0].length, m[0]]);
    }
    if (!matches.length) return;
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const item of matches) {
      if (item[0] > last) frag.appendChild(document.createTextNode(val.slice(last, item[0])));
      frag.appendChild(buildMask(item[2]));
      last = item[1];
    }
    if (last < val.length) frag.appendChild(document.createTextNode(val.slice(last)));
    node.parentNode.replaceChild(frag, node);
  }

  function scanText(root, opts) {
    if (!root) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        const p = node.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        if (p.closest(SKIP_SEL)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const list = [];
    while (walker.nextNode()) list.push(walker.currentNode);
    for (const n of list) processTextNode(n, opts);
  }

  function scanPreBlocks(root) {
    if (!root || !root.querySelectorAll) return;
    const list = Array.from(root.querySelectorAll('pre'));
    for (const pre of list) {
      if (pre.classList.contains('pe-block') || pre.classList.contains('pe-skip')) continue;
      if (pre.closest('.pe-mask, .pe-block-cover, .pe-input-wrap, [data-pe-skip], [aria-hidden="true"]')) continue;
      if (LIVE_PRE_IDS.includes(pre.id) || pre.closest('.term-out')) continue;
      const raw = pre.textContent || '';
      if (!raw.trim()) continue;
      pre.classList.add('pe-block');
      pre.dataset.peVal = raw;
      pre.dataset.peOn = '0';
      const cover = document.createElement('span');
      cover.className = 'pe-block-cover';
      cover.setAttribute('aria-hidden', 'false');
      const chip = document.createElement('span');
      chip.className = 'pe-mask pe-block-chip';
      const txt = document.createElement('span');
      txt.className = 'pe-text';
      txt.textContent = '\u4ee3\u7801\u5df2\u9690\u85cf';
      chip.append(txt, makeBtn('pe-eye', '\u70b9\u51fb\u67e5\u770b\u4ee3\u7801', EYE), makeBtn('pe-copy', '\u76f4\u63a5\u590d\u5236\u4ee3\u7801', COPY));
      cover.appendChild(chip);
      pre.appendChild(cover);
    }
  }

  function looksSensitive(val, mode) {
    const m = mode || 'smart';
    const re = m === 'full' ? FULL_RE : (m === 'ip' ? IP_ONLY_RE : SMART_RE);
    const opts = { mode: m };
    re.lastIndex = 0;
    let mres, hit = false;
    while ((mres = re.exec(val))) {
      if (!mres[0]) { re.lastIndex++; continue; }
      if (!skipMatch(mres[0], val.slice(0, mres.index), opts)) { hit = true; break; }
    }
    re.lastIndex = 0;
    return hit;
  }

  function wrapInput(inp) {
    if (!inp || !inp.parentNode) return;
    const wrap = document.createElement('span');
    wrap.className = 'pe-input-wrap';
    inp.parentNode.insertBefore(wrap, inp);
    wrap.appendChild(inp);
    inp.classList.add('pe-input-masked');
    inp.type = 'password';
    const eye = makeBtn('pe-eye pe-input-btn', '\u70b9\u51fb\u67e5\u770b', EYE);
    const copy = makeBtn('pe-copy pe-input-btn', '\u76f4\u63a5\u590d\u5236', COPY);
    wrap.appendChild(eye);
    wrap.appendChild(copy);
  }

  function scanInputs(root, opts) {
    if (!root || !root.querySelectorAll) return;
    const inputs = Array.from(root.querySelectorAll('input'));
    for (const inp of inputs) {
      if (inp.closest('.pe-input-wrap, [data-pe-skip], [aria-hidden="true"]')) continue;
      const type = String(inp.getAttribute('type') || 'text').toLowerCase();
      if (['password', 'checkbox', 'radio', 'file', 'hidden', 'submit', 'button', 'reset', 'image', 'range', 'color', 'date', 'time', 'datetime-local', 'month', 'week'].includes(type)) continue;
      if (type === 'search' || inp.disabled) continue;
      const id = String(inp.id || '').toLowerCase();
      const cls = String(typeof inp.className === 'string' ? inp.className : '').toLowerCase();
      const ph = String(inp.placeholder || '').toLowerCase();
      if (id.includes('search') || id.includes('filter') || cls.includes('search') || ph.includes('\u641c\u7d22')) continue;
      const val = String(inp.value || '');
      if (!val.trim() || !looksSensitive(val, opts && opts.mode)) continue;
      wrapInput(inp);
    }
  }

  function scanAll() {
    const mode = currentMode();
    if (mode === 'none') return; // 局域网扫描：不遮 IP / MAC / 数量，方便直接对照手机
    SCAN_ROOTS.forEach((sel) => {
      const root = document.querySelector(sel);
      if (!root) return;
      if (mode === 'full') scanPreBlocks(root);
      scanText(root, { hud: false, mode });
      scanInputs(root, { mode });
    });
    const hudHost = document.querySelector('#hud-host');
    if (hudHost) scanText(hudHost, { hud: true });
    decorateRegions();
    // 已经点过大眼睛「显示本区」的卡片，后续动态出现的新内容也保持显示
    document.querySelectorAll('.pe-region-host[data-pe-region-revealed="1"]').forEach((card) => {
      if (card.__peRegionBtn && card.__peRegionBtn.isConnected) applyRegion(card, true);
    });
  }

  function copyRaw(raw) {
    const val = String(raw == null ? '' : raw);
    if (window.XY && typeof window.XY.copyText === 'function') { window.XY.copyText(val); return; }
    try { if (navigator.clipboard) navigator.clipboard.writeText(val); } catch (_) {}
  }

  function toggleBlock(pre, on) {
    const onNow = typeof on === 'boolean' ? on : pre.dataset.peOn !== '1';
    pre.dataset.peOn = onNow ? '1' : '0';
    pre.classList.toggle('is-on', onNow);
    const chip = pre.querySelector('.pe-block-chip');
    if (chip) {
      const txt = chip.querySelector('.pe-text');
      if (txt) txt.textContent = onNow ? '\u4ee3\u7801\u5df2\u663e\u793a' : '\u4ee3\u7801\u5df2\u9690\u85cf';
      const eye = chip.querySelector('.pe-eye');
      if (eye) {
        eye.innerHTML = onNow ? EYE_OFF : EYE;
        eye.title = onNow ? '\u70b9\u51fb\u9690\u85cf\u4ee3\u7801' : '\u70b9\u51fb\u67e5\u770b\u4ee3\u7801';
      }
    }
  }

  function toggleInput(inp, eye) {
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    if (eye) {
      eye.innerHTML = show ? EYE_OFF : EYE;
      eye.title = show ? '\u70b9\u51fb\u9690\u85cf' : '\u70b9\u51fb\u67e5\u770b';
      eye.setAttribute('aria-label', show ? '\u9690\u85cf\u654f\u611f\u6570\u636e' : '\u67e5\u770b\u654f\u611f\u6570\u636e');
      eye.setAttribute('aria-pressed', show ? 'true' : 'false');
    }
    try { inp.focus({ preventScroll: true }); } catch (_) {}
  }

  // ---------- 每个卡片 / 区域的「大眼睛」：一键显示或隐藏本区域全部被遮挡内容 ----------
  function regionParts(card) {
    if (!card || !card.querySelectorAll) return { masks: [], blocks: [], inputs: [] };
    const masks = Array.from(card.querySelectorAll('.pe-mask:not(.pe-block-chip)')).filter(m => !m.closest('.pe-input-wrap'));
    const blocks = Array.from(card.querySelectorAll('pre.pe-block'));
    const inputs = Array.from(card.querySelectorAll('.pe-input-wrap input'));
    return { masks, blocks, inputs };
  }

  function applyRegion(card, on) {
    if (!card) return;
    const { masks, blocks, inputs } = regionParts(card);
    regionApplying = true;
    for (const m of masks) setMaskState(m, !!on);
    for (const pre of blocks) toggleBlock(pre, !!on);
    for (const inp of inputs) {
      inp.type = on ? 'text' : 'password';
      const eye = inp.parentElement && inp.parentElement.querySelector('.pe-eye');
      if (eye) {
        eye.innerHTML = on ? EYE_OFF : EYE;
        eye.title = on ? '\u70b9\u51fb\u9690\u85cf' : '\u70b9\u51fb\u67e5\u770b';
        eye.setAttribute('aria-label', on ? '\u9690\u85cf\u654f\u611f\u6570\u636e' : '\u67e5\u770b\u654f\u611f\u6570\u636e');
        eye.setAttribute('aria-pressed', on ? 'true' : 'false');
      }
    }
    regionApplying = false;
    card.dataset.peRegionRevealed = on ? '1' : '0';
    updateRegionBtn(card);
  }

  function updateRegionBtn(card) {
    const btn = card && card.__peRegionBtn;
    if (!btn) return;
    const { masks, blocks, inputs } = regionParts(card);
    const total = masks.length + blocks.length + inputs.length;
    if (!total) { btn.style.display = 'none'; return; }
    btn.style.display = '';
    let shown = 0;
    for (const m of masks) if (m.dataset.peOn === '1') shown++;
    for (const b of blocks) if (b.dataset.peOn === '1') shown++;
    for (const inp of inputs) if (inp.type !== 'password') shown++;
    const allOn = total > 0 && shown === total;
    btn.classList.toggle('is-on', allOn);
    btn.innerHTML = (allOn ? EYE_OFF : EYE) + '<span>' + (allOn ? '\u9690\u85cf\u672c\u533a' : '\u663e\u793a\u672c\u533a') + '</span>';
    const label = allOn ? '\u4e00\u952e\u9690\u85cf\u672c\u5361\u7247\u5185\u7684\u5168\u90e8\u654f\u611f\u5185\u5bb9' : '\u4e00\u952e\u663e\u793a\u672c\u5361\u7247\u5185\u7684\u5168\u90e8\u654f\u611f\u5185\u5bb9';
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-pressed', allOn ? 'true' : 'false');
    card.dataset.peRegionRevealed = allOn ? '1' : '0';
  }

  const REGION_SEL = '.card, article.app-card, section.matrix-hero, section.ov-hero, .ov-stats, section.acc-hero, section.home-hhp, section.onboard-dock, section.node-strip, section.matrix-toolbar, details.node-ip-board, details.mx-clean-guide';

  function decorateRegions() {
    const cards = new Set();
    document.querySelectorAll('#view, #modal-root, #node-context, #pg-sub').forEach((root) => {
      root.querySelectorAll(REGION_SEL).forEach(c => cards.add(c));
    });
    for (const card of cards) {
      const { masks, blocks, inputs } = regionParts(card);
      const total = masks.length + blocks.length + inputs.length;
      let btn = card.__peRegionBtn;
      if (!total) { if (btn) btn.style.display = 'none'; continue; }
      if (!btn || !btn.isConnected) {
        card.classList.add('pe-region-host');
        btn = makeBtn('pe-region-eye', '\u4e00\u952e\u663e\u793a\u672c\u5361\u7247\u5185\u7684\u5168\u90e8\u654f\u611f\u5185\u5bb9', EYE);
        btn.setAttribute('data-pe-skip', '1');
        btn.__peRegionCard = card;
        let head = null;
        for (const ch of Array.from(card.children || [])) {
          if (ch.classList && ch.classList.contains('card-h')) { head = ch; break; }
        }
        if (!head) {
          for (const ch of Array.from(card.children || [])) {
            if (ch.classList && (ch.classList.contains('hhp-head') || ch.classList.contains('ov-hero-act'))) { head = ch; break; }
          }
        }
        if (!head) {
          for (const ch of Array.from(card.children || [])) {
            if (ch.tagName && ch.tagName === 'SUMMARY') { head = ch; break; }
          }
        }
        if (head) {
          head.appendChild(btn);
          head.classList.add('pe-region-head');
        } else if (card.matches && card.matches('.matrix-hero')) {
          btn.classList.add('pe-region-float');
          card.appendChild(btn);
        } else if (card.matches && card.matches('.matrix-toolbar')) {
          card.appendChild(btn);
        } else if (card.matches && card.matches('.onboard-dock, .node-strip, .ov-stats')) {
          // 网格 / 横向滚动容器：不往里面塞按钮，在小区域正上方放一条独立操作行
          let bar = null;
          if (card.previousElementSibling && card.previousElementSibling.classList) {
            const prev = card.previousElementSibling;
            if (prev.classList.contains('pe-region-bar') && prev.dataset.peFor === card.__peRegionId) bar = prev;
          }
          if (!bar) {
            if (!card.__peRegionId) card.__peRegionId = 'r' + Math.random().toString(36).slice(2, 8);
            bar = document.createElement('div');
            bar.className = 'pe-region-bar pe-region-bar-outside';
            bar.setAttribute('data-pe-skip', '1');
            bar.dataset.peFor = card.__peRegionId;
            card.parentNode.insertBefore(bar, card);
          }
          bar.appendChild(btn);
        } else {
          let bar = null;
          for (const ch of Array.from(card.children || [])) {
            if (ch.classList && ch.classList.contains('pe-region-bar')) { bar = ch; break; }
          }
          if (!bar) {
            bar = document.createElement('div');
            bar.className = 'pe-region-bar';
            bar.setAttribute('data-pe-skip', '1');
            card.insertBefore(bar, card.firstChild);
          }
          bar.appendChild(btn);
        }
        card.__peRegionBtn = btn;
      }
      btn.style.display = '';
      updateRegionBtn(card);
    }
  }

  function syncRegion(el) {
    if (regionApplying) return;
    const card = el && el.closest ? el.closest('.pe-region-host') : null;
    if (card && card.__peRegionBtn) updateRegionBtn(card);
  }

  function handleBtn(e) {
    const t = e.target && e.target.closest ? e.target.closest('.pe-btn') : null;
    if (!t) return;
    e.preventDefault();
    if (e.stopImmediatePropagation) e.stopImmediatePropagation(); else e.stopPropagation();
    if (t.classList.contains('pe-region-eye')) {
      const card = t.__peRegionCard || (t.closest ? t.closest('.pe-region-host, .card') : null);
      if (card) applyRegion(card, !t.classList.contains('is-on'));
      return;
    }
    const inputWrap = t.closest('.pe-input-wrap');
    const block = t.closest('pre.pe-block');
    const mask = t.closest('.pe-mask');
    if (!inputWrap && !block && !mask) return;
    if (inputWrap) {
      const inp = inputWrap.querySelector('input');
      if (!inp) return;
      if (t.classList.contains('pe-copy')) { copyRaw(inp.value); return; }
      toggleInput(inp, t.classList.contains('pe-eye') ? t : null);
      syncRegion(t);
      return;
    }
    if (t.classList.contains('pe-copy')) {
      copyRaw(block ? (block.dataset.peVal || '') : (mask.dataset.peVal || ''));
      return;
    }
    if (block) {
      if (mask && mask.classList.contains('pe-block-chip')) { toggleBlock(block); syncRegion(t); }
      return;
    }
    setMaskState(mask, mask.dataset.peOn !== '1');
    syncRegion(t);
  }

  document.addEventListener('click', handleBtn, true);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const t = e.target && e.target.closest ? e.target.closest('.pe-btn') : null;
    if (!t) return;
    e.preventDefault();
    t.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  }, true);
  // 输入框编辑完失焦后，自动把含有 IP / 端口 / 数字的值重新藏起来
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (!t || t.tagName !== 'INPUT') return;
    if (t.closest('.pe-input-wrap')) return;
    if (!String(t.value || '').trim()) return;
    schedule();
  }, true);

  let timer = null;
  function schedule() {
    if (timer) return;
    timer = setTimeout(() => { timer = null; scanAll(); }, 45);
  }

  function isOurs(n) {
    if (!n) return true;
    const el = n.nodeType === 1 ? n : (n.nodeType === 3 ? n.parentElement : null);
    if (el && el.closest) {
      if (el.closest('.pe-mask, .pe-block-cover, .pe-input-wrap, .pe-region-eye, .pe-region-bar')) return true;
      if (el.classList && (el.classList.contains('pe-btn') || el.classList.contains('pe-text') || el.classList.contains('pe-block-chip') || el.classList.contains('pe-region-eye') || el.classList.contains('pe-region-bar'))) return true;
    }
    return false;
  }

  function inScope(n) {
    if (!n) return false;
    const el = n.nodeType === 1 ? n : (n.nodeType === 3 ? n.parentElement : null);
    if (!el || !el.closest) return false;
    if (el.closest('#view, #modal-root, #node-context, #pg-sub, #hud-host')) return true;
    return !!(el.querySelector && el.querySelector('#view, #modal-root, #node-context, #pg-sub, #hud-host'));
  }

  function start() {
    scanAll();
    const mo = new MutationObserver((muts) => {
      let need = false;
      for (const m of muts) {
        if (m.type === 'characterData') {
          const p = m.target.parentElement;
          if (p && !isOurs(p) && inScope(p)) { need = true; break; }
        } else {
          for (const n of m.addedNodes) {
            if (isOurs(n)) continue;
            if (inScope(n)) { need = true; break; }
          }
          if (need) break;
        }
      }
      if (need) schedule();
    });
    mo.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  window.XY_PRIVACY = { refresh: scanAll };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();