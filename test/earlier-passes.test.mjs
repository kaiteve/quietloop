// Going back to code that already passed reuses that pass; a failure or a flaky pass on it ends that.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ql, using, write } from "./helpers/repo.mjs";

// Passes while code.txt holds no "bad" and the ignored file "red" is absent; notes each run outside the inputs.
const CHECK = 'const fs=require("fs");fs.appendFileSync("runs.log","x");const t=fs.readFileSync("code.txt","utf8");if(t.includes("bad")||fs.existsSync("red")){console.log("Error: "+t);process.exit(1)}\n';
const FILES = {
  "check.cjs": CHECK, "code.txt": "one", ".gitignore": ".claude/state/\nruns.log\nred\n",
  "quietloop.yml": "version: 1\njobs:\n  t:\n    run: [node, check.cjs]\nworkflows:\n  quick: [t]\n  full: [t]\n",
};
const runs = (dir) => (existsSync(path.join(dir, "runs.log")) ? readFileSync(path.join(dir, "runs.log"), "utf8").length : 0);
const run = (dir, ...args) => {
  const before = runs(dir);
  const r = ql(dir, "full", "--json", ...args);
  const gate = JSON.parse(r.stdout).gates[0];
  assert.equal(runs(dir) > before, gate.outcome !== "skip", "the result says whether it ran");
  return gate.outcome;
};
const on = (dir, text, ...args) => { write(dir, "code.txt", text); return run(dir, ...args); };
const stateFile = (dir) => path.join(dir, ".claude/state/gates.json");

test("going back to code that passed is a skip, also after other code failed", using(FILES, (dir) => {
  assert.equal(on(dir, "one"), "pass");
  assert.equal(on(dir, "two"), "pass");
  assert.equal(on(dir, "one"), "skip");
  assert.equal(on(dir, "bad"), "fail");
  assert.equal(on(dir, "two"), "skip");
  assert.equal(on(dir, "bad"), "fail", "a failure is never reused");
  assert.equal(on(dir, "three"), "pass", "new code runs");
}));

test("the receipt after going back has the evidence of that code's own run", using(FILES, (dir) => {
  const receipt = () => JSON.parse(ql(dir, "receipt", "--json").stdout).checks[0];
  on(dir, "one");
  const first = receipt();
  assert.equal(first.result, "pass");
  on(dir, "two"); on(dir, "bad");
  write(dir, "code.txt", "one");
  assert.deepEqual(receipt(), first, "before a run");
  assert.match(ql(dir, "why", "t").stdout, /will be skipped/);
  assert.equal(run(dir), "skip");
  assert.deepEqual(receipt(), first, "after a run");
  write(dir, "code.txt", "bad");
  assert.equal(receipt().result, "fail");
}));

test("a failure on code that passed before ends its pass; the pass of other code holds", using(FILES, (dir) => {
  on(dir, "one"); on(dir, "two");
  write(dir, "red", "");
  assert.equal(on(dir, "one", "--force"), "fail");
  assert.equal(run(dir), "fail", "the old pass is not used");
  assert.equal(on(dir, "two"), "skip");
}));

test("a flaky pass ends an earlier clean pass on the same code", using(FILES, (dir) => {
  assert.equal(on(dir, "one"), "pass");
  write(dir, "red", "");
  assert.equal(run(dir, "--force"), "fail");
  rmSync(path.join(dir, "red"));
  assert.equal(run(dir), "flaky");
  assert.equal(on(dir, "two"), "pass");
  assert.notEqual(on(dir, "one"), "skip", "a flaky pass is not reused later either");
}));

test("an old pass runs out, and only the latest ten are kept", using(FILES, (dir) => {
  on(dir, "one"); on(dir, "two");
  const state = JSON.parse(readFileSync(stateFile(dir), "utf8"));
  assert.equal(state.passes.t.length, 2);
  state.passes.t[1].at = new Date(Date.now() - 15 * 86_400_000).toISOString();
  state.passes.t.push(...Array.from({ length: 20 }, (_, i) => ({ key: `k${i}`, at: new Date().toISOString() })));
  writeFileSync(stateFile(dir), JSON.stringify(state));
  assert.equal(on(dir, "one"), "pass", "15 days old: it runs");
  assert.equal(JSON.parse(readFileSync(stateFile(dir), "utf8")).passes.t.length, 10);
}));

test("code edited while its check ran is not remembered as passed", () => {
  // The check itself makes the edit: it starts on "bad" code, which is fixed before it is read.
  const job = '{const fs=require("fs");if(fs.existsSync("fix")){fs.rmSync("fix");fs.writeFileSync("code.txt","good")}}\n' + CHECK;
  for (const args of [[], ["--changed"]]) using({
    ...FILES, "check.cjs": job, ".gitignore": `${FILES[".gitignore"]}fix\n`,
    "quietloop.yml": FILES["quietloop.yml"].replace("check.cjs]\n", "check.cjs]\n    changed: { run: [node, check.cjs, '{files}'] }\n"),
  }, (dir) => {
    write(dir, "code.txt", "bad");
    write(dir, "fix", "");
    assert.equal(ql(dir, "full", ...args).status, 0);
    assert.equal(readFileSync(path.join(dir, "code.txt"), "utf8"), "good");
    assert.equal(on(dir, "other"), "pass");
    assert.equal(on(dir, "bad"), "fail", `never passed ${args.join()}`);
  })();
});

test("undoing an edit made while the check ran runs the check, also with no other run in between", () => {
  const job = '{const fs=require("fs");if(fs.existsSync("fix")){fs.rmSync("fix");fs.writeFileSync("code.txt","good")}}\n' + CHECK;
  for (const [first, then] of [[[], []], [["--changed"], []], [["--changed"], ["--changed"]]]) using({
    ...FILES, "check.cjs": job, ".gitignore": `${FILES[".gitignore"]}fix\n`,
    "quietloop.yml": FILES["quietloop.yml"].replace("check.cjs]\n", "check.cjs]\n    changed: { run: [node, check.cjs, '{files}'] }\n"),
  }, (dir) => {
    write(dir, "code.txt", "bad");
    write(dir, "fix", "");
    assert.equal(ql(dir, "full", ...first).status, 0);
    assert.equal(on(dir, "bad", ...then), "fail", `never passed: ${first.join() || "full"}, then ${then.join() || "full"}`);
  })();
});

test("a full pass on code edited meanwhile is not what --changed compares with", using({
  ...FILES, "check.cjs": '{const fs=require("fs");if(fs.existsSync("fix")){fs.rmSync("fix");fs.writeFileSync("code.txt","good")}}\n' + CHECK,
  ".gitignore": `${FILES[".gitignore"]}fix\n`, // no `changed` command: --changed runs the whole job
}, (dir) => {
  write(dir, "code.txt", "bad");
  write(dir, "fix", "");
  assert.equal(ql(dir, "full", "--changed").status, 0);
  assert.equal(on(dir, "bad", "--changed"), "fail");
}));
