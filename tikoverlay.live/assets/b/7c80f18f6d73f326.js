(()=>{
window.ThemeRenderer=(function(){
let container=null,visibleRanks=3;
const heartSvg = '<svg class="score-icon-heart icon-heart" viewBox="0 0 24 24"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>';
const coinSvg = '<svg class="score-icon-coin icon-coin tiktok-coin" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="10" fill="#F59E0B" stroke="#FDE68A" stroke-width="1.5"/><circle cx="12" cy="12" r="7" fill="#D97706"/></svg>';

function proxyAvatar(url){
if(!url)return"";
if(url.indexOf("tiktokcdn")>=0||url.indexOf("byteimg")>=0||url.indexOf("tiktokcdn-")>=0){
return"/proxy/avatar?url="+encodeURIComponent(url);
}
return url;
}

function mount(el){
container=el;
applyWidgetType();
renderIcons();
applyVisibleRanks();
}

function isCoinsMode(){
if(!container) return false;
const wrapper = container.querySelector('#theme-wrapper') || container;
const t = (wrapper.getAttribute('data-widget-type')||'').toLowerCase();
return t.indexOf('gifter')>=0 || t.indexOf('gift')>=0 || t.indexOf('coin')>=0;
}

function applyWidgetType(){
if(!container) return;
const wrapper = container.querySelector('#theme-wrapper') || container;
wrapper.classList.toggle('show-coins', isCoinsMode());
}

function renderIcons(){
if(!container) return;
const svg = isCoinsMode() ? coinSvg : heartSvg;
for(let i=1;i<=3;i++){
  const icon = container.querySelector('#icon-'+i);
  if(icon) icon.innerHTML = svg;
}
}

function applyVisibleRanks(){
if(!container) return;
const stage = container.querySelector('.stage');
if(stage) stage.setAttribute('data-visible-ranks', String(visibleRanks));
const wrapper = container.querySelector('#theme-wrapper');
if(wrapper) wrapper.setAttribute('data-visible-ranks', String(visibleRanks));
}

function update(users){
if(!container)return;
applyWidgetType();
renderIcons();
applyVisibleRanks();
if(!Array.isArray(users))users=[];
for(let rank=1; rank<=3; rank++){
  const user=users[rank-1]||null;
  const avatarEl=container.querySelector('#img-'+rank);
  const nameEl=container.querySelector('#name-'+rank);
  const scoreEl=container.querySelector('#score-'+rank);
  const rankUnits=container.querySelectorAll('[data-rank="'+rank+'"]');
  const show = !!user && rank<=visibleRanks;
  rankUnits.forEach(el=>{ el.style.opacity = show ? '1' : '0'; el.style.pointerEvents = show ? '' : 'none'; });
  if(avatarEl){
    const avatar = show ? proxyAvatar(user.avatar||'') : '';
    if(avatar){ avatarEl.src=avatar; avatarEl.referrerPolicy='no-referrer'; avatarEl.style.display=''; avatarEl.onerror=function(){this.style.display='none'}; }
    else { avatarEl.removeAttribute('src'); avatarEl.style.display='none'; }
  }
  if(nameEl) nameEl.textContent = show ? (user.nickname||user.uniqueId||'---') : '---';
  if(scoreEl){
    const score = show ? (typeof user.score==='number'?user.score:typeof user.coinCount==='number'?user.coinCount:0) : 0;
    scoreEl.textContent = Number(score).toLocaleString();
  }
}
}

function setVisibleRanks(n){
visibleRanks = Math.max(1, Math.min(3, Number(n)||3));
applyVisibleRanks();
}

return{mount,update,setVisibleRanks,proxyAvatar};
})();
})();
