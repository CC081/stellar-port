/* 星港中枢 · v3 视觉交互特效层
   星尘背景 / 聚光跟随 / 3D 倾斜 / 磁吸按钮 / 原位涟漪 / 弹性开关 / 数字滚动 / 滚动出现 / 侧栏液态胶囊 */
(function () {
  'use strict';
  let starCanvas = null, starTimer = null;
  const reduceMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function initStarfield() {
    const c = document.getElementById('starfield');
    if (!c || reduceMotion()) return;
    if (starCanvas === c && starTimer) return;
    starCanvas = c; starTimer = true;
    const ctx = c.getContext('2d');
    let w = 0, h = 0, dpr = Math.min(2, window.devicePixelRatio || 1);
    let stars = [], shoots = [], raf = 0;
    function resize() {
      w = c.clientWidth; h = c.clientHeight;
      c.width = Math.max(1, Math.floor(w * dpr)); c.height = Math.max(1, Math.floor(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const n = Math.min(130, Math.max(40, Math.floor(w * h / 16000)));
      stars = Array.from({ length: n }, () => ({ x: Math.random() * w, y: Math.random() * h, r: Math.random() * 1.25 + .22, a: Math.random() * .42 + .14, sp: Math.random() * .1 + .02, ph: Math.random() * Math.PI * 2, warm: Math.random() < .22 }));
    }
    function spawnShoot() {
      if (shoots.length > 1) return;
      shoots.push({ x: Math.random() * w * .55 + w * .2, y: Math.random() * h * .3, vx: 3.4 + Math.random() * 1.8, vy: 1.2 + Math.random() * .9, life: 1 });
    }
    let lastShoot = 0;
    function frame(t) {
      if (!document.body.contains(c)) return;
      ctx.clearRect(0, 0, w, h);
      for (const s of stars) {
        s.y -= s.sp; if (s.y < -2) { s.y = h + 2; s.x = Math.random() * w; }
        const tw = .55 + .45 * Math.sin(t / 1100 + s.ph);
        ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fillStyle = s.warm
          ? `rgba(255, 191, 138, ${(s.a * tw * .85).toFixed(3)})`
          : `rgba(236, 230, 218, ${(s.a * tw).toFixed(3)})`;
        ctx.fill();
      }
      if (t - lastShoot > 9000 && Math.random() < .012) { spawnShoot(); lastShoot = t; }
      shoots = shoots.filter(sh => sh.life > 0);
      for (const sh of shoots) {
        sh.x += sh.vx; sh.y += sh.vy; sh.life -= .014;
        const g = ctx.createLinearGradient(sh.x, sh.y, sh.x - sh.vx * 16, sh.y - sh.vy * 16);
        g.addColorStop(0, `rgba(255, 205, 164, ${Math.max(0, sh.life * .8).toFixed(2)})`);
        g.addColorStop(1, 'rgba(255, 138, 61, 0)');
        ctx.strokeStyle = g; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.moveTo(sh.x, sh.y); ctx.lineTo(sh.x - sh.vx * 16, sh.y - sh.vy * 16); ctx.stroke();
      }
      raf = requestAnimationFrame(frame);
    }
    resize();
    window.addEventListener('resize', resize);
    cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
  }

  function initStarfieldOnly(canvasId, density) {
    const c = document.getElementById(canvasId);
    if (!c || reduceMotion()) return;
    const ctx = c.getContext('2d');
    let w, h, dpr = Math.min(2, window.devicePixelRatio || 1), dots = [], raf = 0;
    function resize() {
      w = c.clientWidth; h = c.clientHeight; c.width = w * dpr; c.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const n = Math.floor(w * h / (density || 8000));
      dots = Array.from({ length: Math.max(26, n) }, () => ({ x: Math.random() * w, y: Math.random() * h, r: Math.random() * 1.2 + .22, a: Math.random() * .42 + .14, ph: Math.random() * 6.28, dx: (Math.random() - .5) * .07, dy: (Math.random() - .5) * .07, warm: Math.random() < .26 }));
    }
    function loop(t) {
      if (!document.body.contains(c)) return;
      ctx.clearRect(0, 0, w, h);
      for (const s of dots) {
        s.x += s.dx; s.y += s.dy; if (s.x < 0) s.x = w; if (s.x > w) s.x = 0; if (s.y < 0) s.y = h; if (s.y > h) s.y = 0;
        const a = s.a * (.55 + .45 * Math.sin(t / 1000 + s.ph));
        ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.283);
        ctx.fillStyle = s.warm ? `rgba(255, 191, 138, ${a.toFixed(3)})` : `rgba(236, 230, 218, ${a.toFixed(3)})`;
        ctx.fill();
      }
      raf = requestAnimationFrame(loop);
    }
    resize(); cancelAnimationFrame(raf); raf = requestAnimationFrame(loop);
    window.addEventListener('resize', resize);
  }

  /* 指针聚光 + 3D 倾斜 + 磁吸按钮 + 原位涟漪 + 弹性开关 */
  function initPointerFX() {
    if (window.XY_FX_BOUND) return;
    window.XY_FX_BOUND = true;
    let ticking = false, lastEvt = null;
    document.addEventListener('pointermove', (e) => {
      lastEvt = e;
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        const ev = lastEvt; if (!ev) return;
        const t = ev.target;
        const spot = t && t.closest ? t.closest('.btn, .card, .stat, .app-card, .node-card, .node-capsule, .login-card, .plan-card, .matrix-hero, .remote-hero') : null;
        if (spot) {
          const r = spot.getBoundingClientRect();
          spot.style.setProperty('--mx', ((ev.clientX - r.left) / r.width * 100).toFixed(1) + '%');
          spot.style.setProperty('--my', ((ev.clientY - r.top) / r.height * 100).toFixed(1) + '%');
        }
        if (reduceMotion()) return;
        // 磁吸按钮：轻微跟随指针，松手弹回（视频 5）
        const mag = t && t.closest ? t.closest('[data-magnetic]') : null;
        if (mag) {
          const r = mag.getBoundingClientRect();
          const dx = (ev.clientX - (r.left + r.width / 2)) / (r.width / 2);
          const dy = (ev.clientY - (r.top + r.height / 2)) / (r.height / 2);
          const mx = Math.max(-1, Math.min(1, dx)) * 5;
          const my = Math.max(-1, Math.min(1, dy)) * 4;
          mag.style.setProperty('--mag-x', mx.toFixed(1) + 'px');
          mag.style.setProperty('--mag-y', my.toFixed(1) + 'px');
          mag.style.translate = `${mx.toFixed(1)}px ${my.toFixed(1)}px`;
        }
        // 3D 倾斜（只对带 data-tilt 的卡片）
        const card = t && t.closest ? t.closest('[data-tilt]') : null;
        if (card && !mag) {
          const r = card.getBoundingClientRect();
          const rx = ((ev.clientY - r.top) / r.height - .5) * -3.4;
          const ry = ((ev.clientX - r.left) / r.width - .5) * 4.2;
          card.style.transform = `perspective(950px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) translateY(-2px)`;
        }
      });
    }, { passive: true });

    document.addEventListener('pointerout', (e) => {
      const t = e.target;
      if (!t || !t.closest) return;
      const mag = t.closest('[data-magnetic]');
      if (mag && !(e.relatedTarget && mag.contains(e.relatedTarget))) {
        mag.style.translate = '';
        mag.style.transition = 'translate .46s cubic-bezier(.34, 1.56, .64, 1), transform .34s cubic-bezier(.34, 1.56, .64, 1), border-color .18s ease, background .18s ease, box-shadow .18s ease, color .18s ease';
        setTimeout(() => { mag.style.transition = ''; }, 480);
      }
      const card = t.closest('[data-tilt]');
      if (card && !(e.relatedTarget && card.contains(e.relatedTarget))) {
        card.style.transform = '';
      }
    }, { passive: true });

    // 点击涟漪：从鼠标/手指实际位置散开（视频 3）
    document.addEventListener('pointerdown', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('.btn') : null;
      if (btn && !reduceMotion() && !btn.disabled) {
        const r = btn.getBoundingClientRect();
        const sp = document.createElement('span'); sp.className = 'xy-ripple';
        const d = Math.max(r.width, r.height) * 1.5;
        sp.style.width = sp.style.height = d + 'px';
        sp.style.left = (e.clientX - r.left - d / 2) + 'px';
        sp.style.top = (e.clientY - r.top - d / 2) + 'px';
        btn.appendChild(sp); setTimeout(() => sp.remove(), 640);
      }
      // 弹性开关：圆点移动中先拉长再收回
      const sw = e.target && e.target.closest ? e.target.closest('.switch') : null;
      if (sw) {
        sw.classList.add('springing');
        setTimeout(() => sw.classList.remove('springing'), 240);
      }
    }, { passive: true });
  }

  /* 数字滚动：结束前减速停稳（视频 3 / 5 / 9） */
  function animateNumText(node, dur) {
    if (!node || !node.nodeValue) return;
    const raw = node.nodeValue;
    if (node.__xyTarget != null && raw !== node.__xyLast) return;
    const m = raw.match(/^(\s*)(\d[\d,]*(?:\.\d+)?)(\s*[^\d]*)$/);
    if (!m) return;
    const targetStr = m[2];
    const target = Number(targetStr.replace(/,/g, ''));
    if (!isFinite(target) || target === 0) return;
    const decimals = (targetStr.split('.')[1] || '').length;
    const useComma = targetStr.includes(',');
    const prefix = m[1], suffix = m[3];
    node.__xyTarget = target;
    const stamp = (v) => {
      let s = decimals ? v.toFixed(decimals) : String(Math.round(v));
      if (useComma) s = Number(s).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
      return prefix + s + suffix;
    };
    node.nodeValue = stamp(0);
    node.__xyLast = node.nodeValue;
    const t0 = performance.now(), d = dur || 720;
    const ease = t => 1 - Math.pow(1 - t, 3);
    (function step(now) {
      const p = Math.min(1, (now - t0) / d);
      node.nodeValue = stamp(target * ease(p));
      node.__xyLast = node.nodeValue;
      if (p < 1) requestAnimationFrame(step); else { node.nodeValue = prefix + targetStr + suffix; node.__xyLast = node.nodeValue; }
    })(t0);
  }

  function countUp(root) {
    if (reduceMotion()) return;
    const scope = root || document;
    const nodes = [];
    scope.querySelectorAll('.hero-stats b, .stat .v, .chart-meta b').forEach(el => {
      if (el.dataset.xyCounted === '1') return;
      // 只处理纯数字/带单位的文本节点（跳过含子元素说明的混合节点）
      const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
      let n;
      while ((n = tw.nextNode())) {
        if (/^\s*\d[\d,]*(?:\.\d+)?\s*[^\d\s]*\s*$/.test(n.nodeValue || '') && !/^\s*0[^\d.,]/.test(n.nodeValue || '')) { nodes.push(n); el.dataset.xyCounted = '1'; }
      }
    });
    nodes.forEach((n, i) => setTimeout(() => animateNumText(n, 700), Math.min(i, 8) * 40));
  }

  /* 滚动出现 / 错峰入场（视频 5） */
  let io = null;
  function initReveal(root) {
    if (reduceMotion()) return;
    const scope = root || document.querySelector('#view') || document;
    const els = Array.from(scope.querySelectorAll('.page .card, .page .stat, .page .matrix-hero, .page .remote-hero, .page .take-card'))
      .filter(el => !el.classList.contains('xy-reveal') && !el.classList.contains('chart-card') && !el.closest('.modal'));
    if (!els.length) return;
    if (!('IntersectionObserver' in window)) return;
    if (!io) {
      io = new IntersectionObserver((entries) => {
        entries.forEach(en => {
          if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); }
        });
      }, { rootMargin: '0px 0px -6% 0px', threshold: .06 });
    }
    els.forEach((el, i) => {
      // 只给首屏以下的元素做出现动画；首屏元素已有页面入场与卡片动画
      const r = el.getBoundingClientRect();
      if (r.top < window.innerHeight * .92) return;
      el.classList.add('xy-reveal');
      el.style.setProperty('--ri', String(Math.min(i, 6)));
      io.observe(el);
    });
  }

  function refresh(opts) {
    opts = opts || {};
    if (opts.starfield !== false) initStarfield();
    if (document.getElementById('lg-stars')) initStarfieldOnly('lg-stars', 8200);
    initPointerFX();
    countUp();
    initReveal();
  }

  window.XY_FX = { refresh, initStarfieldOnly, countUp, initReveal, animateNumText };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { initPointerFX(); });
  else initPointerFX();
})();