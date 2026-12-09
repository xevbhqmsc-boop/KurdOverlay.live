/* ============================================================
   Donation Goal — "Luxe" theme engine
   Contract used by the donation-goal bundle / theme loader:
     window.DonationGoalLuxeEngine = {
       init, setActive, setState, setTitle, applyColor, destroy
     }
   setState(currentValue, goalValue) drives the ring, the amounts
   and the bar. Nothing else in the widget logic is touched.
   ============================================================ */
(() => {
  (function (global) {
    'use strict';

    var RING_R = 52;
    var RING_C = 2 * Math.PI * RING_R;

    var state = {
      current: 0,
      goal: 100,
      shownCurrent: 0,
      shownGoal: 100,
      color: '#22C55E',
      title: 'Donation Goal',
      active: false,
      ready: false,
      raf: null,
      destroyed: false
    };

    var els = {};

    function $(id) {
      return document.getElementById(id);
    }

    function clamp01(n) {
      return Math.max(0, Math.min(1, n));
    }

    function hexToRgb(value) {
      if (typeof value !== 'string') return null;
      var raw = value.trim().replace(/^#/, '');
      var hex = raw.length === 3 ? raw.split('').map(function (c) { return c + c; }).join('') : raw;
      var m = /^([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
      if (!m) return null;
      return { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) };
    }

    function toHex(c) {
      function p(n) {
        var s = Math.round(Math.max(0, Math.min(255, n))).toString(16);
        return s.length === 1 ? '0' + s : s;
      }
      return '#' + p(c.r) + p(c.g) + p(c.b);
    }

    function mix(c, target, amount) {
      return {
        r: c.r + (target.r - c.r) * amount,
        g: c.g + (target.g - c.g) * amount,
        b: c.b + (target.b - c.b) * amount
      };
    }

    function money() {
      return global.DonationGoalMoneyFormat || null;
    }

    function fmtAmount(v) {
      var m = money();
      if (m && typeof m.formatAmount === 'function') return m.formatAmount(v);
      return '$' + Math.round(Number(v) || 0);
    }

    function fmtGoal(v) {
      var m = money();
      if (m && typeof m.formatGoal === 'function') return m.formatGoal(v);
      return '$' + Math.round(Number(v) || 0);
    }

    function cacheEls() {
      els.root = $('donation-goal-theme-root');
      els.card = els.root ? els.root.querySelector('.luxe-card') : null;
      els.pct = $('luxe-percent');
      els.amount = $('luxe-amount');
      els.goal = $('luxe-goal');
      els.fill = $('luxe-fill');
      els.tip = $('luxe-tip');
      els.title = $('luxe-title');
      els.ring = $('luxe-ring-value');

      if (els.ring) {
        els.ring.style.strokeDasharray = RING_C.toFixed(2);
        els.ring.style.strokeDashoffset = RING_C.toFixed(2);
      }

      state.ready = !!(els.root && els.ring);
      if (state.ready) render();
    }

    function progress() {
      var goal = state.shownGoal > 0 ? state.shownGoal : 1;
      return clamp01(state.shownCurrent / goal);
    }

    function render() {
      if (!state.ready) return;
      var p = progress();
      var percent = Math.round(p * 100);

      if (els.ring) els.ring.style.strokeDashoffset = (RING_C * (1 - p)).toFixed(2);
      if (els.pct) els.pct.textContent = percent + '%';
      if (els.amount) els.amount.textContent = fmtAmount(state.shownCurrent);
      if (els.goal) els.goal.textContent = fmtGoal(state.shownGoal);
      if (els.fill) els.fill.style.width = (p * 100).toFixed(2) + '%';
      if (els.tip) {
        els.tip.style.left = (p * 100).toFixed(2) + '%';
        els.tip.style.opacity = p > 0.001 ? '1' : '0';
      }

      var done = state.shownGoal > 0 && state.shownCurrent >= state.shownGoal - 0.01;
      if (els.root) els.root.classList.toggle('is-complete', done);
    }

    function animate() {
      state.raf = null;
      if (state.destroyed || !state.ready) return;

      var dc = state.current - state.shownCurrent;
      var dg = state.goal - state.shownGoal;

      if (Math.abs(dc) < 0.01 && Math.abs(dg) < 0.01) {
        state.shownCurrent = state.current;
        state.shownGoal = state.goal;
        render();
        return;
      }

      state.shownCurrent += dc * 0.16;
      state.shownGoal += dg * 0.16;
      render();
      state.raf = requestAnimationFrame(animate);
    }

    function kick() {
      if (state.raf !== null) return;
      state.raf = requestAnimationFrame(animate);
    }

    function init() {
      state.destroyed = false;
      state.active = true;
      cacheEls();
      applyColor(state.color);
      setTitle(state.title);
      render();
      kick();
    }

    function setActive(value) {
      state.active = !!value;
      if (state.active) cacheEls();
    }

    function setState(current, goal) {
      var c = Number(current);
      var g = Number(goal);
      if (Number.isFinite(c) && c >= 0) state.current = c;
      if (Number.isFinite(g) && g > 0) state.goal = g;
      if (!state.ready) return;
      kick();
    }

    function setTitle(value) {
      var next = (typeof value === 'string' && value.trim()) ? value.trim().slice(0, 160) : 'Donation Goal';
      state.title = next;
      if (els.title) els.title.textContent = next;
    }

    function applyColor(value) {
      var c = hexToRgb(value);
      if (!c) return;
      state.color = toHex(c);
      var root = els.root || $('donation-goal-theme-root');
      if (!root) return;
      var soft = mix(c, { r: 255, g: 255, b: 255 }, 0.46);
      var deep = mix(c, { r: 0, g: 0, b: 0 }, 0.46);
      root.style.setProperty('--luxe-accent', toHex(c));
      root.style.setProperty('--luxe-accent-rgb', Math.round(c.r) + ', ' + Math.round(c.g) + ', ' + Math.round(c.b));
      root.style.setProperty('--luxe-accent-soft', toHex(soft));
      root.style.setProperty('--luxe-accent-deep', toHex(deep));
    }

    function destroy() {
      state.destroyed = true;
      state.active = false;
      if (state.raf !== null) {
        cancelAnimationFrame(state.raf);
        state.raf = null;
      }
      els = {};
      state.ready = false;
    }

    global.DonationGoalLuxeEngine = {
      init: init,
      setActive: setActive,
      setState: setState,
      setTitle: setTitle,
      applyColor: applyColor,
      destroy: destroy
    };
  })(window);
})();
