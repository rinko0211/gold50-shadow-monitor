import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {sha256} from '../src/shadow.mjs';
import {decideForward,runLongForward,pinnedSource,deliveryClass,BASELINE,auditDeliveries} from '../src/long-forward.mjs';
import {runPerformance} from '../src/forward-valuation.mjs';
import {tiingoBarsFromResponse} from '../src/phase-c-monitor.mjs';
import {executionWindow,nextNyseSession} from '../src/calendar.mjs';
const sha='a'.repeat(40),now='2026-12-22T00:00:00Z';
function source(date='2026-12-21'){
 const signal={dataDate:date,generatedAt:date+'T22:00:00Z',platformMode:'RESEARCH',assetTicker:'TQQQ',
  strategyVersion:'VS13-v1.0',state:'latest',assetClose:100,
  signal:{date,target:0,previousTarget:0,executionDate:nextNyseSession(date)}};
 const status={generatedAt:signal.generatedAt,marketDataDate:date,signalDate:date,state:'latest',actionStatus:'success',errors:[]};
 return {sha,signal,status,signalBytes:JSON.stringify(signal),statusBytes:JSON.stringify(status)};
}
function gold(d='2026-12-21',at=now){const g=tiingoBarsFromResponse([{date:d,open:200,high:201,low:199,close:200,splitFactor:1}],at);g.dataSha256='b'.repeat(64);return g}
function mock(current,old=current,index=null){return async(url)=>{
 if(url.includes('/git/ref/'))return new Response(JSON.stringify({ref:'refs/heads/ops-state',object:{type:'commit',sha}}));
 if(url.endsWith('/signal-archive/index.json'))return index?new Response(JSON.stringify(index)):new Response('',{status:404});
 const s=url.includes('/2026-12-21/')?old:current;
 if(url.endsWith('/signal.json'))return new Response(s.signalBytes);
 if(url.endsWith('/status.json'))return new Response(s.statusBytes);
 if(url.includes('tiingo.com')){
 const t=url.includes('/TQQQ/')?100:200;return new Response(JSON.stringify([{date:'2026-12-22',open:t,high:t+1,low:t-1,close:t,splitFactor:1}]));
 }
 throw Error('unexpected endpoint');
}}
function entry(s){return {marketDataDate:s.signal.dataDate,generatedAt:s.signal.generatedAt,capturedAt:s.signal.generatedAt,
 signalSha256:sha256(s.signalBytes),statusSha256:sha256(s.statusBytes)}}
test('archive resolves coherent pair at pinned SHA and rejects hash corruption',async()=>{
 const s=source(),index={schemaVersion:1,prospectiveOnly:true,entries:[entry(s)]};
 const f=mock(s,s,index),r=await pinnedSource(f,async()=>{},{archive:true});
 assert.equal(r.archiveDate,'2026-12-21');assert.equal(r.signal.dataDate,'2026-12-21');
 index.entries[0].signalSha256='f'.repeat(64);
 await assert.rejects(pinnedSource(f,async()=>{},{archive:true}),/ARCHIVE_HASH_MISMATCH/);
});
test('late upstream, delayed receiver and on-time evidence have separate classes',()=>{
 const s=source();assert.equal(deliveryClass(s,now),'ON_TIME');
 assert.equal(deliveryClass(s,'2026-12-22T14:30:00Z'),'DOWNSTREAM_RECEIPT_LATE');
 s.signal.generatedAt='2026-12-22T14:30:00Z';
 assert.equal(deliveryClass(s,'2026-12-22T15:00:00Z'),'UPSTREAM_GENERATION_LATE');
});
test('lost and duplicate events leave one delayed audit receipt and no LIVE row',async()=>{
 const s=source(),dir=await mkdtemp(join(tmpdir(),'gold-delivery-')),path=join(dir,'delivery.jsonl');
 s.archiveEntries=[entry(s)];
 const params={source:s,rows:[],now:'2026-12-22T22:00:00Z',path,fetcher:mock(s)};
 await auditDeliveries(params);const first=await readFile(path,'utf8');await auditDeliveries(params);
 assert.equal(await readFile(path,'utf8'),first);const r=JSON.parse(first);
 assert.equal(r.liveObservation,false);assert.equal(r.modelExecutionAllowed,false);assert.equal(r.classification,'DOWNSTREAM_RECEIPT_LATE');
 assert.equal(r.persistenceTimeVerified,false);assert.equal(r.persistedAt,null);
});
test('after-open unchanged target cannot enter live ledger; heartbeat advances on repeated failure',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'gold-late-')),s=source(),rowsPath=join(dir,'ledger.jsonl'),statusPath=join(dir,'status.json');
 for(const at of ['2026-12-22T15:00:00Z','2026-12-22T15:01:00Z']){
 const r=await runLongForward({now:at,token:'test',fetcher:mock(s),rowsPath,statusPath,sleep:async()=>{}});
 assert.equal(r.decision,'BLOCKED');assert.equal(r.reason,'DOWNSTREAM_RECEIPT_LATE');
 }
 const status=JSON.parse(await readFile(statusPath,'utf8'));assert.equal(status.evaluatedAt,'2026-12-22T15:01:00Z');assert.equal(status.consecutiveFailures,2);
 await assert.rejects(readFile(rowsPath),{code:'ENOENT'});
});
test('Gold allocation failure does not stop valuation using verified previous allocation and independent current close',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'gold-independent-')),old=source(),current=source('2026-12-22');
 const row=decideForward({now,source:old,gold:gold(),rows:[]}).record;
 assert.ok(row);row.sourceArchiveDate='2026-12-21';
 await writeFile(join(dir,'signals.jsonl'),JSON.stringify(row)+'\n');
 await writeFile(join(dir,'signal-status.json'),JSON.stringify({baseline:BASELINE,state:'CHECK_DATA',lastRecordedSession:'2026-12-21',validObservations:1}));
 const params={now:'2026-12-23T00:00:00Z',token:'test',fetcher:mock(current,old),signalsPath:join(dir,'signals.jsonl'),
 signalStatusPath:join(dir,'signal-status.json'),rowsPath:join(dir,'prices.jsonl'),statusPath:join(dir,'price-status.json'),sleep:async()=>{}};
 const before=await readFile(params.signalsPath,'utf8');const result=await runPerformance(params);
 assert.equal(result.decision,'APPEND',result.reason);const r=JSON.parse(await readFile(params.rowsPath,'utf8'));
 assert.equal(r.signalDate,'2026-12-21');assert.equal(r.priceObservationClass,'PRICE_ONLY');assert.equal(r.continuity.kind,'GAP_RESET');
 assert.equal(await readFile(params.signalsPath,'utf8'),before);
 const again=await runPerformance({...params,now:'2026-12-23T00:01:00Z'});assert.equal(again.decision,'DUPLICATE');
 assert.equal(JSON.parse(await readFile(params.statusPath,'utf8')).evaluatedAt,'2026-12-23T00:01:00Z');
});
test('missing prior allocation or prior observation after open fails valuation without bridging the gap',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'gold-unsafe-')),s=source(),row=decideForward({now,source:s,gold:gold(),rows:[]}).record;
 row.observedAt='2026-12-22T15:00:00Z';
 await writeFile(join(dir,'s.jsonl'),JSON.stringify(row)+'\n');
 await writeFile(join(dir,'status.json'),JSON.stringify({baseline:BASELINE,lastRecordedSession:'2026-12-21',validObservations:1}));
 const r=await runPerformance({now:'2026-12-23T00:00:00Z',signalsPath:join(dir,'s.jsonl'),signalStatusPath:join(dir,'status.json'),
 rowsPath:join(dir,'p.jsonl'),statusPath:join(dir,'ps.json'),token:'test',fetcher:async()=>assert.fail('must reject locally')});
 assert.equal(r.reason,'PREVIOUS_SIGNAL_MISSED_OPEN');
});
test('Friday to Monday, holidays, DST preserve the frozen next-open model',()=>{
 assert.equal(nextNyseSession('2026-12-24'),'2026-12-28');assert.equal(nextNyseSession('2026-12-18'),'2026-12-21');
 assert.equal(executionWindow('2027-03-15','2027-03-15T13:29:59Z'),'UPCOMING_OPEN');
 assert.equal(executionWindow('2027-03-15','2027-03-15T13:30:00Z'),'OPEN_PASSED');
});
test('a provider request crossing the open cannot persist an unchanged target as timely LIVE',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'gold-cross-open-')),s=source();let ticks=0;
 const f=mock(s);const fetcher=async url=>url.includes('tiingo.com')?new Response(JSON.stringify([{date:'2026-12-21',open:200,high:201,low:199,close:200,splitFactor:1}])):f(url);
 const r=await runLongForward({clock:()=>++ticks===1?'2026-12-22T14:29:59Z':'2026-12-22T14:30:01Z',
 token:'test',fetcher,rowsPath:join(dir,'l.jsonl'),statusPath:join(dir,'s.json'),sleep:async()=>{}});
 assert.equal(r.decision,'BLOCKED');assert.equal(r.reason,'DOWNSTREAM_RECEIPT_LATE');
});
test('same economic duplicate during next intraday pending state remains a duplicate, never a new LIVE row',async()=>{
 const {classifyRevision}=await import('../src/long-forward.mjs');const s=source(),r=decideForward({now,source:s,gold:gold(),rows:[]}).record;
 const changed=structuredClone(s);changed.signal.state='market_pending';changed.status.state='market_pending';
 changed.signal.generatedAt='2026-12-22T12:00:00Z';changed.status.generatedAt=changed.signal.generatedAt;
 changed.signalBytes=JSON.stringify(changed.signal);changed.statusBytes=JSON.stringify(changed.status);
 assert.equal((await classifyRevision(changed,r,mock(s),async()=>{},'2026-12-22T12:00:00Z')).kind,'DUPLICATE');
 changed.signal.signal.target=0.5;
 assert.equal((await classifyRevision(changed,r,mock(s),async()=>{},'2026-12-22T12:00:00Z')).code,'ORIGINAL_SOURCE_REVISED');
});
