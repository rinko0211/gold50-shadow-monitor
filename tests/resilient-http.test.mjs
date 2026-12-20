import test from 'node:test';
import assert from 'node:assert/strict';
import {requestText,retryPolicy} from '../src/resilient-http.mjs';
const noWait=async()=>{};
for(const status of [408,425,429,500,502,503,504])test('HTTP '+status+' retries the individual request',async()=>{
 let n=0;const waits=[];
 const f=async()=>++n===1?new Response('',{status,headers:{'Retry-After':'2'}}):new Response('{}');
 assert.equal(await requestText(f,'https://example.invalid',{sleep:async ms=>waits.push(ms),random:()=>0}),'{}');
 assert.equal(n,2);assert.equal(waits[0],2000);
});
for(const body of ['', '<html>secret</html>', '{broken'])test('invalid response retries then closes: '+JSON.stringify(body),async()=>{
 let n=0;await assert.rejects(requestText(async()=>{n++;return new Response(body)},'https://example.invalid',
 {sleep:noWait,stage:'TEST'}),/TEST_(EMPTY_BODY|HTML_RESPONSE|INVALID_JSON)/);assert.equal(n,3);
});
test('timeout retries without exposing provider exception or token',async()=>{
 let n=0;await assert.rejects(requestText(async()=>{n++;throw Error('secret credential')},'https://example.invalid',
 {sleep:noWait,stage:'TEST'}),e=>e.message==='TEST_NETWORK_OR_TIMEOUT');assert.equal(n,3);
});
test('permission 403 fails immediately; rate-limit 403 respects primary/secondary headers',async()=>{
 let n=0;await assert.rejects(requestText(async()=>{n++;return new Response('secret',{status:403})},'https://example.invalid',
 {sleep:noWait}),/HTTP_403/);assert.equal(n,1);
 const primary=new Response('',{status:403,headers:{'x-ratelimit-remaining':'0','x-ratelimit-reset':'102'}});
 assert.deepEqual(retryPolicy(primary,100000),{retry:true,code:'RATE_LIMIT_PRIMARY',waitMs:3000});
 assert.deepEqual(retryPolicy(new Response('',{status:403,headers:{'retry-after':'4'}})),{retry:true,code:'RATE_LIMIT_SECONDARY',waitMs:4000});
 const waits=[];n=0;
 await requestText(async()=>++n===1?primary:new Response('{}'),'https://example.invalid',
 {clock:()=>100000,sleep:async ms=>waits.push(ms),random:()=>0});assert.equal(waits[0],3000);
});
test('long Retry-After is deferred without hammering or truncating mandated wait',async()=>{
 let n=0;await assert.rejects(requestText(async()=>{n++;return new Response('',{status:429,headers:{'Retry-After':'3600'}})},
 'https://example.invalid',{sleep:()=>assert.fail('must defer')}),/HTTP_429/);assert.equal(n,1);
});
test('HTTP date Retry-After and JSON content-type HTML both handled',async()=>{
 assert.equal(retryPolicy(new Response('',{status:429,headers:{'retry-after':'Thu, 01 Jan 1970 00:00:03 GMT'}}),1000).waitMs,2000);
 let n=0;await assert.rejects(requestText(async()=>{n++;return new Response('{}',{headers:{'content-type':'text/html'}})},
 'https://example.invalid',{sleep:noWait}),/HTML_RESPONSE/);assert.equal(n,3);
});

test('TLS validation and rejected redirects are distinct permanent failures, never bypassed',async()=>{
 for(const [cause,expected] of [[{code:'SELF_SIGNED_CERT_IN_CHAIN'},'TLS_VERIFICATION_FAILED_SELF_SIGNED_CERT_IN_CHAIN'],
 [{message:'unexpected redirect'},'REDIRECT_REJECTED']]){
  let n=0;await assert.rejects(requestText(async()=>{n++;throw Object.assign(Error('secret URL'),{cause})},'https://example.invalid',
   {sleep:noWait,stage:'TEST'}),e=>e.message==='TEST_'+expected);assert.equal(n,1);
 }
});
test('safe DNS/socket diagnostics retain retry without leaking arbitrary exception text',async()=>{
 let n=0;await assert.rejects(requestText(async()=>{n++;throw Object.assign(Error('secret URL'),{cause:{code:'EAI_AGAIN'}})},
  'https://example.invalid',{sleep:noWait,stage:'TEST'}),/TEST_NETWORK_OR_TIMEOUT_EAI_AGAIN/);assert.equal(n,3);
});
