import {readFile,appendFile} from 'node:fs/promises';
import {latestCompletedSession} from './long-forward.mjs';
import {recoveryDecision,dispatchObservation,latestRunFailed} from './forward-watchdog.mjs';
import {requestText} from './resilient-http.mjs';
const repo='rinko0211/gold50-shadow-monitor',now=new Date().toISOString(),expected=latestCompletedSession(now);
const [s,p]=await Promise.all(['forward/status.json','forward/performance-status.json'].map(async path=>JSON.parse(await readFile(path,'utf8'))));
const token=process.env.GH_TOKEN,workflow='gold50-long-forward.yml';
const runs=JSON.parse(await requestText(fetch,`https://api.github.com/repos/${repo}/actions/workflows/${workflow}/runs?per_page=10`,
 {headers:{Authorization:'Bearer '+token},stage:'GITHUB_RUNS'})).workflow_runs;
const healthFailed=[s,p].some(status=>(status.consecutiveFailures??0)>0||status.attempt==='BLOCKED'||status.attempt==='FAILED');
const decision=recoveryDecision({expected,healthFailed:healthFailed||latestRunFailed(runs),covered:s.lastRecordedSession===expected&&p.lastMarketDate===expected,runs,now:Date.parse(now)});
if(decision.dispatch)await dispatchObservation(fetch,repo,workflow,token);
console.log(JSON.stringify({heartbeat:now,expected,...decision,brokerOrderAllowed:false}));
if(process.env.GITHUB_STEP_SUMMARY)await appendFile(process.env.GITHUB_STEP_SUMMARY,JSON.stringify({heartbeat:now,expected,...decision},null,2)+'\n');
