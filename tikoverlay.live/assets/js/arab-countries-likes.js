(function(){
  var KEY='arabCountriesLikesDesign';
  var designs=[
    {id:'egypt', name:'مصر', file:'/widgets/arab-countries-likes/designs/egypt.html', preview:'/widgets/arab-countries-likes/previews/egypt.jpg'},
    {id:'iraq', name:'العراق', file:'/widgets/arab-countries-likes/designs/iraq.html', preview:'/widgets/arab-countries-likes/previews/iraq.jpg'},
    {id:'morocco', name:'المغرب', file:'/widgets/arab-countries-likes/designs/morocco.html', preview:'/widgets/arab-countries-likes/previews/morocco.jpg'},
    {id:'qatar', name:'قطر', file:'/widgets/arab-countries-likes/designs/qatar.html', preview:'/widgets/arab-countries-likes/previews/qatar.jpg'},
    {id:'jordan', name:'الأردن', file:'/widgets/arab-countries-likes/designs/jordan.html', preview:'/widgets/arab-countries-likes/previews/jordan.jpg'},
    {id:'kurdistan', name:'كردستان', file:'/widgets/arab-countries-likes/designs/kurdistan.html', preview:'/widgets/arab-countries-likes/previews/kurdistan.jpg'},
    {id:'syria', name:'سوريا', file:'/widgets/arab-countries-likes/designs/syria.html', preview:'/widgets/arab-countries-likes/previews/syria.jpg'},
    {id:'saudi', name:'السعودية', file:'/widgets/arab-countries-likes/designs/saudi.html', preview:'/widgets/arab-countries-likes/previews/saudi.jpg'},
    {id:'uae', name:'الإمارات', file:'/widgets/arab-countries-likes/designs/uae.html', preview:'/widgets/arab-countries-likes/previews/uae.jpg'},
    {id:'lebanon', name:'لبنان', file:'/widgets/arab-countries-likes/designs/lebanon.html', preview:'/widgets/arab-countries-likes/previews/lebanon.jpg'}
  ];
  function byId(id){return document.getElementById(id)}
  function getUid(){try{var u=JSON.parse(localStorage.getItem("user")||"{}");return u&&u.id||""}catch(e){} return ""}
  function getSelected(){try{return localStorage.getItem(KEY)||'egypt'}catch(e){return 'egypt'}}
  function setSelected(id){try{localStorage.setItem(KEY,id)}catch(e){}}
  function getDesign(id){for(var i=0;i<designs.length;i++){if(designs[i].id===id) return designs[i]} return designs[0]}
  function buildUrl(){
    var u=getUid();
    var d=getDesign(getSelected());
    var base=location.origin+d.file;
    var v="&v=20261124c";
    return u?base+"?uid="+encodeURIComponent(u)+v:base+v;
  }
  function markLoaded(f){
    if(!f) return;
    var wrap=f.closest('.overlay-preview');
    if(wrap) wrap.classList.add('loaded');
    f.style.opacity='1';
  }
  function setPreviewSrc(id, url){
    var f=byId(id); if(!f) return;
    var wrap=f.closest('.overlay-preview');
    var cur=f.getAttribute('src')||'';
    f.style.transition='opacity .2s ease';
    var done=function(){ markLoaded(f); };
    if(cur!==url){
      if(wrap) wrap.classList.remove('loaded');
      f.style.opacity='0';
      f.onload=done;
      f.onerror=done;
      f.setAttribute('src', url);
      setTimeout(done, 1200);
    } else {
      if(f.complete) done();
      else { f.onload=done; f.onerror=done; setTimeout(done, 1200); }
    }
    f.setAttribute('data-loaded','true');
  }
  function refresh(){
    var url=buildUrl();
    ["arabCountriesLikesOverlayUrl","arabCountriesLikesOverlayUrl2"].forEach(function(id){var inp=byId(id); if(inp) inp.value=url;});
    ["arabCountriesLikesPreview","arabCountriesLikesPreview2"].forEach(function(id){
      setPreviewSrc(id,url);
      var f=byId(id); if(f){ f.style.opacity='1'; }
    });
  }
  function renderOptions(){
    var host=byId('arabCountriesLikesThemeSelector');
    if(!host) return;
    var sel=getSelected();
    host.innerHTML=designs.map(function(d){
      var checked=d.id===sel?'checked':'';
      return ''+
      '<div class="theme-option" data-theme="'+d.id+'">'+
        '<input type="radio" name="arabCountriesLikesTheme" value="'+d.id+'" id="acl-theme-'+d.id+'" '+checked+' />'+
        '<label for="acl-theme-'+d.id+'">'+
          '<div class="theme-preview"><img src="'+d.preview+'" alt="'+d.name+' preview"></div>'+
          '<div class="theme-info"><h4>'+d.name+'</h4></div>'+
        '</label>'+
      '</div>';
    }).join('');
  }
  window.copyArabCountriesLikesUrl=function(id){var el=byId(id); if(!el) return; el.select(); document.execCommand("copy"); var b=el.nextElementSibling; if(b){var o=b.textContent; b.textContent="تم النسخ"; setTimeout(function(){b.textContent=o;},1500);} };
  window.openArabCountriesLikesSettings=function(){
    renderOptions();
    var m=byId('arabCountriesLikesSettingsModal'), ov=byId('arabCountriesLikesSettingsOverlay');
    if(m) m.classList.add('active'); if(ov) ov.classList.add('active');
  };
  window.closeArabCountriesLikesSettings=function(){
    var m=byId('arabCountriesLikesSettingsModal'), ov=byId('arabCountriesLikesSettingsOverlay');
    if(m) m.classList.remove('active'); if(ov) ov.classList.remove('active');
  };
  window.saveArabCountriesLikesSettings=function(){
    var checked=document.querySelector('input[name="arabCountriesLikesTheme"]:checked');
    if(checked) setSelected(checked.value);
    refresh();
    window.closeArabCountriesLikesSettings();
  };
  window.resetArabCountriesLikes=function(){ if(confirm("إعادة تعيين أفضل الإعجابات الدول العربية؟")) { try{localStorage.removeItem(KEY);}catch(e){} renderOptions(); refresh(); } };
  window.toggleArabCountriesLikesReductionHelp=function(e){e&&e.preventDefault(); var p=byId("arabCountriesLikesReductionHelpPopover"); if(p) p.hidden=!p.hidden;};
  window.onArabCountriesLikesReductionControlChange=function(){ var en=byId("arabCountriesLikesAutoReductionEnabled"); var r=byId("arabCountriesLikesAutoReductionPercent"); var v=byId("arabCountriesLikesAutoReductionValue"); if(r&&en){r.disabled=!en.checked; if(v)v.textContent=r.value+"%";} };
  function ensureLoaded(){
    ["arabCountriesLikesPreview","arabCountriesLikesPreview2"].forEach(function(id){
      var f=byId(id); if(!f) return;
      var wrap=f.closest('.overlay-preview');
      if(!wrap) return;
      if(f.getAttribute('src')){
        if(f.complete) wrap.classList.add('loaded');
        else f.addEventListener('load', function(){ wrap.classList.add('loaded'); }, {once:true});
      }
    });
  }
  document.addEventListener("DOMContentLoaded", function(){ renderOptions(); refresh(); ensureLoaded(); setTimeout(ensureLoaded,800); setTimeout(ensureLoaded,2000); });
  setTimeout(refresh, 1500);
})();
