import {block,words,output} from '/tmp/perf/text.mjs';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// "perf stream <s>": text only, 60 pieces of 5 letters a second. "perf work <s>": thinking, steps with output, short texts.
export async function perf(ctx){const [,kind,s]=ctx.text.split(' ');const now=()=>new Date().toISOString();const end=performance.now()+Number(s)*1000;
 ctx.onEvent({type:'external_session_id',externalSessionId:'fake-'+ctx.sessionId});
 let i=0,n=0;const t0=performance.now();const pace=async()=>{n++;const due=t0+n*1000/60;const w=due-performance.now();if(w>1)await sleep(w)};
 if(kind==='stream'){while(performance.now()<end){for(const w of words(block(++i))){if(performance.now()>end)break;ctx.onEvent({type:'text_delta',itemId:'answer',delta:w});await pace()}}}
 else while(performance.now()<end){i++;ctx.onEvent({type:'thinking_start',itemId:'t'+i,startedAt:now()});for(let k=0;k<30;k++){ctx.onEvent({type:'thinking_delta',itemId:'t'+i,delta:'think '});await pace()}ctx.onEvent({type:'thinking_end',itemId:'t'+i,completedAt:now()});
  const id='s'+i+ctx.turnId;ctx.onEvent({type:'step_start',step:{id,kind:'command',verb:'Run',target:'grep '+i,status:'running',startedAt:now()}});for(let k=0;k<20;k++){ctx.onEvent({type:'step_output_delta',stepId:id,delta:output(k,0.2)+'\n'});await pace()}ctx.onEvent({type:'step_complete',stepId:id,patch:{status:'completed',completedAt:now()}});}
 ctx.onEvent({type:'completed',status:'completed'});}
