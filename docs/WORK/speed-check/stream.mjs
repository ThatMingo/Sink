// stream.mjs <phone 0|1> <chat title> <kind stream|work> <other agents> [seconds]
import {chromium,ctx,metrics,watch,cpu,rss} from './lib.mjs';import {execFileSync} from 'node:child_process';
const [ph,title,kind,others,secs='10']=process.argv.slice(2);const phone=ph==='1',base=process.env.BASE??'http://127.0.0.1:3111',port=base.split(':').pop();
const pids=execFileSync('pgrep',['-f','zz-perf-server.ts.*'+port],{encoding:'utf8'}).trim().split('\n');const core=pids.map(Number).sort((a,b)=>rss(b)-rss(a))[0];
const kids=execFileSync('ps',['-eo','pid=,ppid=,args='],{encoding:'utf8'}).split('\n').map(l=>l.trim().split(/\s+/)).filter(x=>+x[1]===core).map(x=>+x[0]);
const b=await chromium.launch(),c=await ctx(b,base,phone),p=await c.newPage();
await p.addInitScript(watch);await p.addInitScript(()=>{window.wsb=0;window.wsn=0;window.WebSocket=class extends WebSocket{constructor(...a){super(...a);this.addEventListener('message',e=>{window.wsb+=e.data.length;window.wsn++;const t=performance.now();if(window.wsl)window.wsg=Math.max(window.wsg??0,t-window.wsl);window.wsl=t})}}});
const cdp=await c.newCDPSession(p);await cdp.send('Performance.enable');
await p.goto(base);const pr=p.getByRole('button',{name:/proj-00/}).first();await pr.waitFor();await p.waitForTimeout(500);const row=p.getByRole('button',{name:new RegExp(title)}).first();if(!await row.isVisible())await pr.click();await row.click();await p.waitForTimeout(2500);
const list=(await (await c.request.get(base+'/api/bootstrap')).json()).sessions;const S=list.find(s=>s.title===title);
const ses=[S,...list.filter(s=>/^Chat number/.test(s.title)&&!s.signs.working).slice(0,+others)];
const text=`perf ${kind} ${+secs+4+(process.env.DELAY??0)/1000}`;
for(const s of ses){const r=await c.request.post(`${base}/api/sessions/${s.id}/turns`,{data:{text}});if(!r.ok())console.log(r.status(),await r.text())}
if(phone)await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
await p.waitForTimeout(+(process.env.DELAY??1500));
await p.evaluate(()=>{window.gaps.length=0;window.longs.length=0;window.wsb=0;window.wsn=0;window.wsg=0});
if(process.env.PROFILE){await cdp.send('Profiler.enable');await cdp.send('Profiler.start')}
const m0=await metrics(cdp),c0=cpu(core),k0=kids.map(cpu).reduce((a,b)=>a+b,0),t0=performance.now();
await p.waitForTimeout(secs*1000);
const m1=await metrics(cdp),dt=(performance.now()-t0)/1000,c1=cpu(core),k1=kids.map(cpu).reduce((a,b)=>a+b,0);
if(process.env.PROFILE){const {profile}=await cdp.send('Profiler.stop');(await import('node:fs')).writeFileSync(process.env.PROFILE,JSON.stringify(profile))}
const r=await p.evaluate(()=>({g:window.gaps,l:window.longs.map(x=>x[1]),wsb:window.wsb,wsn:window.wsn,wsg:window.wsg|0}));const pc=k=>Math.round((m1[k]-m0[k])/dt*100);
const g=[...r.g].sort((a,b)=>a-b);
console.log(phone?'phone':'computer',title,kind,'+'+others,JSON.stringify({pageBusy:pc('TaskDuration'),script:pc('ScriptDuration'),layout:pc('LayoutDuration'),style:pc('RecalcStyleDuration'),fps:Math.round(g.length/dt),p95gap:g[Math.floor(g.length*.95)]|0,maxGap:g.at(-1)|0,tasksOver50:r.l.length,KBs:(r.wsb/1024/dt)|0,maxQuietMs:r.wsg,msgs:Math.round(r.wsn/dt),coreCpu:Math.round((c1-c0)/dt*100),coreMB:rss(core),wsCpu:Math.round((k1-k0)/dt*100)}));
await b.close();
