import {chromium,ctx,med,metrics,watch} from './lib.mjs';
const b=await chromium.launch();
const NET={wifi:null,'4g':{offline:false,latency:50,downloadThroughput:20e6/8,uploadThroughput:10e6/8}};
for(const [name,base] of [['small','http://127.0.0.1:3101'],['big','http://127.0.0.1:3111']])for(const phone of [false,true]){
 const nets=phone?['wifi','4g']:['wifi'];
 for(const net of nets){const cold=[],warm=[],scr=[],bytes=[],long=[],heap=[],wb=[];
 for(let i=0;i<3;i++){const c=await ctx(b,base,phone);const p=await c.newPage();await p.addInitScript(watch);const cdp=await c.newCDPSession(p);await cdp.send('Performance.enable');await cdp.send('Network.enable');
  let n=0;cdp.on('Network.loadingFinished',e=>n+=e.encodedDataLength);
  if(NET[net])await cdp.send('Network.emulateNetworkConditions',NET[net]);if(phone)await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
  const row=p.getByRole('button',{name:/proj-00/}).first();
  let t=performance.now();await p.goto(base,{waitUntil:'commit'});await row.waitFor();cold.push(performance.now()-t);await p.waitForTimeout(1500);bytes.push(n);
  const m=await metrics(cdp);scr.push(m.ScriptDuration*1000);long.push(Math.max(0,...(await p.evaluate(()=>window.longs)).map(x=>x[1])));
  await cdp.send('HeapProfiler.collectGarbage');heap.push((await metrics(cdp)).JSHeapUsedSize/1e6);
  n=0;t=performance.now();await p.reload({waitUntil:'commit'});await row.waitFor();warm.push(performance.now()-t);await p.waitForTimeout(800);wb.push(n);await c.close()}
 console.log(name,phone?'phone(4x slower cpu)':'computer',net,{cold:med(cold)|0,warm:med(warm)|0,script:med(scr)|0,longest:med(long),coldKB:med(bytes)/1024|0,warmKB:med(wb)/1024|0,heapMB:med(heap)|0})}}
await b.close();
