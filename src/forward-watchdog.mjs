/** Read-only health decisions. Recovery can only dispatch approved observation workflows. */
export function recoveryDecision({expected,covered,healthFailed=false,codeChanged=false,runs=[],now=Date.now(),minimumRetryMs=20*60000}){
 if(covered&&!healthFailed)return {state:'CURRENT',dispatch:false};
 if(runs.some(r=>['queued','in_progress','waiting','pending','requested'].includes(r.status)))
  return {state:'OBSERVATION_IN_FLIGHT',dispatch:false};
 const last=runs.reduce((n,r)=>Math.max(n,Date.parse(r.run_started_at??r.created_at)||0),0);
 if(!(healthFailed&&codeChanged)&&now-last<minimumRetryMs)return {state:'RETRY_COOLDOWN',dispatch:false};
 return {state:healthFailed?'LATEST_FETCH_FAILED':'MISSING_EXPECTED_SESSION',expected,dispatch:true};
}
export async function dispatchObservation(fetcher,repo,workflow,token){
 const allow=new Set(['rinko0211/tqqq-signal-lab/daily-signal.yml','rinko0211/tqqq-signal-lab/phase5-forward.yml',
 'rinko0211/gold50-shadow-monitor/gold50-long-forward.yml']);
 if(!allow.has(repo+'/'+workflow))throw Error('UNAUTHORIZED_WORKFLOW');
 const r=await fetcher('https://api.github.com/repos/'+repo+'/actions/workflows/'+workflow+'/dispatches',{
  method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
  headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json'},
  body:JSON.stringify({ref:'main'})});
 if(r.status!==204)throw Error('RECOVERY_DISPATCH_HTTP_'+r.status);
}

/** A completed failed publication must remain recoverable even when data coverage is current. */
export function latestRunFailed(runs){
 const latest=[...runs].sort((a,b)=>(Date.parse(b.run_started_at??b.created_at)||0)-(Date.parse(a.run_started_at??a.created_at)||0))[0];
 return Boolean(latest&&['failure','cancelled','timed_out','action_required'].includes(latest.conclusion));
}
