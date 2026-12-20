import test from 'node:test';import assert from 'node:assert/strict';
import {recoveryDecision,dispatchObservation} from '../src/forward-watchdog.mjs';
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
