import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const activeWorkflows = [
  ".github/workflows/phase-c-monitor.yml",
  ".github/workflows/pages.yml",
  ".github/workflows/gold50-long-forward.yml",
  ".github/workflows/gold50-forward-ci.yml",
  ".github/workflows/forward-watchdog.yml",
];

test("Gold50 active workflows pin external actions to immutable SHAs", async () => {
  for (const path of activeWorkflows) {
    const text = await readFile(path, "utf8");
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*-?\s*uses:\s*([^\s#]+)/);
      if (!m) continue;
      const ref = m[1];
      if (ref.startsWith("./")) continue;
      assert.match(ref, /^[^@]+@[0-9a-f]{40}$/i, `${path}: mutable or non-SHA action reference: ${ref}`);
    }
  }
});

test("Gold50 provider job is read-only; privileged persistence uses CAS and immutable prefixes",async()=>{
 const y=await readFile(".github/workflows/gold50-long-forward.yml","utf8");
 const observe=y.slice(y.indexOf("\n  observe:"),y.indexOf("\n  persist:"));
 const persist=y.slice(y.indexOf("\n  persist:"),y.indexOf("\n  enforce:"));
 assert.match(observe,/contents: read/);assert.doesNotMatch(observe,/contents: write/);
 assert.match(observe,/persist-credentials: false/);assert.match(persist,/LEDGER_PREFIX_CHANGED/);
 assert.match(persist,/EXPECTED_BASE_SHA/);assert.doesNotMatch(persist,/TIINGO_API_TOKEN|node src\//);
});

test("Gold50 reruns use the producing observation attempt's candidate without deleting history",async()=>{
 const y=await readFile(".github/workflows/gold50-long-forward.yml","utf8");
 assert.ok(y.includes('candidate_artifact=gold50-forward-candidate-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}'));
 assert.ok(y.includes('name: ${{ steps.base.outputs.candidate_artifact }}'));
 assert.ok(y.includes('name: ${{ needs.observe.outputs.candidate_artifact }}'));
 assert.doesNotMatch(y,/delete-artifact|overwrite: true/);
});
