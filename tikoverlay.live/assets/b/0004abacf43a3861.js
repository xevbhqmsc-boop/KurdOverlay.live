(()=>{
window.ThemeRenderer=(function(){
let container=null,visibleRanks=3;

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
}

function applyWidgetType(){
if(!container) return;
const wrapper = container.querySelector('#theme-wrapper') || container;
const t = (wrapper.getAttribute('data-widget-type')||'').toLowerCase();
const showCoins = t.indexOf('gifter')>=0 || t.indexOf('gift')>=0 || t.indexOf('coin')>=0;
wrapper.classList.toggle('show-coins', showCoins);
}

function update(users){
if(!container)return;
applyWidgetType();
if(!Array.isArray(users))users=[];
const allRanks=container.querySelectorAll("[data-rank]");
allRanks.forEach(rankEl=>{
const rank=parseInt(rankEl.getAttribute("data-rank"),10);
const user=users[rank-1]||null;
if(!user||rank>visibleRanks||rank>users.length){
rankEl.style.opacity="0";
rankEl.style.pointerEvents="none";
return;
}
rankEl.style.opacity="1";
rankEl.style.pointerEvents="";
const nickname=user.nickname||user.uniqueId||"—";
const rawAvatar=user.avatar||"";
const avatar=proxyAvatar(rawAvatar);
const score=typeof user.score==="number"?user.score:typeof user.coinCount==="number"?user.coinCount:0;
const img=rankEl.querySelector(".avatar-img, img.avatar, img");
if(img){
if(avatar){img.src=avatar;img.referrerPolicy="no-referrer";img.style.display="";img.onerror=function(){this.style.display="none"}}
else{img.style.display="none"}
}
const nameEl=rankEl.querySelector("[data-name], .player-name, .name");
if(nameEl) nameEl.textContent=nickname;
const scoreEl=rankEl.querySelector("[data-score], .score-value");
if(scoreEl) scoreEl.textContent=Number(score).toLocaleString();
});
}

function setVisibleRanks(n){
visibleRanks = Math.max(1, Math.min(3, Number(n)||3));
if(container){
const podium=container.querySelector('.podium-container');
if(podium) podium.setAttribute('data-visible-ranks', String(visibleRanks));
const wrapper=container.querySelector('#theme-wrapper');
if(wrapper) wrapper.setAttribute('data-visible-ranks', String(visibleRanks));
}
}

return{mount,update,setVisibleRanks,proxyAvatar};
})();
})();
