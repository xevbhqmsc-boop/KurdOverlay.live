/* KurdOverlay — flat 2D home hero interactions */
(function () {
  'use strict';

  var hero = document.querySelector('.ko-hero2d');
  if (!hero) return;

  var COPY = {
    ar: {
      badge: 'مرحبًا بك',
      eyebrow: 'منصة صنّاع البث',
      tag: 'كل أدوات بثّك في مكان واحد',
      b1: 'افتح التركيبات',
      b2: 'الإجراءات',
      c1b: '+50', c1s: 'تركيبة جاهزة',
      c2b: 'مباشر', c2s: 'بيانات لحظية',
      c3b: 'OBS', c3s: 'تشغيل بنقرة'
    },
    en: {
      badge: 'Welcome',
      eyebrow: 'Creator platform',
      tag: 'All your streaming tools in one place',
      b1: 'Open overlays',
      b2: 'Actions',
      c1b: '+50', c1s: 'ready overlays',
      c2b: 'Live', c2s: 'real-time data',
      c3b: 'OBS', c3s: 'one-click setup'
    }
  };

  function setText(selector, value) {
    var element = hero.querySelector(selector);
    if (element && value != null && element.textContent !== value) element.textContent = value;
  }

  function applyLang(lang) {
    var text = COPY[lang] || COPY.ar;
    setText('[data-ko3="badge"]', text.badge);
    setText('[data-ko3="eyebrow"]', text.eyebrow);
    setText('[data-ko3="tag"]', text.tag);
    setText('[data-ko3="b1"]', text.b1);
    setText('[data-ko3="b2"]', text.b2);
    setText('[data-ko3="c1b"]', text.c1b);
    setText('[data-ko3="c1s"]', text.c1s);
    setText('[data-ko3="c2b"]', text.c2b);
    setText('[data-ko3="c2s"]', text.c2s);
    setText('[data-ko3="c3b"]', text.c3b);
    setText('[data-ko3="c3s"]', text.c3s);
  }

  function currentLang() {
    return (document.documentElement.getAttribute('lang') || 'ar').toLowerCase().indexOf('en') === 0 ? 'en' : 'ar';
  }

  applyLang(currentLang());
  document.addEventListener('i18n:updated', function (event) {
    applyLang((event && event.detail && event.detail.lang) || currentLang());
  });

  hero.addEventListener('click', function (event) {
    var button = event.target.closest ? event.target.closest('[data-go]') : null;
    if (!button) return;
    var destination = button.getAttribute('data-go');
    if (!destination) return;
    var target = document.getElementById(destination + 'Btn');
    if (target) {
      target.click();
    } else {
      window.location.hash = destination;
    }
  });
})();
