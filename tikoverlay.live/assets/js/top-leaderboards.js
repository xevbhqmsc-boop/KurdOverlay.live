/* KurdOverlay — قوائم المتصدرين (Leaderboards) studio. Free for everyone. */
(function () {
  'use strict';

  var STORAGE_KEY = 'kurdoverlay_top_leaderboards_v1';
  var VERSION = '20261124i';

  var DESIGNS = [
    { id: 'egypt', name: 'مصر', flag: '🇪🇬', gradient: 'linear-gradient(180deg,#CE1126 0 33%,#fff 33% 67%,#111 67%)', tab: 'arab' },
    { id: 'iraq', name: 'العراق', flag: '🇮🇶', gradient: 'linear-gradient(180deg,#CE1126 0 33%,#fff 33% 67%,#007A3D 67%)', tab: 'arab' },
    { id: 'morocco', name: 'المغرب', flag: '🇲🇦', gradient: 'linear-gradient(90deg,#6f0917,#9d1020 30%,#d61b32 60%,#ff344f)', tab: 'arab' },
    { id: 'qatar', name: 'قطر', flag: '🇶🇦', gradient: 'linear-gradient(90deg,#8A1538,#a51b47)', tab: 'arab' },
    { id: 'jordan', name: 'الأردن', flag: '🇯🇴', gradient: 'linear-gradient(180deg,#000 0 33%,#fff 33% 67%,#007A3D 67%)', tab: 'arab' },
    { id: 'kurdistan', name: 'كردستان', flag: '☀️', gradient: 'linear-gradient(180deg,#ED2024 0 33%,#fff 33% 67%,#278E43 67%)', tab: 'arab' },
    { id: 'syria', name: 'سوريا', flag: '🇸🇾', gradient: 'linear-gradient(180deg,#009A44 0 33%,#fff 33% 67%,#111 67%)', tab: 'arab' },
    { id: 'saudi', name: 'السعودية', flag: '🇸🇦', gradient: 'linear-gradient(135deg,#0b3d24,#165d31 55%,#0e4527)', tab: 'arab' },
    { id: 'uae', name: 'الإمارات', flag: '🇦🇪', gradient: 'linear-gradient(180deg,#00843D 0 33%,#fff 33% 67%,#111 67%)', tab: 'arab' },
    { id: 'lebanon', name: 'لبنان', flag: '🇱🇧', gradient: 'linear-gradient(180deg,#EE161F 0 27%,#fff 27% 73%,#EE161F 73%)', tab: 'arab' }
  ];

  var TABS = [
    { id: 'basic', label: 'التصاميم الأساسية', count: 32 },
    { id: 'spotlight', label: 'منصات الأضواء', count: 68, isNew: true },
    { id: 'games', label: 'الألعاب', count: 10 },
    { id: 'arab', label: 'الدول العربية والشرق الأوسط', count: 10 },
    { id: 'europe', label: 'أوروبا', count: 12 },
    { id: 'latam', label: 'أمريكا اللاتينية', count: 10 }
  ];

  var TYPES = {
    top_likes: { name: 'أكبر المعجبين', metric: 'أكبر المعجبين', path: '/widgets/top-likes/index.html', title: 'Top Likes' },
    top_gifters: { name: 'أكبر المهدين', metric: 'أكبر المهدين', path: '/widgets/top-gifters/index.html', title: 'Top Gifters' },
    top_combined: { name: 'المجمّع (لايكات + هدايا)', metric: 'المجمّع', path: '/widgets/top-combined/index.html', title: 'Top Combined' }
  };

  var ANIMATIONS = [
    { id: 'none', label: 'بدون' }, { id: 'glow', label: 'توهج' }, { id: 'wave', label: 'موجة' },
    { id: 'bounce', label: 'قفزة' }, { id: 'flicker', label: 'وميض نيون' }, { id: 'typewriter', label: 'آلة كاتبة' },
    { id: 'rainbow', label: 'قوس قزح' }, { id: 'shimmer', label: 'لمعان' }, { id: 'aurora', label: 'شفق' },
    { id: 'pulse', label: 'نبض' }, { id: 'rise', label: 'صعود' }, { id: 'flip', label: 'انقلاب' },
    { id: 'swing', label: 'تأرجح' }, { id: 'twinkle', label: 'تلألؤ' }, { id: 'glitch', label: 'تشويش' },
    { id: 'jelly', label: 'هلام' }, { id: 'stamp', label: 'ختم' }, { id: 'float', label: 'طفو' },
    { id: 'wiggle', label: 'هزّة' }, { id: 'spin', label: 'دوران' }, { id: 'heartbeat', label: 'نبض القلب' }
  ];
  var CHAR_ANIMS = { wave: 1, bounce: 1, rise: 1, flip: 1, wiggle: 1, spin: 1 };

  var FONTS = [
    { id: 'Inter', label: 'Inter', stack: 'Inter, Arial, sans-serif' },
    { id: 'Cairo', label: 'Cairo', stack: 'Cairo, Arial, sans-serif' },
    { id: 'Thmanyah Sans', label: 'Thmanyah Sans', stack: "'Thmanyah Sans', Arial, sans-serif" },
    { id: 'Orbitron', label: 'Orbitron', stack: 'Orbitron, Arial, sans-serif' }
  ];

  var DEFAULT_SETTINGS = {
    type: 'top_likes',
    design: 'oman',
    title: 'Top Gifters',
    direction: 'rtl',
    count: 5,
    font: 'Inter',
    nameColor: '#ffffff',
    valueColor: '#fbbf24',
    customNameSize: false,
    nameSize: 24,
    animation: 'none',
    showTitle: false,
    crown: true,
    avatarsOnly: false,
    rotate: false,
    autoDecay: false,
    decayPercent: 10
  };

  var DEFAULT_LISTS = [
    { id: 'top-gifters', name: 'Top Gifters', type: 'top_likes', metric: 'أكبر المعجبين', builtin: true },
    { id: 'top-gifters-real', name: 'أكبر المهدين', type: 'top_gifters', metric: 'أكبر المهدين', builtin: true },
    { id: 'top-combined', name: 'المجمّع', type: 'top_combined', metric: 'المجمّع', builtin: true }
  ];

  var state = loadState();
  var activeTab = 'arab';
  var rotationTimer = null;
  var rotationIndex = 0;
  var originalRender = null;
  var originalMount = null;
  var originalUnmount = null;

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function $(id) { return document.getElementById(id); }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  function uid() {
    try { return window.TIKOVERLAY_USER_ID || (window.authManager && window.authManager.currentUser && window.authManager.currentUser.id) || ''; } catch (e) { return ''; }
  }

  function loadState() {
    var raw = null;
    try { raw = localStorage.getItem(STORAGE_KEY); } catch (e) {}
    var s = null;
    if (raw) { try { s = JSON.parse(raw); } catch (e) {} }
    if (!s || !Array.isArray(s.lists) || !s.lists.length) {
      s = { activeId: DEFAULT_LISTS[0].id, lists: clone(DEFAULT_LISTS), settings: {} };
      s.lists.forEach(function (l) { s.settings[l.id] = Object.assign(clone(DEFAULT_SETTINGS), defaultForList(l)); });
    }
    s.settings = s.settings || {};
    s.lists.forEach(function (l) { s.settings[l.id] = Object.assign(clone(DEFAULT_SETTINGS), s.settings[l.id] || {}, defaultForList(l)); });
    if (!s.lists.some(function (l) { return l.id === s.activeId; })) s.activeId = s.lists[0].id;
    return s;
  }

  function defaultForList(list) {
    return {
      type: list.type || 'top_likes',
      title: (TYPES[list.type] && TYPES[list.type].title) || 'Top Gifters',
      design: 'oman'
    };
  }

  function saveState() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {} }

  function activeList() {
    for (var i = 0; i < state.lists.length; i++) if (state.lists[i].id === state.activeId) return state.lists[i];
    return state.lists[0];
  }

  function currentSettings() { return state.settings[state.activeId] || (state.settings[state.activeId] = clone(DEFAULT_SETTINGS)); }
  function designById(id) { for (var i = 0; i < DESIGNS.length; i++) if (DESIGNS[i].id === id) return DESIGNS[i]; return DESIGNS[0]; }
  function fontStack(id) { for (var i = 0; i < FONTS.length; i++) if (FONTS[i].id === id) return FONTS[i].stack; return FONTS[0].stack; }

  function icon(name) {
    var common = 'xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
    var paths = {
      trophy: '<path d="M10 14.66v1.626a2 2 0 0 1-.976 1.696A5 5 0 0 0 7 21.978"/><path d="M14 14.66v1.626a2 2 0 0 0 .976 1.696A5 5 0 0 1 17 21.978"/><path d="M18 9h1.5a1 1 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z"/><path d="M6 9H4.5a1 1 0 0 1 0-5H6"/>',
      sparkles: '<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/><path d="M20 2v4"/><path d="M22 4h-4"/><circle cx="4" cy="20" r="2"/>',
      copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
      trash: '<path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>',
      plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
      save: '<path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0 1 1h7"/>',
      palette: '<path d="M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z"/><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/>',
      eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
      crown: '<path d="M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.734H5.81a1 1 0 0 1-.957-.734L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294z"/><path d="M5 21h14"/>',
      user: '<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>',
      refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
      bulb: '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1.2.5 2.5 1.5 3.5.8.8 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
      search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
      check: '<path d="M20 6 9 17l-5-5"/>',
      close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
      heading: '<path d="M6 12h12"/><path d="M6 20V4"/><path d="M18 20V4"/>'
    };
    return '<svg ' + common + ' aria-hidden="true">' + (paths[name] || paths.sparkles) + '</svg>';
  }

  function buildWidgetUrl(settings) {
    var type = TYPES[settings.type] ? settings.type : 'top_likes';
    var def = TYPES[type];
    var base = location.origin + def.path;
    var qs = new URLSearchParams();
    qs.set('v', VERSION);
    var user = uid();
    if (user) qs.set('uid', user);
    qs.set('title', settings.title || def.title);
    qs.set('dir', settings.direction || 'rtl');
    qs.set('limit', String(settings.count || 5));
    qs.set('font', settings.font || 'Inter');
    qs.set('nameColor', settings.nameColor || '#ffffff');
    qs.set('valueColor', settings.valueColor || '#fbbf24');
    if (settings.customNameSize) qs.set('nameSize', String(settings.nameSize || 24));
    if (settings.animation && settings.animation !== 'none') qs.set('anim', settings.animation);
    qs.set('showTitle', settings.showTitle ? '1' : '0');
    qs.set('crown', settings.crown ? '1' : '0');
    qs.set('avatarsOnly', settings.avatarsOnly ? '1' : '0');
    if (settings.autoDecay) { qs.set('autoDecay', '1'); qs.set('decayPercent', String(settings.decayPercent || 10)); }
    return base + '?' + qs.toString();
  }

  function designOptions(selected) {
    return DESIGNS.map(function (d) {
      return '<option value="' + d.id + '"' + (d.id === selected ? ' selected' : '') + '>' + esc(d.name) + ' ' + d.flag + '</option>';
    }).join('');
  }

  function renderDesigns() {
    var settings = currentSettings();
    var q = ($('lbDesignSearch') && $('lbDesignSearch').value || '').trim().toLowerCase();
    var items = DESIGNS.filter(function (d) {
      if (activeTab !== 'arab') return false;
      return !q || d.name.toLowerCase().indexOf(q) >= 0 || d.id.indexOf(q) >= 0;
    });
    if (!items.length) return '<div class="lb-empty">لا توجد تصاميم مطابقة في هذا القسم.</div>';
    return items.map(function (d) {
      var selected = d.id === settings.design;
      return '<button type="button" class="lb-design' + (selected ? ' is-selected' : '') + '" data-design="' + d.id + '" aria-pressed="' + selected + '" style="--flag:' + d.gradient + '">' +
        '<span class="lb-design-prev"><span class="lb-flag"></span><span class="lb-emoji">' + d.flag + '</span></span>' +
        '<span class="lb-design-name"><span class="truncate">' + esc(d.name) + '</span>' + (selected ? icon('check').replace('<svg ', '<svg class="lb-check" ') : '') + '</span>' +
        '</button>';
    }).join('');
  }

  function fxSample(anim) {
    if (CHAR_ANIMS[anim]) {
      return 'N<span style="--i:0">o</span><span style="--i:1">v</span><span style="--i:2">a</span>';
    }
    return 'Nova';
  }

  function renderAnimations() {
    var selected = currentSettings().animation;
    return ANIMATIONS.map(function (a) {
      return '<button type="button" class="lb-fx' + (a.id === selected ? ' is-selected' : '') + '" data-anim="' + a.id + '" aria-pressed="' + (a.id === selected) + '">' +
        '<span class="lb-fx-stage"><span class="lb-fx-name lb-anim-' + a.id + '">' + fxSample(a.id) + '</span></span>' +
        '<span class="lb-fx-label"><span class="truncate">' + esc(a.label) + '</span>' + (a.id === selected ? icon('check').replace('<svg ', '<svg class="lb-check" ') : '') + '</span>' +
        '</button>';
    }).join('');
  }

  function renderSavedLists() {
    return state.lists.map(function (l) {
      var s = state.settings[l.id] || DEFAULT_SETTINGS;
      var d = designById(s.design);
      var active = l.id === state.activeId;
      var type = TYPES[l.type] || TYPES.top_likes;
      return '<div class="lb-list-item' + (active ? ' is-active' : '') + '">' +
        '<button type="button" class="lb-list-main" data-list="' + esc(l.id) + '">' +
          '<span class="lb-list-preview" style="--flag:' + d.gradient + '"><span class="lb-mini-flag"></span><span class="lb-mini-title">' + esc(s.title || l.name) + '</span></span>' +
          '<span class="lb-list-name">' + esc(l.name) + '</span>' +
          '<span class="lb-list-meta"><span class="lb-dot"></span><span>' + esc(l.metric || type.metric) + '</span><span>•</span><span>' + esc(s.count || 5) + ' عنصر</span></span>' +
        '</button>' +
        '<div class="lb-list-actions">' +
          '<button type="button" class="lb-btn lb-btn--sm lb-btn--block" data-copy-list="' + esc(l.id) + '">' + icon('copy') + '<span>نسخ الرابط</span></button>' +
          '<button type="button" class="lb-btn lb-btn--sm lb-btn--danger" data-delete-list="' + esc(l.id) + '" title="حذف القائمة">' + icon('trash') + '</button>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function renderStudio() {
    var s = currentSettings();
    var list = activeList();
    var type = TYPES[s.type] || TYPES.top_likes;
    var tabs = TABS.map(function (t) {
      return '<button type="button" class="lb-tab" role="tab" data-tab="' + t.id + '" aria-selected="' + (t.id === activeTab) + '">' +
        (t.id === activeTab ? '<span class="lb-dot" style="background:var(--lb-primary)"></span>' : '') +
        esc(t.label) + '<span class="lb-count">' + t.count + '</span>' + (t.isNew ? '<span class="lb-new">جديد</span>' : '') +
      '</button>';
    }).join('');

    return '' +
      '<div class="lb-studio">' +
        '<div class="lb-hint-wrap"><button type="button" class="lb-hint" id="lbHintBtn">' + icon('bulb') + '<span>الدليل</span></button></div>' +
        '<div class="lb-help-panel" id="lbHelpPanel" hidden>' +
          '<strong>دليل سريع:</strong> اختر قائمة من «قوائم المتصدرين لديك»، ثم اضبط النوع والتصميم والعنوان والألوان والحركة. ' +
          'اضغط «حفظ القائمة»، ثم انسخ الرابط وأضفه كمصدر متصفح في OBS أو LIVE Studio. كل الميزات مجانية بالكامل.' +
        '</div>' +

        '<section class="lb-hero">' +
          '<div class="lb-hero-inner">' +
            '<div class="lb-hero-title-wrap">' +
              '<div class="lb-hero-icon">' + icon('trophy') + '</div>' +
              '<div><h1>قوائم المتصدرين (Leaderboards)</h1><p>أنشئ واضبط قوائم مباشرة لأكبر المعجبين والمهدين في الوقت الحقيقي. اعرض الترتيب النشط مباشرة على أوفرلاي بثك.</p></div>' +
            '</div>' +
            '<div class="lb-hero-tags"><span class="lb-chip lb-chip--free">' + icon('check') + ' مجاني بالكامل</span><span class="lb-chip">تحديث مباشر</span><span class="lb-chip">OBS Browser Source</span></div>' +
          '</div>' +
        '</section>' +

        '<div class="lb-layout">' +
          '<div class="lb-col">' +
            '<section class="lb-card lb-feature-card">' +
              '<div class="lb-feature-inner">' +
                '<div class="lb-feature-icon">' + icon('sparkles') + '</div>' +
                '<div class="lb-feature-copy">' +
                  '<div class="lb-feature-badges"><span class="lb-badge lb-badge--accent">اصنعها على ذوقك</span><span class="lb-badge lb-badge--free">مجاني — بلا قفل</span></div>' +
                  '<h3>قائمة متصدرين مخصصة</h3>' +
                  '<p>صمّم قائمتك الخاصة بخلفية لوحة اسم متحركة وإطارات للصور الرمزية. كل التصاميم والحركات متاحة بدون اشتراك.</p>' +
                '</div>' +
                '<button type="button" class="lb-btn lb-btn--primary" id="lbOpenWizard">' + icon('sparkles') + ' افتح المعالج</button>' +
              '</div>' +
            '</section>' +

            '<section class="lb-card">' +
              '<div class="lb-card-head"><div><h3>' + icon('refresh') + ' قوائم المتصدرين لديك</h3><p>اختر قائمة لتخصيص تصميمها أو نسخ رابط مصدرها في OBS.</p></div><span class="lb-chip">' + state.lists.length + ' مُعدّة</span></div>' +
              '<div class="lb-card-body">' +
                '<div class="lb-saved-list">' + renderSavedLists() + '</div>' +
                '<div style="padding-top:12px"><button type="button" class="lb-btn lb-btn--ghost" id="lbAddList">' + icon('plus') + ' قائمة متصدرين جديدة</button></div>' +
              '</div>' +
            '</section>' +

            '<section class="lb-card" id="top-designs">' +
              '<div class="lb-card-head"><div><h3>' + icon('palette') + ' تعديل القائمة: ' + esc(list.name) + '</h3></div><span class="lb-chip">' + esc(type.metric) + '</span></div>' +
              '<div class="lb-card-body">' +
                '<div class="lb-field">' +
                  '<label for="lbType">النوع</label>' +
                  '<select class="lb-select" id="lbType">' + Object.keys(TYPES).map(function (k) { return '<option value="' + k + '"' + (k === s.type ? ' selected' : '') + '>' + esc(TYPES[k].name) + '</option>'; }).join('') + '</select>' +
                '</div>' +

                '<div class="lb-divider"></div>' +

                '<div class="lb-field">' +
                  '<label>نمط التصميم</label>' +
                  '<p class="lb-hint-text">اختر تصميمًا — كل بطاقة تعرض معاينة مباشرة بعنوانك وألوانك وخطك.</p>' +
                  '<div class="lb-color-row"><span class="lb-input lb-input--search" style="display:flex;align-items:center;gap:8px">' + icon('search') + '<input class="lb-input lb-input--search" id="lbDesignSearch" type="search" placeholder="ابحث عن تصميم…" value="" style="border:0;background:transparent;padding:0;height:100%"></span></div>' +
                  '<div class="lb-tabs" role="tablist">' + tabs + '</div>' +
                  '<div class="lb-designs" id="lbDesigns" role="tabpanel">' + renderDesigns() + '</div>' +
                '</div>' +

                '<div class="lb-divider"></div>' +

                '<div class="lb-note">' +
                  '<div class="lb-note-icon">' + icon('palette') + '</div>' +
                  '<div><h4>لون لوحة المتصدرين</h4><p>ألوان هذا التصميم مدمجة في رسوماته ولا يمكن إعادة تلوينها. يمكنك التحكم أدناه بلون الاسم والقيمة والخط.</p></div>' +
                '</div>' +

                '<div class="lb-divider"></div>' +

                '<div class="lb-field">' +
                  '<label for="lbTitle">عنوان البطاقة (على البث)</label>' +
                  '<input class="lb-input" id="lbTitle" type="text" value="' + esc(s.title) + '">' +
                '</div>' +

                '<div class="lb-field" style="margin-top:14px">' +
                  '<label for="lbDirection">اتجاه القائمة</label>' +
                  '<select class="lb-select" id="lbDirection">' +
                    '<option value="rtl"' + (s.direction === 'rtl' ? ' selected' : '') + '>يمين ← يسار</option>' +
                    '<option value="ltr"' + (s.direction === 'ltr' ? ' selected' : '') + '>يسار ← يمين</option>' +
                  '</select>' +
                  '<p class="lb-hint-text">الجهة التي ترتكز إليها الأشرطة والصور. يُحفظ مع اللوحة — ومصادر الأوفرلاي المفتوحة تتحدث عند الحفظ.</p>' +
                '</div>' +

                '<div class="lb-field" style="margin-top:14px">' +
                  '<div class="lb-slider-head"><label for="lbCount">عدد العرض</label><span class="lb-value-pill" id="lbCountValue">' + s.count + ' عنصر</span></div>' +
                  '<input class="lb-range" id="lbCount" type="range" min="1" max="7" value="' + s.count + '">' +
                  '<p class="lb-hint-text">هذا التصميم يعرض حتى 7 مرتبة.</p>' +
                '</div>' +

                '<div class="lb-divider"></div>' +

                '<div class="lb-field">' +
                  '<label for="lbFont">نوع الخط</label>' +
                  '<select class="lb-select" id="lbFont">' + FONTS.map(function (f) { return '<option value="' + esc(f.id) + '"' + (f.id === s.font ? ' selected' : '') + '>' + esc(f.label) + '</option>'; }).join('') + '</select>' +
                '</div>' +

                '<div class="lb-grid-2" style="margin-top:14px">' +
                  '<div class="lb-field">' +
                    '<label>لون الاسم</label>' +
                    '<div class="lb-color-row">' +
                      '<div class="lb-color-swatch"><input type="color" id="lbNameColor" value="' + esc(s.nameColor) + '"><div class="lb-color-view" id="lbNameColorView" style="background:' + esc(s.nameColor) + '"></div></div>' +
                      '<input class="lb-input lb-input--mono" id="lbNameColorHex" type="text" value="' + esc(s.nameColor) + '">' +
                    '</div>' +
                  '</div>' +
                  '<div class="lb-field">' +
                    '<label>لون القيمة</label>' +
                    '<div class="lb-color-row">' +
                      '<div class="lb-color-swatch"><input type="color" id="lbValueColor" value="' + esc(s.valueColor) + '"><div class="lb-color-view" id="lbValueColorView" style="background:' + esc(s.valueColor) + '"></div></div>' +
                      '<input class="lb-input lb-input--mono" id="lbValueColorHex" type="text" value="' + esc(s.valueColor) + '">' +
                    '</div>' +
                  '</div>' +
                '</div>' +

                '<div class="lb-note" style="margin-top:14px">' +
                  '<div class="lb-switch-copy" style="flex:1">' +
                    '<strong>حجم اسم مخصص</strong>' +
                    '<small>تجاوز حجم نص الاسم للوحة بأكملها — ويتبعه عدد العملات أو اللايكات وأيقونته. إيقاف = الحجم الافتراضي للتصميم.</small>' +
                  '</div>' +
                  '<div style="display:flex;align-items:center;gap:8px"><input class="lb-toggle" type="checkbox" id="lbCustomNameSize"' + (s.customNameSize ? ' checked' : '') + '><input class="lb-input lb-input--mono" id="lbNameSize" type="number" min="10" max="64" value="' + s.nameSize + '" style="width:70px"' + (s.customNameSize ? '' : ' disabled') + '></div>' +
                '</div>' +

                '<div class="lb-divider"></div>' +

                '<div class="lb-field">' +
                  '<label>حركة الاسم</label>' +
                  '<p class="lb-hint-text">حركة على كل اسم، من نفس المجموعة التي تستخدمها بطاقات آخر الأحداث.</p>' +
                  '<div class="lb-fx-grid">' + renderAnimations() + '</div>' +
                '</div>' +

                '<div class="lb-divider"></div>' +

                '<div style="margin-bottom:10px"><h4 style="margin:0;font-size:14px">العرض</h4><p class="lb-hint-text">ما تعرضه اللوحة إلى جانب المراتب.</p></div>' +
                '<div class="lb-display-grid">' +
                  '<div class="lb-display-card' + (s.showTitle ? ' is-on' : '') + '"><div class="lb-switch-row"><span class="lb-switch-copy"><strong>إظهار عنوان الودجت</strong><small>عرض نص العنوان على الشاشة أثناء البث.</small></span><input class="lb-toggle" type="checkbox" id="lbShowTitle" aria-label="إظهار عنوان الودجت"' + (s.showTitle ? ' checked' : '') + '></div></div>' +
                  '<div class="lb-display-card' + (s.crown ? ' is-on' : '') + '"><div class="lb-switch-row"><span class="lb-switch-copy"><strong>تاج ذهبي للمرتبة الأولى</strong><small>ارسم أيقونة تاج ذهبي مميزة بجانب المركز الأول.</small></span><input class="lb-toggle" type="checkbox" id="lbCrown" aria-label="تاج ذهبي للمرتبة الأولى"' + (s.crown ? ' checked' : '') + '></div></div>' +
                  '<div class="lb-display-card' + (s.avatarsOnly ? ' is-on' : '') + '"><div class="lb-switch-row"><span class="lb-switch-copy"><strong>الصور فقط (إخفاء الأسماء)</strong><small>أخفِ اسم كل الصف وشريط الاسم — أظهر الصور والمرتبة والعدد فقط.</small></span><input class="lb-toggle" type="checkbox" id="lbAvatarsOnly" aria-label="الصور فقط"' + (s.avatarsOnly ? ' checked' : '') + '></div></div>' +
                '</div>' +

                '<div class="lb-divider"></div>' +

                '<div style="margin-bottom:10px"><h4 style="margin:0;font-size:14px">التناوب</h4><p class="lb-hint-text">اعرض لوحتين أو ثلاثًا بالتناوب على مصدر واحد في OBS أو LIVE Studio مع حركة تبديل بينها. (النوع أعلاه يحدد أيها يظهر أولًا.)</p></div>' +
                '<div class="lb-display-card' + (s.rotate ? ' is-on' : '') + '"><div class="lb-switch-row"><span class="lb-switch-copy"><strong>تناوب اللوحات على مصدر واحد</strong><small>يبدّل العرض بين قوائمك تلقائيًا كل 7 ثوانٍ.</small></span><input class="lb-toggle" type="checkbox" id="lbRotate" aria-label="تناوب اللوحات"' + (s.rotate ? ' checked' : '') + '></div></div>' +

                '<div class="lb-divider"></div>' +

                '<div style="margin-bottom:10px"><h4 style="margin:0;font-size:14px">التخفيض التلقائي للايكات</h4><p class="lb-hint-text">حافظ على حماس سباق أكبر المعجبين — خفّض عدد لايكات الجميع بشكل دوري. اللايكات فقط — الكوينز لا تُخفَّض أبدًا.</p></div>' +
                '<div class="lb-note">' +
                  '<div class="lb-switch-copy" style="flex:1"><strong>تفعيل التخفيض التلقائي</strong><small>في كل فترة يخسر كل معجب في القائمة المقدار المحدد أدناه.</small></div>' +
                  '<input class="lb-toggle" type="checkbox" id="lbAutoDecay"' + (s.autoDecay ? ' checked' : '') + '>' +
                '</div>' +
                '<div class="lb-field" style="margin-top:12px">' +
                  '<div class="lb-slider-head"><label for="lbDecayPercent">مقدار التخفيض</label><span class="lb-value-pill" id="lbDecayValue">' + s.decayPercent + '%</span></div>' +
                  '<input class="lb-range" id="lbDecayPercent" type="range" min="1" max="50" value="' + s.decayPercent + '"' + (s.autoDecay ? '' : ' disabled') + '>' +
                  '<p class="lb-hint-text">المشاهدون الذين يغادرون بثك يُخفَون تلقائيًا من قائمتي أكبر المعجبين وأكبر المهدين، ويظهرون من جديد بكامل عددهم فور عودتهم.</p>' +
                '</div>' +

                '<div class="lb-divider"></div>' +
                '<div style="display:flex;flex-wrap:wrap;gap:10px">' +
                  '<button type="button" class="lb-btn lb-btn--primary" id="lbSave">' + icon('save') + ' حفظ القائمة</button>' +
                  '<button type="button" class="lb-btn" id="lbCopyUrl">' + icon('copy') + ' نسخ رابط OBS</button>' +
                '</div>' +
              '</div>' +
            '</section>' +
          '</div>' +

          '<div class="lb-col lb-col--sticky">' +
            '<section class="lb-card lb-preview-card">' +
              '<div class="lb-card-head"><div><h3>' + icon('eye') + ' معاينة مباشرة</h3><p id="lbPreviewTitle">' + esc(s.title || list.name) + '</p></div><span class="lb-chip">Live</span></div>' +
              '<div class="lb-preview-surface"><iframe class="lb-preview-frame" id="lbPreviewFrame" title="معاينة مباشرة" allowtransparency="true" frameborder="0" src="about:blank"></iframe></div>' +
              '<div class="lb-preview-url"><input class="lb-input" id="lbStandaloneUrl" type="text" readonly value="' + esc(buildWidgetUrl(s)) + '"><button type="button" class="lb-btn lb-btn--sm" data-copy-url="lbStandaloneUrl">نسخ</button></div>' +
            '</section>' +
          '</div>' +
        '</div>' +

        '<div class="lb-modal" id="lbWizardModal" role="dialog" aria-modal="true" aria-label="معالج قائمة متصدرين جديدة">' +
          '<div class="lb-modal-card">' +
            '<div class="lb-modal-head"><h3>قائمة متصدرين جديدة</h3><button type="button" class="lb-modal-close" id="lbWizardClose" aria-label="إغلاق">&times;</button></div>' +
            '<div class="lb-modal-body">' +
              '<div class="lb-field"><label for="lbWizardName">اسم القائمة</label><input class="lb-input" id="lbWizardName" type="text" value="قائمة جديدة"></div>' +
              '<div class="lb-field"><label>النوع</label><div class="lb-wizard-options" id="lbWizardOptions">' + Object.keys(TYPES).map(function (k, i) { return '<button type="button" class="lb-wizard-option' + (i === 0 ? ' is-selected' : '') + '" data-wizard-type="' + k + '"><span>' + icon('trophy') + '</span><span><strong>' + esc(TYPES[k].name) + '</strong><small>' + esc(TYPES[k].metric) + '</small></span></button>'; }).join('') + '</div></div>' +
            '</div>' +
            '<div class="lb-modal-foot"><button type="button" class="lb-btn" id="lbWizardCancel">إلغاء</button><button type="button" class="lb-btn lb-btn--primary" id="lbWizardCreate">' + icon('plus') + ' إنشاء</button></div>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  var ANIM_CSS = '' +
    '.lb-anim-glow{animation:lbGlow 1.6s ease-in-out infinite}.lb-anim-wave span,.lb-anim-bounce span,.lb-anim-rise span,.lb-anim-flip span,.lb-anim-wiggle span,.lb-anim-spin span{display:inline-block}.lb-anim-wave span{animation:lbWave 1.1s ease-in-out infinite}.lb-anim-bounce span{animation:lbBounce 1s ease-in-out infinite}.lb-anim-flicker{animation:lbFlicker 1.4s steps(2,end) infinite}.lb-anim-typewriter{overflow:hidden;white-space:nowrap;border-inline-end:2px solid currentColor;animation:lbType 2s steps(12,end) infinite}.lb-anim-rainbow{animation:lbRainbow 2.5s linear infinite}.lb-anim-shimmer{background:linear-gradient(100deg,#fff 20%,#fbbf24 42%,#fff 64%);background-size:220% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:lbShimmer 1.8s linear infinite}.lb-anim-aurora{background:linear-gradient(100deg,#a7f3d0,#93c5fd,#c4b5fd,#a7f3d0);background-size:240% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:lbShimmer 3s linear infinite}.lb-anim-pulse,.lb-anim-heartbeat{animation:lbPulse 1s ease-in-out infinite}.lb-anim-heartbeat{animation-name:lbHeartbeat}.lb-anim-rise span{animation:lbRise 1s ease-in-out infinite}.lb-anim-flip span{animation:lbFlip 1.4s ease-in-out infinite}.lb-anim-swing{animation:lbSwing 1.4s ease-in-out infinite;transform-origin:center top}.lb-anim-twinkle{animation:lbTwinkle 1.2s ease-in-out infinite}.lb-anim-glitch{animation:lbGlitch 1.8s steps(2,end) infinite}.lb-anim-jelly{animation:lbJelly 1.2s ease-in-out infinite}.lb-anim-stamp{animation:lbStamp 1.2s ease-in-out infinite}.lb-anim-float{animation:lbFloat 2s ease-in-out infinite}.lb-anim-wiggle span{animation:lbWiggle .8s ease-in-out infinite}.lb-anim-spin span{animation:lbSpin 1.6s linear infinite}' +
    '@keyframes lbGlow{0%,100%{text-shadow:0 0 4px currentColor}50%{text-shadow:0 0 18px currentColor,0 0 34px currentColor}}@keyframes lbWave{0%,100%{transform:translateY(0)}50%{transform:translateY(-6px)}}@keyframes lbBounce{0%,100%{transform:translateY(0)}45%{transform:translateY(-9px)}70%{transform:translateY(2px)}}@keyframes lbFlicker{0%,100%{opacity:1}45%{opacity:.45}55%{opacity:1}65%{opacity:.3}}@keyframes lbType{0%{max-width:0}60%,100%{max-width:100%}}@keyframes lbRainbow{to{filter:hue-rotate(360deg)}}@keyframes lbShimmer{to{background-position:-220% 0}}@keyframes lbPulse{0%,100%{transform:scale(1)}50%{transform:scale(1.12)}}@keyframes lbHeartbeat{0%,100%{transform:scale(1)}20%{transform:scale(1.16)}40%{transform:scale(1)}60%{transform:scale(1.1)}}@keyframes lbRise{0%,100%{transform:translateY(0);opacity:.7}50%{transform:translateY(-7px);opacity:1}}@keyframes lbFlip{0%,100%{transform:rotate(0)}50%{transform:rotate(180deg)}}@keyframes lbSwing{0%,100%{transform:rotate(-7deg)}50%{transform:rotate(7deg)}}@keyframes lbTwinkle{0%,100%{opacity:1;text-shadow:0 0 8px currentColor}50%{opacity:.55;text-shadow:none}}@keyframes lbGlitch{0%,100%{transform:translate(0)}30%{transform:translate(-2px,1px)}60%{transform:translate(2px,-1px)}}@keyframes lbJelly{0%,100%{transform:scale(1,1)}35%{transform:scale(1.15,.85)}65%{transform:scale(.9,1.1)}}@keyframes lbStamp{0%,100%{transform:scale(1)}45%{transform:scale(1.2)}70%{transform:scale(.94)}}@keyframes lbFloat{0%,100%{transform:translateY(0)}50%{transform:translateY(-8px)}}@keyframes lbWiggle{0%,100%{transform:rotate(-8deg)}50%{transform:rotate(8deg)}}@keyframes lbSpin{to{transform:rotate(360deg)}}';

  function applyOverrides() {
    var f = $('lbPreviewFrame');
    if (!f) return;
    var s = currentSettings();
    var doc = null;
    try { doc = f.contentDocument || (f.contentWindow && f.contentWindow.document); } catch (e) { return; }
    if (!doc || !doc.head) return;

    var style = doc.getElementById('lb-studio-overrides');
    if (!style) { style = doc.createElement('style'); style.id = 'lb-studio-overrides'; doc.head.appendChild(style); }

    var keep = [];
    for (var i = 1; i <= (Number(s.count) || 5); i++) keep.push('.rank-bar[data-rank="' + i + '"]');
    var rules = [ANIM_CSS];
    if (keep.length) rules.push('.rank-bar[data-rank]:not(' + keep.join(',') + '){display:none!important}');
    rules.push('.name,.score,.score-value,.value,.username{font-family:' + fontStack(s.font) + '!important}');
    rules.push('.name{color:' + s.nameColor + '!important' + (s.customNameSize ? ';font-size:' + (Number(s.nameSize) || 24) + 'px!important' : '') + '}');
    rules.push('.score,.score-value,.value{color:' + s.valueColor + '!important}');
    if (s.avatarsOnly) rules.push('.name-chip,.name,.bar-line{visibility:hidden!important}');
    if (!s.showTitle) rules.push('#lb-onair-title{display:none!important}');
    style.textContent = rules.join('\n');

    var wrapper = doc.querySelector('.wrapper');
    if (wrapper) wrapper.setAttribute('data-direction', s.direction === 'ltr' ? 'ltr' : 'rtl');

    var titleEl = doc.getElementById('lb-onair-title');
    if (s.showTitle) {
      if (!titleEl) {
        titleEl = doc.createElement('div');
        titleEl.id = 'lb-onair-title';
        titleEl.style.cssText = 'position:absolute;top:6px;left:50%;transform:translateX(-50%);z-index:9;font-weight:900;font-size:16px;letter-spacing:.02em;color:' + s.nameColor + ';text-shadow:0 2px 10px #000;pointer-events:none;white-space:nowrap;';
        (doc.body || doc.documentElement).appendChild(titleEl);
      }
      titleEl.textContent = s.title || '';
      titleEl.style.display = 'block';
    } else if (titleEl) titleEl.style.display = 'none';

    var rows = doc.querySelectorAll('.rank-bar');
    for (var r = 0; r < rows.length; r++) {
      var row = rows[r];
      var crown = row.querySelector('.lb-studio-crown');
      if (r === 0 && s.crown) {
        if (!crown) {
          crown = doc.createElement('span');
          crown.className = 'lb-studio-crown';
          crown.textContent = '👑';
          crown.style.cssText = 'position:absolute;inset-inline-start:-12px;top:-12px;font-size:20px;z-index:6;filter:drop-shadow(0 2px 5px #000)';
          row.style.position = row.style.position || 'relative';
          row.appendChild(crown);
        }
        crown.style.display = '';
      } else if (crown) crown.style.display = 'none';

      var names = row.querySelectorAll('.name');
      for (var n = 0; n < names.length; n++) {
        var el = names[n];
        var classes = (el.className || '').split(/\s+/).filter(function (c) { return c.indexOf('lb-anim-') !== 0; });
        if (s.animation && s.animation !== 'none') classes.push('lb-anim-' + s.animation);
        el.className = classes.join(' ').trim();
        if (CHAR_ANIMS[s.animation] && el.getAttribute('data-lb-anim') !== s.animation) {
          var text = el.textContent || '';
          el.textContent = '';
          for (var c = 0; c < text.length; c++) {
            var span = doc.createElement('span');
            span.style.setProperty('--i', c);
            span.textContent = text.charAt(c);
            el.appendChild(span);
          }
          el.setAttribute('data-lb-anim', s.animation);
        } else if (!CHAR_ANIMS[s.animation] && el.hasAttribute('data-lb-anim')) {
          el.textContent = el.textContent;
          el.removeAttribute('data-lb-anim');
        }
      }
    }

    try {
      f.contentWindow.postMessage({ type: 'preview_theme_settings', autoReductionEnabled: !!s.autoDecay, autoReductionPercent: s.decayPercent, title: s.title, direction: s.direction, visibleRanks: s.count }, '*');
    } catch (e) {}
  }

  function refreshPreview() {
    var f = $('lbPreviewFrame');
    if (!f) return;
    var s = currentSettings();
    var url = buildWidgetUrl(s);
    var input = $('lbStandaloneUrl');
    if (input) input.value = url;
    var title = $('lbPreviewTitle');
    if (title) title.textContent = s.title || activeList().name;
    f.onload = applyOverrides;
    if (f.getAttribute('src') !== url) f.setAttribute('src', url);
    else applyOverrides();
    setTimeout(applyOverrides, 700);
  }

  function rerender() {
    var root = $('topLikesView');
    if (!root) return;
    root.innerHTML = renderStudio();
    refreshPreview();
  }

  function toast(msg, type) {
    if (typeof window.showToast === 'function') window.showToast(msg, type || 'success');
  }

  function copyInput(id) {
    var el = $(id);
    if (!el) return;
    try { el.focus(); el.select(); } catch (e) {}
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(el.value).catch(function () { try { document.execCommand('copy'); } catch (e) {} });
    } else { try { document.execCommand('copy'); } catch (e) {} }
    toast('تم نسخ الرابط', 'success');
  }

  function selectList(id) {
    if (!state.lists.some(function (l) { return l.id === id; })) return;
    state.activeId = id;
    var s = currentSettings();
    var list = activeList();
    s.type = list.type || s.type;
    saveState();
    rerender();
  }

  function setSetting(key, value, doRefresh) {
    currentSettings()[key] = value;
    saveState();
    if (doRefresh !== false) refreshPreview();
  }

  function closeWizard() { var m = $('lbWizardModal'); if (m) m.classList.remove('is-open'); }

  function handleClick(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var el;

    if ((el = t.closest('#lbHintBtn'))) { var p = $('lbHelpPanel'); if (p) p.hidden = !p.hidden; return; }
    if ((el = t.closest('#lbOpenWizard')) || (el = t.closest('#lbAddList'))) { var m = $('lbWizardModal'); if (m) m.classList.add('is-open'); return; }
    if ((el = t.closest('#lbWizardClose')) || (el = t.closest('#lbWizardCancel'))) { closeWizard(); return; }
    if ((el = t.closest('#lbWizardModal')) && t === el) { closeWizard(); return; }
    if ((el = t.closest('#lbWizardCreate'))) {
      var nameInput = $('lbWizardName');
      var chosen = $('lbWizardOptions') && $('lbWizardOptions').querySelector('.lb-wizard-option.is-selected');
      var type = chosen ? chosen.getAttribute('data-wizard-type') : 'top_likes';
      var name = (nameInput && nameInput.value || 'قائمة جديدة').trim() || 'قائمة جديدة';
      var id = 'custom-' + Date.now().toString(36);
      state.lists.push({ id: id, name: name, type: type, metric: TYPES[type].metric, builtin: false });
      state.settings[id] = Object.assign(clone(DEFAULT_SETTINGS), defaultForList({ type: type }), { title: name });
      state.activeId = id;
      saveState(); closeWizard(); rerender(); toast('تم إنشاء القائمة', 'success'); return;
    }
    if ((el = t.closest('[data-wizard-type]'))) {
      var opts = $('lbWizardOptions');
      if (opts) { Array.prototype.forEach.call(opts.querySelectorAll('.lb-wizard-option'), function (o) { o.classList.remove('is-selected'); }); el.classList.add('is-selected'); }
      return;
    }
    if ((el = t.closest('[data-tab]'))) { activeTab = el.getAttribute('data-tab'); var host = $('lbDesigns'); if (host) host.innerHTML = renderDesigns(); var tabs = document.querySelectorAll('.lb-tab'); Array.prototype.forEach.call(tabs, function (b) { b.setAttribute('aria-selected', String(b === el)); }); return; }
    if ((el = t.closest('[data-design]'))) {
      setSetting('design', el.getAttribute('data-design'));
      var dHost = $('lbDesigns'); if (dHost) dHost.innerHTML = renderDesigns();
      return;
    }
    if ((el = t.closest('[data-anim]'))) {
      setSetting('animation', el.getAttribute('data-anim'));
      var aHost = el.parentNode; if (aHost) aHost.innerHTML = renderAnimations();
      return;
    }
    if ((el = t.closest('[data-list]'))) { selectList(el.getAttribute('data-list')); return; }
    if ((el = t.closest('[data-copy-list]'))) {
      var lid = el.getAttribute('data-copy-list');
      var l = state.lists.filter(function (x) { return x.id === lid; })[0];
      if (l) {
        var s = state.settings[lid] || DEFAULT_SETTINGS;
        var url = buildWidgetUrl(Object.assign(clone(s), { type: l.type }));
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(function () { toast('تم نسخ رابط القائمة', 'success'); });
        else toast('رابط القائمة جاهز في المعاينة', 'info');
      }
      return;
    }
    if ((el = t.closest('[data-delete-list]'))) {
      var did = el.getAttribute('data-delete-list');
      if (state.lists.length <= 1) { toast('يجب أن تبقى قائمة واحدة على الأقل', 'info'); return; }
      if (typeof window.showConfirm === 'function' && !window.confirm('حذف هذه القائمة؟')) return;
      state.lists = state.lists.filter(function (x) { return x.id !== did; });
      delete state.settings[did];
      if (state.activeId === did) state.activeId = state.lists[0].id;
      saveState(); rerender(); toast('تم حذف القائمة', 'success'); return;
    }
    if ((el = t.closest('[data-copy-url]'))) { copyInput(el.getAttribute('data-copy-url')); return; }
    if ((el = t.closest('#lbCopyUrl'))) { copyInput('lbStandaloneUrl'); return; }
    if ((el = t.closest('#lbSave'))) { saveState(); refreshPreview(); toast('تم حفظ القائمة', 'success'); return; }
  }

  function handleChange(e) {
    var id = e.target && e.target.id;
    if (!id) return;
    var el = e.target;
    switch (id) {
      case 'lbType': {
        var s = currentSettings();
        s.type = el.value;
        var def = TYPES[el.value];
        if (def) { s.title = def.title; var l = activeList(); l.type = el.value; l.metric = def.metric; }
        saveState(); rerender(); break;
      }
      case 'lbDesignSearch': { var host = $('lbDesigns'); if (host) host.innerHTML = renderDesigns(); break; }
      case 'lbDirection': setSetting('direction', el.value); break;
      case 'lbFont': setSetting('font', el.value); break;
      case 'lbTitle': setSetting('title', el.value); var pt = $('lbPreviewTitle'); if (pt) pt.textContent = el.value; var inp = $('lbStandaloneUrl'); if (inp) inp.value = buildWidgetUrl(currentSettings()); break;
      case 'lbNameColor': currentSettings().nameColor = el.value; var nv = $('lbNameColorView'), nh = $('lbNameColorHex'); if (nv) nv.style.background = el.value; if (nh) nh.value = el.value; saveState(); refreshPreview(); break;
      case 'lbValueColor': currentSettings().valueColor = el.value; var vv = $('lbValueColorView'), vh = $('lbValueColorHex'); if (vv) vv.style.background = el.value; if (vh) vh.value = el.value; saveState(); refreshPreview(); break;
      case 'lbNameColorHex': case 'lbValueColorHex': {
        var v = el.value.trim(); if (!/^#[0-9a-fA-F]{6}$/.test(v)) { el.value = id === 'lbNameColorHex' ? currentSettings().nameColor : currentSettings().valueColor; return; }
        if (id === 'lbNameColorHex') { currentSettings().nameColor = v; var cp = $('lbNameColor'); if (cp) cp.value = v; var cv = $('lbNameColorView'); if (cv) cv.style.background = v; }
        else { currentSettings().valueColor = v; var dp = $('lbValueColor'); if (dp) dp.value = v; var dv = $('lbValueColorView'); if (dv) dv.style.background = v; }
        saveState(); refreshPreview(); break;
      }
      case 'lbCustomNameSize': currentSettings().customNameSize = el.checked; var ns = $('lbNameSize'); if (ns) ns.disabled = !el.checked; saveState(); refreshPreview(); break;
      case 'lbNameSize': setSetting('nameSize', Math.min(64, Math.max(10, Number(el.value) || 24))); break;
      case 'lbShowTitle': case 'lbCrown': case 'lbAvatarsOnly': case 'lbRotate': {
        var key = { lbShowTitle: 'showTitle', lbCrown: 'crown', lbAvatarsOnly: 'avatarsOnly', lbRotate: 'rotate' }[id];
        setSetting(key, el.checked);
        var card = el.closest('.lb-display-card'); if (card) card.classList.toggle('is-on', el.checked);
        if (key === 'rotate') { stopRotation(); if (el.checked) startRotation(); }
        break;
      }
      case 'lbAutoDecay': currentSettings().autoDecay = el.checked; var rp = $('lbDecayPercent'); if (rp) rp.disabled = !el.checked; saveState(); refreshPreview(); break;
    }
  }

  function handleInput(e) {
    var id = e.target && e.target.id;
    if (!id) return;
    if (id === 'lbCount') { var c = Number(e.target.value) || 5; currentSettings().count = c; var cv = $('lbCountValue'); if (cv) cv.textContent = c + ' عنصر'; saveState(); refreshPreview(); }
    if (id === 'lbDecayPercent') { var d = Number(e.target.value) || 10; currentSettings().decayPercent = d; var dv = $('lbDecayValue'); if (dv) dv.textContent = d + '%'; saveState(); refreshPreview(); }
  }

  function stopRotation() { if (rotationTimer) { clearInterval(rotationTimer); rotationTimer = null; } }
  function startRotation() {
    stopRotation();
    rotationIndex = Math.max(0, state.lists.findIndex(function (l) { return l.id === state.activeId; }));
    rotationTimer = setInterval(function () {
      if (!$('lbPreviewFrame') || !state.lists.length) return;
      rotationIndex = (rotationIndex + 1) % state.lists.length;
      var l = state.lists[rotationIndex];
      var s = Object.assign(clone(currentSettings()), { type: l.type, title: state.settings[l.id] && state.settings[l.id].title || l.name, design: state.settings[l.id] && state.settings[l.id].design || currentSettings().design });
      var f = $('lbPreviewFrame');
      if (f) { f.onload = applyOverrides; f.setAttribute('src', buildWidgetUrl(s)); }
      var pt = $('lbPreviewTitle'); if (pt) pt.textContent = s.title;
    }, 7000);
  }

  function mountStudio() {
    var root = $('topLikesView');
    if (!root) return;
    if (!root.getAttribute('data-lb-bound')) {
      root.addEventListener('click', handleClick);
      root.addEventListener('change', handleChange);
      root.addEventListener('input', handleInput);
      root.setAttribute('data-lb-bound', '1');
    }
    refreshPreview();
    if (currentSettings().rotate) startRotation(); else stopRotation();
  }

  function unmountStudio() {
    stopRotation();
    var f = $('lbPreviewFrame');
    if (f) f.onload = null;
  }

  function patchViewManager(attempt) {
    var vm = window.viewManager;
    if (!vm || !vm.views || !vm.views.has('topLikes')) {
      if ((attempt || 0) < 80) setTimeout(function () { patchViewManager((attempt || 0) + 1); }, 60);
      return;
    }
    var entry = vm.views.get('topLikes');
    originalRender = entry.renderFn || window.renderTopLikesView || null;
    originalMount = entry.onMount || window.onTopLikesMount || null;
    originalUnmount = entry.onUnmount || window.onTopLikesUnmount || null;
    entry.renderFn = renderStudio;
    entry.onMount = mountStudio;
    entry.onUnmount = unmountStudio;
    window.renderTopLikesView = renderStudio;
    window.onTopLikesMount = mountStudio;
    window.onTopLikesUnmount = unmountStudio;
    window.kurdOverlayLeaderboards = { state: state, render: renderStudio, refresh: refreshPreview };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { patchViewManager(0); });
  else patchViewManager(0);
})();
