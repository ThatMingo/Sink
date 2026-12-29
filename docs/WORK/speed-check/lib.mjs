import {execFileSync} from 'node:child_process';import {createRequire} from 'node:module';
const g=execFileSync('npm',['root','-g'],{encoding:'utf8'}).trim();export const {chromium,devices}=createRequire(g+'/x.js')('playwright');
export const med=a=>[...a].sort((x,y)=>x-y)[Math.floor(a.length/2)];
export async function ctx(browser,base,phone,extra={}){const c=await browser.newContext(phone?{...devices['iPhone 15'],...extra}:{viewport:{width:1440,height:900},...extra});await c.request.post(base+'/api/auth/login',{data:{username:'admin',password:'test-pass-secret-123'}});return c}
export async function metrics(cdp){const m=(await cdp.send('Performance.getMetrics')).metrics;return Object.fromEntries(m.map(x=>[x.name,x.value]))}
export const cpu=(pid)=>{const s=execFileSync('cat',['/proc/'+pid+'/stat'],{encoding:'utf8'}).split(') ')[1].split(' ');return (Number(s[11])+Number(s[12]))/100};
export const rss=(pid)=>Math.round(Number(/VmRSS:\s+(\d+)/.exec(execFileSync('cat',['/proc/'+pid+'/status'],{encoding:'utf8'}))[1])/1024);
export const watch=()=>{window.gaps=[];window.longs=[];new PerformanceObserver(l=>{for(const e of l.getEntries())window.longs.push([Math.round(e.startTime),Math.round(e.duration)])}).observe({entryTypes:['longtask']});let p=performance.now();const f=t=>{window.gaps.push(t-p);p=t;requestAnimationFrame(f)};requestAnimationFrame(f)};
