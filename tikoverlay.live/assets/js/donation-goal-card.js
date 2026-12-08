/* ============================================================
   Goal Cards — KurdOverlay
   Style-picker modal + theme label sync for the goal cards
   (donation / follow / like / gift).
   The card markup lives in the SPA bundle; this file only adds the
   picker modal and keeps the "current design" pill in sync.
   ============================================================ */
(function () {
  'use strict';

  var THEME_META = {
    bar: { label: 'goals.designBar', fallback: 'الشريط' },
    cozy: { label: 'goals.designCozy', fallback: 'دافئ' },
    potion: { label: 'goals.designPotion', fallback: 'الجرعة' },
    potion3: { label: 'goals.designPotion3', fallback: 'الجرعة ٣' },
    potion5: { label: 'goals.designPotion5', fallback: 'الجرعة ٥' },
    bottle: { label: 'goals.designBottle', fallback: 'الزجاجة' },
    heart: { label: 'goals.designHeart', fallback: 'القلب' },
    heartglass: { label: 'goals.designHeartglass', fallback: 'القلب الزجاجي' },
    moon: { label: 'goals.designMoon', fallback: 'القمر' },
    star: { label: 'goals.designStar', fallback: 'النجمة' },
    sun: { label: 'goals.designSun', fallback: 'الشمس' },
    luxe: { label: 'goals.designLuxe', fallback: 'فخم' },
    tik: { label: 'goals.designTik', fallback: 'تيك' }
  };

  // Each entry mirrors one card in the SPA bundle.
  var GOALS = [
    {
      id: 'follow',
      prefix: 'followGoal',
      widget: 'follow-goal',
      apiKey: 'follow-goal',
      event: 'follow_goal_settings',
      cycle: 'cycleFollowGoalTheme',
      pickerTitle: 'goals.pickFollowDesign',
      pickerTitleFallback: 'اختر تصميم هدف المتابعين',
      themes: ['bar', 'bottle', 'potion', 'potion3', 'potion5', 'cozy', 'heart', 'moon', 'star', 'sun']
    },
    {
      id: 'like',
      prefix: 'likeGoal',
      widget: 'like-goal',
      apiKey: 'like-goal',
      event: 'like_goal_settings',
      cycle: 'cycleLikeGoalTheme',
      pickerTitle: 'goals.pickLikeDesign',
      pickerTitleFallback: 'اختر تصميم هدف الإعجابات',
      themes: ['bar', 'heart', 'heartglass', 'moon', 'star', 'sun', 'potion', 'potion3', 'potion5', 'cozy']
    },
    {
      id: 'gift',
      prefix: 'giftGoal',
      widget: 'gift-goal',
      apiKey: 'gift-goal',
      event: 'gift_goal_settings',
      cycle: 'cycleGiftGoalTheme',
      pickerTitle: 'goals.pickGiftDesign',
      pickerTitleFallback: 'اختر تصميم هدف الهدايا',
      themes: ['bar', 'tik', 'potion', 'potion3', 'potion5', 'cozy', 'heart', 'moon', 'star', 'sun']
    }
  ];

  var MESSAGE_SOURCE = 'tikoverlay-goals-dashboard';
  var syncTokens = {};

  function t(key, fallback) {
    try {
      if (window.i18n && typeof window.i18n.t === 'function') {
        var v = window.i18n.t(key);
        if (v && v !== key) return v;
      }
    } catch (e) { /* ignore */ }
    return fallback;
  }

  function themeItem(key) {
    return Object.prototype.hasOwnProperty.call(THEME_META, key) ? THEME_META[key] : null;
  }

  function el(goal, suffix) {
    return document.getElementById(goal.prefix + suffix);
  }

  function currentTheme(goal) {
    var pill = el(goal, 'StyleCurrent');
    var key = pill && pill.getAttribute('data-theme');
    return themeItem(key) ? key : 'bar';
  }

  function setThemeLabel(goal, key) {
    var pill = el(goal, 'StyleCurrent');
    if (!pill) return;
    var item = themeItem(key) || themeItem('bar');
    pill.setAttribute('data-theme', item.key || key || 'bar');
    pill.setAttribute('data-i18n', item.label);
    pill.textContent = t(item.label, item.fallback);
  }

  function parseUid(goal) {
    var input = el(goal, 'OverlayUrl');
    var v = input ? String(input.value || '') : '';
    var m = /[?&]uid=([^&]+)/.exec(v);
    return m ? decodeURIComponent(m[1]) : '';
  }

  function apiBase() {
    return (window.ENV_CONFIG && window.ENV_CONFIG.API_URL) || window.location.origin;
  }

  function syncFromServer(goal) {
    var uid = parseUid(goal);
    if (!uid) return;
    var token = (syncTokens[goal.id] || 0) + 1;
    syncTokens[goal.id] = token;
    fetch(apiBase() + '/api/widget/' + goal.apiKey + '/' + encodeURIComponent(uid) + '/settings')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (settings) {
        // A theme chosen after this request started wins over the stale response.
        if (token !== syncTokens[goal.id]) return;
        if (settings && typeof settings.theme_key === 'string' && themeItem(settings.theme_key)) {
          setThemeLabel(goal, settings.theme_key);
          markActive(goal, settings.theme_key);
        }
      })
      .catch(function () { /* silent */ });
  }

  function markActive(goal, key) {
    var grid = el(goal, 'StyleGrid');
    if (!grid) return;
    var active = key || currentTheme(goal);
    Array.prototype.forEach.call(grid.querySelectorAll('.ko-dg-style-card'), function (card) {
      card.classList.toggle('is-active', card.getAttribute('data-theme') === active);
    });
    // Keep the "selected design" chip in the modal header in sync.
    var chip = el(goal, 'StyleCurrentModal');
    if (chip) {
      var item = themeItem(active);
      var name = chip.querySelector('span');
      if (name) name.textContent = item ? t(item.label, item.fallback) : active;
      chip.setAttribute('data-theme', active);
    }
  }

  function ensureModal(goal) {
    if (el(goal, 'StylePickerModal')) return;
    var title = t(goal.pickerTitle, goal.pickerTitleFallback);
    var html =
      '<div class="modal-overlay ko-dg-style-modal" id="' + goal.prefix + 'StylePickerModal">' +
        '<div class="modal-content ko-dg-style-modal__content">' +
          '<div class="modal-header">' +
            '<div class="ko-dg-style-modal__title" data-i18n="' + goal.pickerTitle + '">' + title + '</div>' +
            '<div class="ko-dg-style-modal__current" id="' + goal.prefix + 'StyleCurrentModal">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>' +
              '<span></span>' +
            '</div>' +
            '<button type="button" class="modal-close" onclick="window.' + closeFn(goal) + '()" aria-label="close">&times;</button>' +
          '</div>' +
          '<div class="modal-body">' +
            '<div class="ko-dg-style-grid" id="' + goal.prefix + 'StyleGrid"></div>' +
          '</div>' +
        '</div>' +
      '</div>';
    var root = document.getElementById('modal-root') || document.body;
    root.insertAdjacentHTML('beforeend', html);
  }

  function buildGrid(goal) {
    var grid = el(goal, 'StyleGrid');
    if (!grid || grid.getAttribute('data-built') === '1') return;
    var base = window.location.origin + '/widgets/goals/' + goal.widget + '/index.html?mock=1';

    grid.innerHTML = goal.themes.map(function (key) {
      var item = themeItem(key);
      var label = item ? t(item.label, item.fallback) : key;
      return '<div class="ko-dg-style-card" data-theme="' + key + '" role="button" tabindex="0">' +
        '<div class="ko-dg-style-card__radio"></div>' +
        '<div class="ko-dg-style-card__preview" data-src="' + base + '"></div>' +
        '<div class="ko-dg-style-card__label">' + label + '</div>' +
      '</div>';
    }).join('');

    Array.prototype.forEach.call(grid.querySelectorAll('.ko-dg-style-card'), function (card) {
      card.addEventListener('click', function () {
        chooseTheme(goal, card.getAttribute('data-theme'));
      });
      card.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          chooseTheme(goal, card.getAttribute('data-theme'));
        }
      });
    });

    grid.setAttribute('data-built', '1');
  }

  function mountPreviews(goal) {
    var grid = el(goal, 'StyleGrid');
    if (!grid) return;
    if (!goal._timers) goal._timers = [];
    var boxes = grid.querySelectorAll('.ko-dg-style-card__preview[data-src]');
    Array.prototype.forEach.call(boxes, function (box, index) {
      if (box.getAttribute('data-mounted') === '1') return;
      box.setAttribute('data-mounted', '1');
      var timer = setTimeout(function () {
        var card = box.parentElement;
        var theme = card ? card.getAttribute('data-theme') : 'bar';
        var frame = document.createElement('iframe');
        frame.setAttribute('scrolling', 'no');
        frame.setAttribute('title', theme);
        frame.addEventListener('load', function () {
          postTheme(goal, frame, theme);
          // The widget may still be booting; confirm the theme once more so
          // every thumbnail always shows its own design.
          setTimeout(function () { postTheme(goal, frame, theme); }, 500);
        });
        frame.src = box.getAttribute('data-src') + '&theme=' + encodeURIComponent(theme);
        box.appendChild(frame);
      }, index * 140);
      goal._timers.push(timer);
    });
  }

  function postTheme(goal, frame, theme) {
    try {
      if (frame && frame.contentWindow) {
        frame.contentWindow.postMessage({
          source: MESSAGE_SOURCE,
          type: 'goal_setup',
          event: goal.event,
          data: { theme_key: theme }
        }, '*');
      }
    } catch (e) { /* ignore */ }
  }

  function unmountPreviews(goal) {
    if (goal._timers) {
      goal._timers.forEach(function (id) { clearTimeout(id); });
      goal._timers = [];
    }
    var grid = el(goal, 'StyleGrid');
    if (!grid) return;
    Array.prototype.forEach.call(grid.querySelectorAll('.ko-dg-style-card__preview'), function (box) {
      box.innerHTML = '';
      box.removeAttribute('data-mounted');
    });
  }

  function chooseTheme(goal, key) {
    if (!themeItem(key) || goal.themes.indexOf(key) === -1) return;
    syncTokens[goal.id] = (syncTokens[goal.id] || 0) + 1;
    setThemeLabel(goal, key);
    markActive(goal, key);

    // Update the live card preview right away (even if the cycle fn is busy).
    var preview = document.getElementById(goal.prefix + 'Preview');
    postTheme(goal, preview, key);

    try {
      if (typeof window[goal.cycle] === 'function') {
        window[goal.cycle](0, key);
      }
    } catch (e) { /* ignore */ }

    setTimeout(function () { closeModal(goal); }, 220);
  }

  function openModal(goal) {
    ensureModal(goal);
    buildGrid(goal);
    markActive(goal);
    syncFromServer(goal);
    var modal = el(goal, 'StylePickerModal');
    if (modal) modal.classList.add('active');
    mountPreviews(goal);
  }

  function closeModal(goal) {
    var modal = el(goal, 'StylePickerModal');
    if (modal) modal.classList.remove('active');
    unmountPreviews(goal);
  }

  function cap(s) {
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function openFn(goal) { return 'open' + cap(goal.prefix) + 'StylePicker'; }
  function closeFn(goal) { return 'close' + cap(goal.prefix) + 'StylePicker'; }
  function setFn(goal) { return 'set' + cap(goal.prefix) + 'Style'; }

  GOALS.forEach(function (goal) {
    window[openFn(goal)] = function () { openModal(goal); };
    window[closeFn(goal)] = function () { closeModal(goal); };
    window[setFn(goal)] = function (key) { chooseTheme(goal, key); };
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      GOALS.forEach(function (goal) { closeModal(goal); });
    }
  });

  document.addEventListener('click', function (e) {
    var target = e.target;
    var btn = target && target.closest ? target.closest('.ko-dg-copy') : null;
    if (btn) {
      btn.classList.add('is-copied');
      setTimeout(function () { btn.classList.remove('is-copied'); }, 1700);
      setTimeout(function () {
        try {
          if (typeof window.showToast === 'function') {
            window.showToast(t('common.copied', 'تم النسخ'), 'success', 1800);
          }
        } catch (err) { /* ignore */ }
      }, 80);
    }
    if (target && target.closest) {
      if (target.closest('#followGoalDemoFillBtn')) {
        fgPlayDemo();
      } else if (target.closest('#followGoalResetBtn')) {
        fgAfterReset();
      } else if (target.closest('#followGoalSaveBtn')) {
        // goal value may have changed: re-read after the save lands
        [900, 2200, 4200].forEach(function (delay) { setTimeout(fgLoad, delay); });
      }
    }
  });

  /* ---------- Follow Goal 3D gauge (dashboard) ----------
     A read-only mirror of the real goal values. It uses the same
     settings endpoint as the widget; the widget itself, its themes
     and the TikTok data pipeline are left untouched. */
  var FG = {
    el: null,
    uid: '',
    goal: 0,
    current: 0,
    shownCurrent: 0,
    shownGoal: 0,
    complete: null,
    raf: 0,
    timer: 0,
    token: 0
  };

  function fgEls() {
    var gauge = document.getElementById('followGoalGauge');
    if (!gauge) return null;
    return {
      gauge: gauge,
      current: document.getElementById('followGoalGaugeCurrent'),
      goal: document.getElementById('followGoalGaugeGoal'),
      percent: document.getElementById('followGoalGaugePercent'),
      fill: document.getElementById('followGoalGaugeFill'),
      track: document.getElementById('followGoalGaugeTrack')
    };
  }

  function fgNum(n) {
    var v = Math.round(Number(n) || 0);
    try { return v.toLocaleString('en-US'); } catch (e) { return String(v); }
  }

  function fgPaint(current, goal, percent) {
    var els = fgEls();
    if (!els) return;
    if (els.current) els.current.textContent = fgNum(current);
    if (els.goal) els.goal.textContent = fgNum(goal);
    if (els.percent) els.percent.textContent = String(Math.round(percent));
    if (els.fill) els.fill.style.width = Math.max(0, Math.min(100, percent)).toFixed(2) + '%';
    if (els.track) els.track.setAttribute('aria-valuenow', String(Math.round(percent)));
  }

  function fgRender(animate) {
    var els = fgEls();
    if (!els) return;
    var toC = FG.current;
    var toG = FG.goal > 0 ? FG.goal : 1;
    var pctTo = Math.max(0, Math.min(100, (toC / toG) * 100));
    var complete = FG.goal > 0 && toC >= FG.goal;

    function applyComplete(on) {
      if (FG.complete === on) return;
      FG.complete = on;
      els.gauge.classList.toggle('is-complete', on);
    }

    if (!animate) {
      FG.shownCurrent = toC;
      FG.shownGoal = toG;
      fgPaint(toC, toG, pctTo);
      applyComplete(complete);
      return;
    }

    var fromC = FG.shownCurrent;
    var fromG = FG.shownGoal || toG;
    if (fromC === toC && fromG === toG) {
      fgPaint(toC, toG, pctTo);
      applyComplete(complete);
      return;
    }

    if (FG.raf) cancelAnimationFrame(FG.raf);
    var start = 0;
    var dur = 950;
    var step = function (ts) {
      if (!start) start = ts;
      var t = Math.min(1, (ts - start) / dur);
      var e = 1 - Math.pow(1 - t, 3);
      var c = fromC + (toC - fromC) * e;
      var g = fromG + (toG - fromG) * e;
      var p = g > 0 ? (c / g) * 100 : 0;
      fgPaint(c, g, Math.min(100, p));
      if (t < 1) {
        FG.raf = requestAnimationFrame(step);
      } else {
        FG.raf = 0;
        FG.shownCurrent = toC;
        FG.shownGoal = toG;
        applyComplete(complete);
      }
    };
    FG.raf = requestAnimationFrame(step);
  }

  function fgLoad() {
    var els = fgEls();
    if (!els) return;
    var uid = parseUid({ prefix: 'followGoal' });
    if (!uid) {
      if (!FG.goal) FG.goal = 100;
      FG.uid = '';
      els.gauge.classList.remove('is-loading');
      fgRender(false);
      return;
    }
    var token = ++FG.token;
    fetch(apiBase() + '/api/widget/follow-goal/' + encodeURIComponent(uid) + '/settings', {
      headers: { Accept: 'application/json' }
    })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (s) {
        if (token !== FG.token || !s) return;
        var c = Number(s.current_value);
        var g = Number(s.goal_value);
        if (isFinite(c)) FG.current = Math.max(0, Math.round(c));
        if (isFinite(g) && g > 0) FG.goal = Math.round(g);
        FG.uid = uid;
        els.gauge.classList.remove('is-loading');
        fgRender(true);
      })
      .catch(function () {
        if (token !== FG.token) return;
        els.gauge.classList.remove('is-loading');
      });
  }

  // The demo button asks the overlay to fill 0 -> goal, then restores.
  // Mirror that movement locally and re-read the real values afterwards.
  function fgPlayDemo() {
    var els = fgEls();
    if (!els) return;
    var goal = FG.goal > 0 ? FG.goal : 100;
    FG.goal = goal;
    FG.current = 0;
    els.gauge.classList.remove('is-loading');
    fgRender(false);
    setTimeout(function () {
      FG.current = goal;
      fgRender(true);
    }, 90);
    [5200, 7000, 9200].forEach(function (delay) { setTimeout(fgLoad, delay); });
  }

  // Reset asks for a confirmation first, so we only re-read the real
  // value instead of guessing what the user picked.
  function fgAfterReset() {
    [700, 1800, 3200].forEach(function (delay) { setTimeout(fgLoad, delay); });
  }

  function fgBoot() {
    var gauge = document.getElementById('followGoalGauge');
    if (!gauge || FG.el === gauge) return;
    FG.el = gauge;
    FG.complete = null;
    [500, 1300, 2800, 5200, 8000].forEach(function (delay) { setTimeout(fgLoad, delay); });
    if (!FG.timer) {
      FG.timer = setInterval(function () {
        if (!document.hidden) fgLoad();
      }, 20000);
    }
    setTimeout(function () {
      var current = document.getElementById('followGoalGauge');
      if (current) current.classList.remove('is-loading');
    }, 7000);
  }

  // The goals view is mounted by the SPA bundle after this script runs,
  // so watch for the card instead of assuming it exists at boot.
  function fgWatch() {
    if (typeof MutationObserver !== 'function') {
      fgBoot();
      return;
    }
    var observer = new MutationObserver(function () {
      if (document.getElementById('followGoalGauge')) fgBoot();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    fgBoot();
  }

  function boot() {
    GOALS.forEach(function (goal) {
      ensureModal(goal);
      setThemeLabel(goal, currentTheme(goal));
    });
    // The bundle fills the overlay URLs after auth resolves; retry a few times.
    [400, 1200, 2600, 5000].forEach(function (delay) {
      setTimeout(function () {
        GOALS.forEach(function (goal) { syncFromServer(goal); });
      }, delay);
    });
    // The overlay URLs can land later than those first retries (slow auth or a
    // slow bundle), which used to leave the "current design" pill on its
    // default value. Keep polling for a while so the pill always shows the
    // design that is actually saved on the server.
    var syncTries = 0;
    var syncTimer = setInterval(function () {
      syncTries += 1;
      GOALS.forEach(function (goal) { syncFromServer(goal); });
      if (syncTries >= 20) clearInterval(syncTimer);
    }, 2000);
    fgWatch();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) {
      GOALS.forEach(function (goal) { syncFromServer(goal); });
      fgLoad();
    }
  });
})();
