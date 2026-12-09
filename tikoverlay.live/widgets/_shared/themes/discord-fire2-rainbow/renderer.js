(() => {
  window.ThemeRenderer = (function () {
    const MAX_RANKS = 5;
    const BASE_W = 800;
    const BASE_H = 600;
    const DEFAULT_AVATAR = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 200 200'><rect width='200' height='200' fill='%23241336'/><circle cx='100' cy='75' r='38' fill='%23362452'/><path d='M35,175 C35,130 65,115 100,115 C135,115 165,130 165,175 Z' fill='%23362452'/></svg>";
    const SPARK_COLORS = ['#FF9AC1', '#C99BFF', '#8FD4FF', '#9DF2D4', '#FFE39A'];

    let container = null;
    let visibleRanks = MAX_RANKS;
    let canvas = null;
    let ctx = null;
    let rafId = 0;
    let sparks = [];
    let resizeObserver = null;
    let onWindowResize = null;
    let lastScores = {};
    let cycleTimer = null;
    let cycleRunning = false;

    function proxyAvatar(url) {
      if (!url) return "";
      if (url.indexOf("tiktokcdn") >= 0 || url.indexOf("byteimg") >= 0) {
        return "/proxy/avatar?url=" + encodeURIComponent(url);
      }
      return url;
    }

    function scoreOf(user) {
      if (!user) return 0;
      if (typeof user.score === "number") return user.score;
      if (typeof user.coinCount === "number") return user.coinCount;
      const n = Number(user.score != null ? user.score : user.coinCount);
      return Number.isFinite(n) ? n : 0;
    }

    function formatScore(num) {
      const n = Number(num) || 0;
      if (n >= 1000000) return (n / 1000000).toFixed(1) + "M";
      if (n >= 1000) return (n / 1000).toFixed(1) + "K";
      return String(Math.round(n));
    }

    function q(rank, role) {
      if (!container) return null;
      return container.querySelector('[data-rank="' + rank + '"][data-df2r-role="' + role + '"]');
    }

    function applyScale() {
      if (!container) return;
      const scaleEl = container.querySelector('.df2r-scale');
      if (!scaleEl) return;
      const rect = container.getBoundingClientRect();
      const w = rect.width || 0;
      const h = rect.height || 0;
      if (w < 2 || h < 2) return;
      const scale = Math.max(0.1, Math.min(w / BASE_W, h / BASE_H));
      scaleEl.style.setProperty('--df2r-scale', String(scale));
    }

    function makeSpark(initial) {
      const w = (container && container.getBoundingClientRect().width) || BASE_W;
      const h = (container && container.getBoundingClientRect().height) || BASE_H;
      return {
        x: Math.random() * w,
        y: initial ? Math.random() * h : h + 10,
        size: Math.random() * 2.5 + 1,
        vx: (Math.random() - 0.5) * 0.7,
        vy: -(Math.random() * 1.2 + 0.5),
        alpha: Math.random() * 0.7 + 0.3,
        color: SPARK_COLORS[Math.floor(Math.random() * SPARK_COLORS.length)]
      };
    }

    function sizeCanvas() {
      if (!canvas || !ctx || !container) return;
      const rect = container.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width || 1));
      const h = Math.max(1, Math.round(rect.height || 1));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = w + "px";
      canvas.style.height = h + "px";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function draw() {
      rafId = 0;
      if (!ctx || !container) return;
      const rect = container.getBoundingClientRect();
      const w = rect.width || BASE_W;
      const h = rect.height || BASE_H;
      ctx.clearRect(0, 0, w, h);
      for (let i = 0; i < sparks.length; i++) {
        const s = sparks[i];
        s.x += s.vx;
        s.y += s.vy;
        s.alpha -= 0.002;
        if (s.y < -10 || s.alpha <= 0) {
          s.x = Math.random() * w;
          s.y = h + 10;
          s.alpha = Math.random() * 0.7 + 0.3;
          s.vx = (Math.random() - 0.5) * 0.7;
          s.vy = -(Math.random() * 1.2 + 0.5);
        }
        ctx.save();
        ctx.globalAlpha = Math.max(0, s.alpha);
        ctx.fillStyle = s.color;
        ctx.shadowColor = s.color;
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      rafId = requestAnimationFrame(draw);
    }

    function startParticles() {
      if (!canvas) return;
      ctx = canvas.getContext('2d');
      if (!ctx) return;
      sizeCanvas();
      sparks = [];
      for (let i = 0; i < 28; i++) sparks.push(makeSpark(true));
      if (!rafId) rafId = requestAnimationFrame(draw);
    }

    function stopParticles() {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      sparks = [];
      ctx = null;
      canvas = null;
    }

    const wait = (ms) => new Promise((res) => { cycleTimer = setTimeout(res, ms); });

    async function runCycle() {
      if (cycleRunning || !container) return;
      cycleRunning = true;
      try {
        while (container) {
          await wait(10000);
          if (!container) break;
          for (let i = 1; i <= MAX_RANKS; i++) {
            q(i, 'namewrap')?.classList.add('df2r-collapsed');
            q(i, 'scorewrap')?.classList.add('df2r-collapsed');
          }
          await wait(800);
          if (!container) break;
          for (let i = 1; i <= MAX_RANKS; i++) q(i, 'row')?.classList.add('df2r-hidden-full');
          q(1, 'crown') && (q(1, 'crown').style.opacity = '0');
          await wait(4000);
          if (!container) break;
          for (let i = 1; i <= MAX_RANKS; i++) {
            const row = q(i, 'row');
            const badge = q(i, 'badge');
            if (badge) badge.style.opacity = '0';
            row?.classList.remove('df2r-hidden-full');
            await wait(300);
            if (badge) badge.style.opacity = '1';
            await wait(300);
          }
          if (q(1, 'crown')) q(1, 'crown').style.opacity = '1';
          for (let i = 1; i <= MAX_RANKS; i++) {
            q(i, 'namewrap')?.classList.remove('df2r-collapsed');
            q(i, 'scorewrap')?.classList.remove('df2r-collapsed');
          }
        }
      } finally {
        cycleRunning = false;
      }
    }

    function mount(el) {
      container = el;
      canvas = container ? container.querySelector('#df2r-sparks') : null;
      applyScale();
      startParticles();
      setVisibleRanks(visibleRanks);

      if (typeof ResizeObserver !== 'undefined' && container) {
        if (resizeObserver) resizeObserver.disconnect();
        let pending = 0;
        resizeObserver = new ResizeObserver(() => {
          if (pending) return;
          pending = requestAnimationFrame(() => { pending = 0; applyScale(); sizeCanvas(); });
        });
        resizeObserver.observe(container);
      }
      if (!onWindowResize) {
        onWindowResize = () => { applyScale(); sizeCanvas(); };
        window.addEventListener('resize', onWindowResize);
      }
      runCycle();
    }

    function unmount() {
      if (cycleTimer) { clearTimeout(cycleTimer); cycleTimer = null; }
      cycleRunning = false;
      stopParticles();
      if (resizeObserver) { resizeObserver.disconnect(); resizeObserver = null; }
      if (onWindowResize) { window.removeEventListener('resize', onWindowResize); onWindowResize = null; }
      container = null;
      lastScores = {};
    }

    function setVisibleRanks(n) {
      visibleRanks = Math.max(1, Math.min(MAX_RANKS, Number(n) || MAX_RANKS));
      if (!container) return;
      for (let rank = 1; rank <= MAX_RANKS; rank++) {
        const row = q(rank, 'row');
        if (row) row.style.display = rank <= visibleRanks ? '' : 'none';
      }
    }

    function update(users) {
      if (!container) return;
      const list = Array.isArray(users) ? users : [];
      for (let rank = 1; rank <= MAX_RANKS; rank++) {
        const user = list[rank - 1] || null;
        const row = q(rank, 'row');
        const slot = q(rank, 'slot');
        const nameEl = row ? row.querySelector('[data-name]') : null;
        const scoreEl = row ? row.querySelector('[data-score]') : null;
        const scoreBox = q(rank, 'scorebox');
        if (!row) continue;

        const isEmpty = !user;
        row.classList.toggle('is-empty', isEmpty);

        if (nameEl) nameEl.textContent = user ? (user.nickname || user.uniqueId || '---') : '---';
        const score = scoreOf(user);
        if (scoreEl) scoreEl.textContent = user ? formatScore(score) : '0';

        if (slot) {
          const img = slot.querySelector('.df2r-avatar-img');
          if (img) {
            const raw = user && user.avatar ? proxyAvatar(user.avatar) : '';
            if (raw) {
              img.onerror = function () { this.onerror = null; this.src = DEFAULT_AVATAR; };
              img.src = raw;
              img.style.visibility = 'visible';
              img.setAttribute('referrerpolicy', 'no-referrer');
            } else {
              img.onerror = null;
              img.src = DEFAULT_AVATAR;
              img.style.visibility = user ? 'visible' : 'hidden';
            }
          }
        }

        const prev = lastScores[rank];
        if (user && typeof prev === 'number' && score > prev && scoreBox) {
          scoreBox.classList.remove('df2r-bump');
          void scoreBox.offsetWidth;
          scoreBox.classList.add('df2r-bump');
        }
        lastScores[rank] = user ? score : 0;
      }
    }

    return { mount, unmount, update, setVisibleRanks, getMaxVisibleRanks: () => MAX_RANKS };
  })();
})();
