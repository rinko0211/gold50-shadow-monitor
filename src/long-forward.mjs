#!/usr/bin/env node
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
/** Gold50 prospective RESEARCH Forward. No broker, orders or raw Tiingo OHLC persistence. */
import {requestText} from './resilient-http.mjs';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {buildShadowArtifact,validateSource,sha256,STRATEGY_ID,STRATEGY_VERSION} from './shadow.mjs';
import {sanitizeArtifact,tiingoBarsFromResponse} from './phase-c-monitor.mjs';
import {canonicalDecision} from './audit.mjs';
import {isNyseSession,nextNyseSession,completedNyseSessionsSince,nyClock,isCompletedNyseSession,executionWindow} from './calendar.mjs';

export const START='2026-10-12';
export const BASELINE='gold50-prospective-forward-v1-20261012';
const REF_URL='https://api.github.com/repos/rinko0211/tqqq-signal-lab/git/ref/heads/ops-state';
const RAW='https://raw.githubusercontent.com/rinko0211/tqqq-signal-lab/';
const GLD='https://api.tiingo.com/tiingo/daily/GLD/prices';
const SHA40=/^[0-9a-f]{40}$/;
const SHA256=/^[0-9a-f]{64}$/;
const validWeight=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=1;
const isoDate=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&!Number.isNaN(Date.parse(d+'T12:00:00Z'))&&new Date(d+'T12:00:00Z').toISOString().slice(0,10)===d;
const before=(d,days)=>{const x=new Date(d+'T12:00:00Z');x.setUTCDate(x.getUTCDate()-days);return x.toISOString().slice(0,10)};
const errorCode=e=>e?.diagnosticCode??(e instanceof SyntaxError?'INVALID_UPSTREAM_JSON':'SOURCE_OR_PROVIDER_UNAVAILABLE');
const fail=code=>Object.assign(Error(code),{diagnosticCode:code});
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const READY=new Set(['latest','market_closed']);
export function latestCompletedSession(now){
 let d=nyClock(now).localDate;
 while(!isCompletedNyseSession(d,now))d=before(d,1);
 return d;
}
export function parseUpstream(bytes,stage){
 try{return JSON.parse(bytes)}catch{throw fail(stage+'_INVALID_JSON')}
}
export async function get(fetcher,url,headers={},stage='UPSTREAM',sleep=delay){
 return requestText(fetcher,url,{headers:{'User-Agent':'Gold50-Research-Forward/2',...headers},stage,sleep});
}
export const WAITABLE=new Set(['UPSTREAM_STATE_NOT_READY','SOURCE_STALE','UPSTREAM_SIGNAL_STALE',
 'GITHUB_MARKET_DATE_PENDING','GLD_STALE','GLD_MISSING']);

const makeStatus=(rows,now,attempt,code)=>({
 schemaVersion:1,baseline:BASELINE,startDate:START,
 state:attempt==='BLOCKED'?'CHECK_DATA':rows.length?'ACCUMULATING':'WAITING_FIRST_VALID_SESSION',
 validObservations:rows.length,lastRecordedSession:rows.at(-1)?.marketDataDate??null,
 lastAllocation:rows.at(-1)?.target??null,
 nextExpectedSession:rows.length?nextNyseSession(rows.at(-1).marketDataDate):START,
 attempt,reasonCode:code??null,evaluatedAt:now,
 observedSegments:rows.reduce((n,r,i)=>n+(i===0||r.continuity?.kind==='UNOBSERVED_GAP'?1:0),0),
 unobservedGapCount:rows.filter(r=>r.continuity?.kind==='UNOBSERVED_GAP').length,
 performanceCertification:'NOT_AVAILABLE_SIGNAL_TRACK_ONLY',
 mode:'SHADOW_RESEARCH',authority:'NONE_SHADOW_ONLY',
 brokerOrderAllowed:false,manualUserOrdersOnly:true,rawTiingoOhlcPersisted:false
});
export function validateRows(rows){
 if(!Array.isArray(rows))throw Error('INVALID_FORWARD_LEDGER');
 for(let i=0;i<rows.length;i++){
  const r=rows[i];
  if(r?.baseline!==BASELINE||r.strategyId!==STRATEGY_ID||
   r.strategyVersion!==STRATEGY_VERSION||!isoDate(r.marketDataDate)||
   !isNyseSession(r.marketDataDate)||r.marketDataDate<START||
   !SHA40.test(r.sourceCommit)||!SHA256.test(r.signalSha256)||!SHA256.test(r.statusSha256)||
   !SHA256.test(r.gldDataSha256)||r.brokerOrderAllowed!==false||
   r.mode!=='SHADOW_RESEARCH'||r.target==null||
   !['TQQQ','GLD','CASH'].every(k=>validWeight(r.target[k]))||
   r.execution?.brokerOrderAllowed!==false||
   Math.abs(r.target.TQQQ+r.target.GLD+r.target.CASH-1)>1e-9)
   throw Error('INVALID_FORWARD_RECORD');
  const expected=i?nextNyseSession(rows[i-1].marketDataDate):START;
  if(r.marketDataDate<expected)throw Error('FORWARD_LEDGER_DATE_GAP_OR_DUPLICATE');
  if(r.marketDataDate>expected){
   if(r.continuity?.kind!=='UNOBSERVED_GAP'||r.continuity.expectedDate!==expected)
    throw Error('UNATTESTED_FORWARD_GAP');
  }else if(r.continuity?.kind==='UNOBSERVED_GAP')throw Error('FALSE_FORWARD_GAP_MARKER');
 }
 return rows;
}
async function load(path){
 let raw='';try{raw=await readFile(path,'utf8')}catch(e){if(e.code!=='ENOENT')throw e}
 return validateRows(raw.split(/\r?\n/).filter(Boolean).map(s=>JSON.parse(s)));
}
/** Always read the signal/status pair at a single immutable commit. */
export async function sourceAtCommit(sha,fetcher=globalThis.fetch,sleep=delay,archiveDate=null){
 if(!SHA40.test(sha))throw fail('UNTRUSTED_OPS_STATE_REF');
 if(archiveDate!==null&&!/^\d{4}-\d{2}-\d{2}$/.test(archiveDate))throw fail('ARCHIVE_DATE_INVALID');
 const base=RAW+sha+'/github-pages/public/data/'+(archiveDate?'signal-archive/'+archiveDate+'/':'');
 const [signalBytes,statusBytes]=await Promise.all([
  get(fetcher,base+'signal.json',{},'GITHUB_SIGNAL',sleep),
  get(fetcher,base+'status.json',{},'GITHUB_STATUS',sleep)
 ]);
 return{sha,archiveDate,signalBytes,statusBytes,signal:parseUpstream(signalBytes,'GITHUB_SIGNAL'),
  status:parseUpstream(statusBytes,'GITHUB_STATUS')};
}
export async function pinnedSource(fetcher=globalThis.fetch,sleep=delay,{archive=false}={}){
 let sha;
 // Public git transport is independent of REST API rate limits. It is never
 // selected by event payload, and both paths still pin all reads to one SHA.
 if(process.env.GH_REF_TRANSPORT==='git'){
  try{
   const {stdout}=await promisify(execFile)('git',['ls-remote','https://github.com/rinko0211/tqqq-signal-lab.git','refs/heads/ops-state'],{timeout:15000,maxBuffer:10000});
   const match=stdout.trim().match(/^([a-f0-9]{40})\s+refs\/heads\/ops-state$/);
   if(match)sha=match[1];
  }catch{} // one authenticated REST fallback, with cause-specific retries
 }
 if(!sha){
  const root=parseUpstream(await get(fetcher,REF_URL,process.env.GH_READ_TOKEN?{Authorization:'Bearer '+process.env.GH_READ_TOKEN,Accept:'application/vnd.github+json'}:{},'GITHUB_REF',sleep),'GITHUB_REF');
  sha=root?.object?.sha;
  if(root?.ref!=='refs/heads/ops-state'||root.object?.type!=='commit'||!SHA40.test(sha))throw fail('UNTRUSTED_OPS_STATE_REF');
 }
 const current=await sourceAtCommit(sha,fetcher,sleep);
 if(!archive)return current;
 let index;
 try{index=parseUpstream(await get(fetcher,RAW+sha+'/github-pages/public/data/signal-archive/index.json',{},'GITHUB_ARCHIVE',sleep),'GITHUB_ARCHIVE')}
 catch(e){if(e.diagnosticCode==='GITHUB_ARCHIVE_HTTP_404')return current;throw e}
 if(index.schemaVersion!==1||index.prospectiveOnly!==true||!Array.isArray(index.entries)||index.entries.length>10000)
  throw fail('ARCHIVE_INDEX_INVALID');
 let prior='';
 for(const e of index.entries){
  if(!isoDate(e.marketDataDate)||e.marketDataDate<=prior||!SHA256.test(e.signalSha256)||!SHA256.test(e.statusSha256))throw fail('ARCHIVE_INDEX_INVALID');
  prior=e.marketDataDate;
 }
 const entry=index.entries.find(e=>e.marketDataDate===current.signal.dataDate);
 const selected=entry?await archivedSource(sha,entry,fetcher,sleep):current;
 return {...selected,archiveEntries:index.entries};
}
export async function archivedSource(sha,entry,fetcher,sleep=delay){
 const source=await sourceAtCommit(sha,fetcher,sleep,entry.marketDataDate);
 if(sha256(source.signalBytes)!==entry.signalSha256||sha256(source.statusBytes)!==entry.statusSha256||source.signal.dataDate!==entry.marketDataDate)
  throw fail('ARCHIVE_HASH_MISMATCH');
 return source;
}
export function deliveryClass(source,receivedAt){
 const d=source.signal?.dataDate;
 if(!isoDate(d))return 'DELIVERY_INVALID_DATE';
 const intended=nextNyseSession(d);
 if(executionWindow(intended,source.signal.generatedAt)!=='UPCOMING_OPEN')return 'UPSTREAM_GENERATION_LATE';
 if(executionWindow(intended,receivedAt)!=='UPCOMING_OPEN')return 'DOWNSTREAM_RECEIPT_LATE';
 return 'ON_TIME';
}
export async function auditDeliveries({source,rows,now,path,fetcher,sleep=delay}){
 let text='';try{text=await readFile(path,'utf8')}catch(e){if(e.code!=='ENOENT')throw e}
 const prior=text.split(/\r?\n/).filter(Boolean).map(JSON.parse);
 const keys=new Set(prior.map(r=>r.key));
 for(const entry of source.archiveEntries??[]){
  if(entry.marketDataDate>latestCompletedSession(now)||rows.some(r=>r.marketDataDate===entry.marketDataDate))continue;
  const key=entry.marketDataDate+':'+entry.signalSha256+':'+entry.statusSha256;
  if(keys.has(key))continue;
  const archived=await archivedSource(source.sha,entry,fetcher,sleep);
  const classification=deliveryClass(archived,now);
  if(classification==='ON_TIME')continue; // successful observation itself is the receipt
  const issues=validateSource({signal:archived.signal,status:archived.status,sourceBytes:archived.signalBytes,now}).issues;
  const receipt={schemaVersion:1,key,marketDataDate:entry.marketDataDate,sourceCommit:source.sha,
   sourceArchiveDate:entry.marketDataDate,signalSha256:entry.signalSha256,statusSha256:entry.statusSha256,
   generatedAt:archived.signal.generatedAt,capturedAt:entry.capturedAt,receivedAt:now,
   persistedAt:null,persistenceTimeVerified:false,intendedExecutionDate:nextNyseSession(entry.marketDataDate),
   upstreamExecutionDate:archived.signal.signal?.executionDate??null,classification,validationIssues:issues,
   observationClass:'DELAYED_AUDIT_ONLY',liveObservation:false,modelExecutionAllowed:false,brokerOrderAllowed:false};
  await mkdir(dirname(path),{recursive:true});await writeFile(path,JSON.stringify(receipt)+'\n',{flag:'a'});keys.add(key);
 }
}
const stable=x=>Array.isArray(x)?x.map(stable):x&&typeof x==='object'?
 Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])])):x;
function economicSignal(signal){
 const {generatedAt,state,warnings,suggestion,...decision}=signal;
 return JSON.stringify(stable(decision));
}
export async function verifiedRecordedSource(row,fetcher,sleep=delay){
 const original=await sourceAtCommit(row.sourceCommit,fetcher,sleep,row.sourceArchiveDate??null);
 if(sha256(original.signalBytes)!==row.signalSha256||sha256(original.statusBytes)!==row.statusSha256||
  original.signal.dataDate!==row.marketDataDate||original.signal.signal?.target!==row.sourceTarget)
  throw fail('RECORDED_SOURCE_HASH_MISMATCH');
 return original;
}
export async function classifyRevision(source,row,fetcher,sleep=delay,now=new Date().toISOString()){
 const original=await verifiedRecordedSource(row,fetcher,sleep);
 const d=row.marketDataDate;
 const duplicateStates=new Set([...READY,...(d===latestCompletedSession(now)?["market_pending","not_updated"]:[])]);
 if(economicSignal(source.signal)!==economicSignal(original.signal)||
  source.status?.signalDate!==d||source.status?.marketDataDate!==d||
  !duplicateStates.has(source.signal?.state)||!duplicateStates.has(source.status?.state)||
  source.status?.actionStatus!=='success'||(source.status?.errors?.length??0)>0)
  return{kind:'BLOCKED',code:'ORIGINAL_SOURCE_REVISED'};
 return{kind:'DUPLICATE',code:'REGENERATED_SOURCE_EQUIVALENT'};
}
export function decideForward({now,source,gold,rows}){
 validateRows(rows);
 if(!source||!SHA40.test(source.sha)||!isoDate(source.signal?.dataDate))
  return{kind:'BLOCKED',code:'INVALID_TQQQ_SOURCE'};
 const d=source.signal.dataDate;
 if(d<START)return{kind:'WAIT',code:'BEFORE_PROSPECTIVE_START'};
 const last=rows.at(-1);
 if(last?.marketDataDate===d){
  if(completedNyseSessionsSince(source.signal.generatedAt,now)>0)
   return{kind:'BLOCKED',code:'UPSTREAM_SIGNAL_STALE'};
  return source.signalBytes&&source.statusBytes&&
   last.signalSha256===sha256(source.signalBytes)&&
   last.statusSha256===sha256(source.statusBytes)?
    {kind:'DUPLICATE',code:'EXACT_SESSION_ALREADY_RECORDED'}:
    {kind:'BLOCKED',code:'ORIGINAL_SOURCE_REVISED'};
 }
 const expected=last?nextNyseSession(last.marketDataDate):START;
 if(d<expected)return{kind:'BLOCKED',code:'OUT_OF_ORDER_SESSION'};
 const gap=d>expected;
 if(last&&!gap&&source.signal?.signal?.previousTarget!==last.sourceTarget)
  return{kind:'BLOCKED',code:'SIGNAL_TARGET_CONTINUITY_MISMATCH'};
 const a=buildShadowArtifact({signal:source.signal,status:source.status,gold,sourceBytes:source.signalBytes,now});
 if(a.status!=='SHADOW_ONLY'||a.diagnostics.issues.length)
  return{kind:'BLOCKED',code:a.diagnostics.issues[0]??'SHADOW_NOT_READY'};
 const replay=buildShadowArtifact({signal:source.signal,status:source.status,gold,sourceBytes:source.signalBytes,now});
 if(sha256(JSON.stringify(canonicalDecision(a)))!==sha256(JSON.stringify(canonicalDecision(replay))))
  return{kind:'BLOCKED',code:'SHADOW_REPLAY_MISMATCH'};
 const safe=sanitizeArtifact(a);
 if(safe.execution.brokerOrderAllowed!==false||safe.diagnostics.authority!=='NONE_SHADOW_ONLY')
  return{kind:'BLOCKED',code:'UNEXPECTED_TRADING_AUTHORITY'};
 return{kind:'APPEND',record:{
  schemaVersion:1,baseline:BASELINE,mode:'SHADOW_RESEARCH',strategyId:STRATEGY_ID,
  strategyVersion:STRATEGY_VERSION,marketDataDate:d,observedAt:now,
  sourceCommit:source.sha,...(source.archiveDate?{sourceArchiveDate:source.archiveDate}:{}),signalSha256:sha256(source.signalBytes),
  statusSha256:sha256(source.statusBytes),gldDataSha256:gold.dataSha256,
  sourceTarget:source.signal.signal.target,
  continuity:gap?{kind:'UNOBSERVED_GAP',expectedDate:expected,actualDate:d}:
   {kind:last?'CONTIGUOUS':'INITIAL',expectedDate:expected,actualDate:d},
  target:safe.target,execution:{earliestLegalDate:safe.execution.earliestLegalDate,
   estimatedManualOrderLegs:gap?null:safe.execution.estimatedBrokerLegs,
   manualLegEstimateReliable:!gap,
   actionDay:gap?null:safe.execution.actionDay,brokerOrderAllowed:false},
  status:'VALID_RESEARCH_SIGNAL',replayVerified:true,
  performanceStatus:'NOT_CERTIFIED_NO_PORTFOLIO_PNL_INFERRED',
  brokerOrderAllowed:false,rawTiingoOhlcPersisted:false
 }};
}
export async function runLongForward({
 now,clock=()=>new Date().toISOString(),token=process.env.TIINGO_API_TOKEN,
 rowsPath=resolve('forward/ledger.jsonl'),statusPath=resolve('forward/status.json'),
 fetcher=globalThis.fetch,sleep=delay,polls=3,pollDelayMs=30000,
 archive=process.env.FORWARD_ARCHIVE_ENABLED==='true',
 deliveryPath=resolve(dirname(rowsPath),'delivery-ledger.jsonl')
}={}){
 const rows=await load(rowsPath);
 let d, evaluatedAt;
 for(let i=0;i<polls;i++){
 evaluatedAt=now??clock();
 try{
  const source=await pinnedSource(fetcher,sleep,{archive});
  if(archive)await auditDeliveries({source,rows,now:evaluatedAt,path:deliveryPath,fetcher,sleep});
  const marketDate=source.signal?.dataDate;
  if(!isoDate(marketDate))throw fail('GITHUB_SIGNAL_INVALID_DATE');
  if(marketDate>=START&&marketDate<latestCompletedSession(evaluatedAt)){
   d={kind:'BLOCKED',code:'GITHUB_MARKET_DATE_PENDING'};
  }else if(marketDate<START||marketDate===rows.at(-1)?.marketDataDate){
   d=decideForward({now:evaluatedAt,source,gold:null,rows});
   if(d.code==='ORIGINAL_SOURCE_REVISED')
    d=await classifyRevision(source,rows.at(-1),fetcher,sleep,evaluatedAt);
  }else if(!READY.has(source.signal?.state)||!READY.has(source.status?.state)){
   d={kind:'BLOCKED',code:'UPSTREAM_STATE_NOT_READY'};
  }else if(deliveryClass(source,evaluatedAt)!=='ON_TIME'){
   d={kind:'BLOCKED',code:deliveryClass(source,evaluatedAt)};
  }else if(!token){
   d={kind:'BLOCKED',code:'TIINGO_API_TOKEN_MISSING'};
  }else{
   const url=GLD+'?startDate='+before(source.signal.dataDate,14)+
    '&endDate='+source.signal.dataDate;
   const bytes=await get(fetcher,url,{Authorization:'Token '+token,Accept:'application/json'},'TIINGO_GLD',sleep);
   evaluatedAt=now??clock();
   const parsed=parseUpstream(bytes,'TIINGO_GLD');
   if(!Array.isArray(parsed))throw fail('TIINGO_GLD_INVALID_BARS');
   const gold=tiingoBarsFromResponse(parsed,evaluatedAt);
   gold.dataSha256=sha256(bytes);
   if(archive)await auditDeliveries({source,rows,now:evaluatedAt,path:deliveryPath,fetcher,sleep});
   if(marketDate<latestCompletedSession(evaluatedAt))d={kind:'BLOCKED',code:'GITHUB_MARKET_DATE_PENDING'};
   else if(deliveryClass(source,evaluatedAt)!=='ON_TIME')d={kind:'BLOCKED',code:deliveryClass(source,evaluatedAt)};
   else d=decideForward({now:evaluatedAt,source,gold,rows});
  }
 }catch(e){d={kind:'BLOCKED',code:errorCode(e)}}
 if(d.kind!=='BLOCKED'||!WAITABLE.has(d.code)||i===polls-1)break;
 await sleep(pollDelayMs);
 }
 if(d.kind==='APPEND'){
  await mkdir(dirname(rowsPath),{recursive:true});
  await writeFile(rowsPath,JSON.stringify(d.record)+'\n',{flag:'a',encoding:'utf8'});
  rows.push(d.record);
 }
 let st=makeStatus(rows,evaluatedAt,d.kind,d.code);
 await mkdir(dirname(statusPath),{recursive:true});
 let prior=null;try{prior=JSON.parse(await readFile(statusPath,'utf8'))}catch{}
 st={...st,lastSuccessfulObservedAt:rows.at(-1)?.observedAt??null,
  lastAttemptAt:evaluatedAt,lastHeartbeat:evaluatedAt,
  consecutiveFailures:d.kind==='BLOCKED'?(prior?.consecutiveFailures??0)+1:0,
  expectedCompletedSession:latestCompletedSession(evaluatedAt)};
 await writeFile(statusPath,JSON.stringify(st,null,2)+'\n','utf8');
 return{decision:d.kind,reason:d.code??null,status:st};
}
if(process.argv[1]&&import.meta.url===new URL('file://'+process.argv[1]).href){
 const result=await runLongForward();
 process.stdout.write(JSON.stringify({decision:result.decision,reason:result.reason,
  state:result.status.state,last:result.status.lastRecordedSession,
  brokerOrderAllowed:false})+'\n');
 if(result.decision==='BLOCKED')process.exitCode=1;
}
