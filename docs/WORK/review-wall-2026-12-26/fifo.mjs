const b='http://127.0.0.1:4210'; let c='';
const js=async(m,p,d)=>{const r=await fetch(b+p,{method:m,headers:{origin:b,cookie:c,'content-type':'application/json'},body:d&&JSON.stringify(d),signal:AbortSignal.timeout(6000)});const k=r.headers.getSetCookie()[0];if(k)c=k.split(';')[0];return r.json();};
await js('POST','/api/auth/login',{username:'ci',password:'made-up-password-123456'});
const {project}=await js('POST','/api/projects',{mode:'new',name:'q'+Date.now()});
await js('POST','/api/run/start',{projectId:project.id,command:'for i in 1 2 3 4 5 6 7 8; do mkfifo p$i.png; done; echo hi > a.txt'}); await new Promise(r=>setTimeout(r,2000));
for (let i=1;i<=8;i++) fetch(`${b}/api/projects/${project.id}/fs/raw?path=p${i}.png`,{headers:{cookie:c},signal:AbortSignal.timeout(2000)}).then(r=>console.log('pipe',r.status),e=>console.log('pipe',e.name));
await new Promise(r=>setTimeout(r,2500));
for (const p of ['/api/health',`/api/projects/${project.id}/fs/raw?path=a.txt`]) { const t=Date.now(); try{const r=await fetch(b+p,{headers:{cookie:c},signal:AbortSignal.timeout(6000)});console.log(p.slice(0,20),r.status,Date.now()-t,'ms')}catch(e){console.log(p.slice(0,20),e.name)} }
