import {chromium,ctx,med,metrics,watch} from './lib.mjs';
const phone=process.argv[2]==='1',base=process.env.BASE??'http://127.0.0.1:3111',N=2;
const b=await chromium.launch();
for(const [title,turns] of [['SHORT chat',3],['LONG chat',60],['HUGE chat',240]]){const first=[],all=[],long=[],kb=[],heap=[],nodes=[],type=[];
 for(let i=0;i<N;i++){const c=await ctx(b,base,phone);const p=await c.newPage();await p.addInitScript(watch);const cdp=await c.newCDPSession(p);await cdp.send('Performance.enable');await cdp.send('Network.enable');
 await p.goto(base);const pr=p.getByRole('button',{name:/proj-00/}).first();await pr.waitFor();await p.waitForTimeout(700);
 const go=async t=>{const r=p.getByRole('button',{name:new RegExp(t)}).first();if(!await r.isVisible())await pr.click();await r.waitFor();return r};
 if(!phone){await (await go(title==='SHORT chat'?'LONG chat':'SHORT chat')).click();await p.waitForTimeout(1500)}
 const row=await go(title);if(phone)await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
 let n=0;cdp.on('Network.loadingFinished',e=>n+=e.encodedDataLength);
 await p.evaluate(want=>{const old=new Set([...document.querySelectorAll('[data-turn-id]')].map(e=>e.dataset.turnId));window.longs.length=0;window.r={};addEventListener('click',()=>{const t0=performance.now();const f=()=>{const n=[...document.querySelectorAll('[data-turn-id]')].filter(e=>!old.has(e.dataset.turnId)).length;if(n&&!window.r.first)window.r.first=performance.now()-t0;if(n>=want){window.r.all=performance.now()-t0;return}requestAnimationFrame(f)};f()},{capture:true,once:true})},phone?Math.min(20,turns):turns);
 await row.click();await p.waitForFunction(()=>window.r.all,null,{timeout:15000});
 await p.waitForTimeout(800);const r=await p.evaluate(()=>({...window.r,long:Math.max(0,...window.longs.map(x=>x[1]))}));first.push(r.first);all.push(r.all);long.push(r.long);kb.push(n/1024);
 await cdp.send('HeapProfiler.collectGarbage');const m=await metrics(cdp);heap.push(m.JSHeapUsedSize/1e6);nodes.push(m.Nodes);
 const box=p.locator('textarea').first();await box.focus();const m0=await metrics(cdp);await box.pressSequentially('hello this is a test sentence ok',{delay:30});await p.waitForTimeout(100);const m1=await metrics(cdp);const d=k=>(m1[k]-m0[k])/32*1000;type.push([d('TaskDuration').toFixed(1),'script',d('ScriptDuration').toFixed(1),'layout',d('LayoutDuration').toFixed(1),'style',d('RecalcStyleDuration').toFixed(1)].join(' '));
 await box.fill('');await p.waitForTimeout(700);await c.close()}
 console.log(phone?'phone':'computer',title,JSON.stringify({first:med(first)|0,all:med(all)|0,longest:med(long),KB:med(kb)|0,heapMB:med(heap)|0,nodes:med(nodes),msPerKey:type}))}
await b.close();
