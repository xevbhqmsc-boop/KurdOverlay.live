const http = require('http');
const { spawn } = require('child_process');
const WebSocket = require('ws');
const userDir = process.env.TEMP + '\\edge-test7-' + Date.now();
const edge = spawn('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', [
  '--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check',
  '--remote-debugging-port=9339','--user-data-dir=' + userDir, 'about:blank'
], { stdio: 'ignore' });
function getJson(url){return new Promise((r,j)=>{http.get(url,(s)=>{let d='';s.on('data',c=>d+=c);s.on('end',()=>{try{r(JSON.parse(d))}catch(e){j(e)}})}).on('error',j)})}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  let targets=null;
  for(let i=0;i<30;i++){try{targets=await getJson('http://127.0.0.1:9339/json/list');if(targets&&targets.length)break}catch(e){}await sleep(200)}
  if(!targets||!targets.length){console.log('FAIL');edge.kill();process.exit(1)}
  const page=targets.find(t=>t.type==='page')||targets[0];
  const cdp=new WebSocket(page.webSocketDebuggerUrl,{perMessageDeflate:false});
  let idc=0;const pending=new Map();const logs=[];
  const send=(method,params)=>new Promise(r=>{const id=++idc;pending.set(id,r);cdp.send(JSON.stringify({id,method,params:params||{}}))});
  cdp.on('message',raw=>{
    const m=JSON.parse(raw);
    if(m.id&&pending.has(m.id)){pending.get(m.id)(m.result);pending.delete(m.id)}
    if(m.method==='Runtime.consoleAPICalled'){
      try{logs.push(m.params.args.map(a=>a.value||a.description||'').join(' '))}catch(e){}
    }
  });
  await new Promise(r=>cdp.on('open',r));
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Console.enable');
  await send('Page.navigate',{url:'http://localhost:3000/?_cb=' + Date.now()});
  await sleep(8000);
  // Check for session expired
  const r1=await send('Runtime.evaluate',{expression:"document.body.innerText.substring(0,1000)",returnByValue:true});
  console.log('Page text:',r1.result.value);
  // Check console for auth messages
  console.log('=== Auth logs ===');
  logs.filter(l=>l.indexOf('Auth')>=0||l.indexOf('auth')>=0||l.indexOf('expired')>=0||l.indexOf('Session')>=0||l.indexOf('session')>=0||l.indexOf('Failure')>=0||l.indexOf('redirect')>=0).slice(0,20).forEach(l=>console.log('  ',l.substring(0,200)));
  // Check redirect state
  const r2=await send('Runtime.evaluate',{expression:"window.location.href",returnByValue:true});
  console.log('URL:',r2.result.value);
  // Check if there's a toast visible
  const r3=await send('Runtime.evaluate',{expression:"(function(){var toasts=document.querySelectorAll('.toast,.toast-container,[class*=toast]');var texts=[];toasts.forEach(function(t){if(t.offsetHeight>0)texts.push(t.textContent.substring(0,100))});return texts.join(' | ')||'NO_TOASTS'})()",returnByValue:true});
  console.log('Toasts:',r3.result.value);
  // Check authManager state
  const r4=await send('Runtime.evaluate',{expression:"(async()=>{try{const m=window.authManager;if(!m)return'NO';const u=await m.getUser();const s=await m.getSession();const t=await m.getAccessToken();return JSON.stringify({user:u.user?true:false,session:s.session?true:false,token:t.token?t.token.substring(0,20):null,init:m.initialized,client:!!m.supabaseClient,_authHandled:window._authFailureHandled})}catch(e){return'ERR:'+e.message}})()",returnByValue:true,awaitPromise:true});
  console.log('Auth:',r4.result.value);
  cdp.close();edge.kill();process.exit(0);
})();
