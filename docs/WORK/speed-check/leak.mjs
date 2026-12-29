// Core's memory after a clean-up, over many turns; needs the server started with --inspect=9333
const base='http://127.0.0.1:3141';let cookie='';const f=async(p,o={})=>{const r=await fetch(base+p,{...o,headers:{'content-type':'application/json',cookie}});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];return r.json().catch(()=>0)};
await f('/api/auth/login',{method:'POST',body:JSON.stringify({username:'admin',password:'test-pass-secret-123'})});
const t=(await (await fetch('http://127.0.0.1:9333/json')).json())[0];const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let id=0;const w=new Map();ws.onmessage=m=>{const d=JSON.parse(m.data);w.get(d.id)?.(d.result)};const call=(method,params={})=>new Promise(r=>{w.set(++id,r);ws.send(JSON.stringify({id,method,params}))});
const heap=async()=>{await call('HeapProfiler.collectGarbage');await call('HeapProfiler.collectGarbage');const r=await call('Runtime.evaluate',{expression:'JSON.stringify([process.memoryUsage().heapUsed,process.memoryUsage().rss,process._getActiveHandles().length])',returnByValue:true});return JSON.parse(r.result.value).map((x,i)=>i<2?Math.round(x/1e5)/10:x)};
const S=(await f('/api/bootstrap')).sessions.filter(s=>/^Chat number/.test(s.title)).slice(0,60);
console.log('start  heap,rss,handles',await heap());
for(let k=0;k<4;k++){await Promise.all(S.slice(0,20).map(s=>f('/api/sessions/'+s.id+'/turns',{method:'POST',body:JSON.stringify({text:'perf work 5'})})));await new Promise(r=>setTimeout(r,7500));for(const s of S)await f('/api/sessions/'+s.id);console.log('after',(k+1)*20,'turns + 60 chats read',await heap())}
process.exit()
