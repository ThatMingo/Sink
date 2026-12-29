import {execFileSync} from 'node:child_process';
const base='http://127.0.0.1:3588/api';let cookie='';const f=async(m,p,b)=>{const r=await fetch(base+p,{method:m,headers:{connection:'close',cookie,...(b?{'content-type':'application/json'}:{})},body:b&&JSON.stringify(b)});const s=r.headers.getSetCookie();if(s.length)cookie=s[0].split(';')[0];const t=await r.text();if(!r.ok)throw Error(m+p+r.status+t.slice(0,300));return t?JSON.parse(t):null};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));const box=s=>execFileSync('bash',['/tmp/perf/box.sh',String(s)],{encoding:'utf8'}).trim();
await f('POST','/auth/login',{username:'admin',password:'test-pass-secret-123'});
const step=process.argv[2];
if(step==='state'){for(const h of (await f('GET','/harnesses')).harnesses)console.log(h.id,h.connectionState,h.version,h.disconnectReason)}
else if(step==='setup'){await f('POST','/projects',{name:'demo'}).catch(e=>console.log(String(e)));await f('POST','/providers',{name:'Home box',type:'own',formats:['openai','anthropic'],address:'http://sinkperf-model:8000/v1',key:'k'});
 for(const h of ['pi','claude']){const t=performance.now();await f('POST','/harnesses/'+h+'/install',{}).catch(e=>console.log(String(e)));for(let i=0;i<60;i++){const {harnesses}=await f('GET','/harnesses');const x=harnesses.find(y=>y.id===h);if(x.connectionState==='connected'){console.log(h,x.version??x.installedVersion,((performance.now()-t)/1000).toFixed(0)+' s');break}await sleep(1000);if(i==59)console.log(h,JSON.stringify(x).slice(0,400))}}}
else{const [,,,h,n,s]=process.argv;const boot=await f('GET','/bootstrap');const pid=boot.projects[0].id;const prov=(await f('GET','/providers/models')).checks[0].providerId;const ids=[];
 for(let i=0;i<+n;i++){ids.push((await f('POST','/sessions',{projectId:pid,harnessId:h,text:'Write. SECONDS'+s,model:`sink-${prov}/home-model`})).session.id)}
 await sleep(9000);console.log(h,n,'working:',box(12));await sleep((+s-18)*1000);let last;for(let i=0;i<30;i++){last=(await Promise.all(ids.map(async id=>(await f('GET','/sessions/'+id)).turns.at(-1))));if(last.every(t=>t.completedAt))break;await sleep(1000)}
 console.log(last.map(t=>t.status+' '+(t.answerText??'').length+' '+(t.error??'').slice(0,200)).join('; '));console.log('after, programs still open:',box(10));}
