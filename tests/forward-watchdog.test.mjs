import test from 'node:test';import assert from 'node:assert/strict';
import {recoveryDecision,dispatchObservation,latestRunFailed} from '../src/forward-watchdog.mjs';
test('scheduler omission recovers only missing data; active runs and recent retries are not duplicated',()=>{
 const input={expected:'2026-12-21',covered:false,runs:[],now:10000000};
 assert.equal(recoveryDecision(input).dispatch,true);
 assert.equal(recoveryDecision({...input,covered:true}).dispatch,false);
 for(const status of ['queued','in_progress','waiting','pending','requested'])
  assert.equal(recoveryDecision({...input,runs:[{status}]}).state,'OBSERVATION_IN_FLIGHT');
 assert.equal(recoveryDecision({...input,runs:[{status:'completed',created_at:new Date(9999999).toISOString()}]}).state,'RETRY_COOLDOWN');
});
test('watchdog cannot dispatch strategy promotion, other repo or non-main workflow',async()=>{
 await assert.rejects(dispatchObservation(()=>assert.fail(),'rinko0211/tqqq-signal-lab','approve-production.yml','fixture'),/UNAUTHORIZED_WORKFLOW/);
 let observed;await dispatchObservation(async(url,opts)=>{observed={url,opts};return {status:204}},
 'rinko0211/tqqq-signal-lab','daily-signal.yml','fixture');
 assert.deepEqual(JSON.parse(observed.opts.body),{ref:'main'});assert.equal(observed.opts.redirect,'error');
});

test('failed health is repaired even with existing observations; reruns respect actual start cooldown',()=>{
 const now=Date.parse('2026-12-21T00:00:00Z');
 const input={expected:'2026-12-18',covered:true,healthFailed:true,now,runs:[{status:'completed',created_at:'2026-12-19T00:00:00Z',run_started_at:'2026-12-20T23:59:00Z'}]};
 assert.equal(recoveryDecision(input).state,'RETRY_COOLDOWN');
 assert.equal(recoveryDecision({...input,runs:[]}).state,'LATEST_FETCH_FAILED');
 assert.equal(recoveryDecision({...input,healthFailed:false}).state,'CURRENT');
});
test('failed publication recovers current coverage, but an older failure cannot override the latest successful run',()=>{
 const failed={created_at:'2026-12-19T00:00:00Z',run_started_at:'2026-12-21T00:00:00Z',conclusion:'failure'};
 const success={created_at:'2026-12-20T12:00:00Z',run_started_at:'2026-12-20T12:00:00Z',conclusion:'success'};
 assert.equal(latestRunFailed([success,failed]),true);
 assert.equal(recoveryDecision({covered:true,healthFailed:latestRunFailed([failed]),runs:[],now:Date.parse('2026-12-21T01:00:00Z')}).dispatch,true);
 assert.equal(latestRunFailed([failed,{...success,run_started_at:'2026-12-21T00:01:00Z'}]),false);
 assert.equal(latestRunFailed([]),false);
});
