// `shards: 3`: a slow suite runs as parts that pass, fail, are skipped and are remembered on their own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { using, write, ql } from "./helpers/repo.mjs";
import { loadProject } from "../dist/config.js";
import { coveringJobs } from "../dist/redirect.js";
import { runGraph } from "../dist/engine.js";

// Runs its share of the tests in count.txt and notes that it ran. fail.txt names the part that fails.
const PART = `const fs = require("node:fs");
const [i, n] = process.argv[2].replace("--shard=", "").split("/").map(Number);
fs.appendFileSync(".claude/state/ran.txt", i + "/" + n + "\\n");
const mine = Array.from({ length: Number(fs.readFileSync("count.txt", "utf8")) }, (_, k) => k).filter((k) => k % n === i - 1);
fs.writeFileSync("report-" + i + ".xml", "<testsuite>" + mine.map((k) => '<testcase name="t' + k + '"/>').join("") + "</testsuite>");
if (fs.readFileSync("fail.txt", "utf8").trim() === String(i)) { console.log("Error: part " + i + " is broken"); process.exit(1); }`;
const YML = (extra = "    shards: 3\n    parallel: 2\n") => `version: 1
jobs:
  build:
    run: [node, -e, "0"]
  suite:
    adapter: junit
    with: { run: [node, part.cjs, "--shard={shard}/{shards}"], report: "report-{shard}.xml" }
    needs: [build]
${extra}  after:
    run: [node, -e, "0"]
    needs: [suite]
workflows:
  full: [build, suite, after]
`;
const FILES = { "quietloop.yml": YML(), "part.cjs": PART, "count.txt": "30", "fail.txt": "0", ".gitignore": ".claude/state/\nreport-*.xml\n" };
const ran = (dir) => { const f = path.join(dir, ".claude", "state", "ran.txt"); return existsSync(f) ? readFileSync(f, "utf8").trim().split("\n") : []; };
const receipt = (dir) => JSON.parse(ql(dir, "receipt", "--json").stdout);

test("every part runs once, each is on the receipt, and all are skipped next time", using(FILES, (dir) => {
  const run = ql(dir, "full");
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.deepEqual(ran(dir).sort(), ["1/3", "2/3", "3/3"]);
  const r = receipt(dir);
  assert.equal(r.verdict, "verified");
  assert.deepEqual(r.checks.map((c) => c.name), ["build", "suite-1", "suite-2", "suite-3", "after"]);
  assert.equal(r.checks.reduce((n, c) => n + (c.tests?.total ?? 0), 0), 30);
  assert.equal(ql(dir, "run", "suite").status, 0);
  assert.equal(ran(dir).length, 3);
}));

test("a failing part fails the job and what needs it; afterwards only that part runs again", using(FILES, (dir) => {
  write(dir, "quietloop.yml", YML("    shards: 3\n    inputs: [part.cjs, count.txt]\n    env: [fail.txt]\n"));
  write(dir, "fail.txt", "3");
  const run = ql(dir, "full");
  assert.equal(run.status, 1);
  assert.match(run.stdout, /suite-3 +FAIL/);
  assert.match(run.stdout, /part 3 is broken/);
  assert.equal(receipt(dir).verdict, "not-verified");
  assert.equal(receipt(dir).checks.find((c) => c.name === "after").result, "not-run");
  const before = ran(dir).length;
  assert.equal(ql(dir, "full").status, 1);
  assert.deepEqual(ran(dir).slice(before), ["3/3"]);
}));

test("the job's own name works for run, why and log", using(FILES, (dir) => {
  assert.equal(ql(dir, "suite").status, 0);
  assert.deepEqual(ran(dir).sort(), ["1/3", "2/3", "3/3"]);
  const why = ql(dir, "why", "suite").stdout;
  for (const n of [1, 2, 3]) assert.match(why, new RegExp(`suite-${n}`));
  assert.match(ql(dir, "log", "suite").stderr, /suite-1, suite-2, suite-3/);
  assert.match(ql(dir, "nope").stderr, /Jobs: build, suite, after/);
}));

test("losing tests is seen in the sum of the parts, and moving them between parts is not a loss", using(FILES, (dir) => {
  ql(dir, "full");
  write(dir, "quietloop.yml", YML("    shards: 2\n"));
  const moved = ql(dir, "full"); // 30 tests, now 15 + 15
  assert.equal(moved.status, 0, moved.stdout);
  assert.doesNotMatch(moved.stdout, /NARROWED/);
  write(dir, "count.txt", "12");
  assert.match(ql(dir, "full").stdout, /NARROWED: suite ran 12 test\(s\) in 2 parts, 30 before/);
  const r = receipt(dir);
  assert.equal(r.verdict, "verified-with-findings");
  assert.match(ql(dir, "receipt").stdout, /Fewer tests ran in suite: 12, 30 before/);
  ql(dir, "full"); // cached
  assert.equal(receipt(dir).verdict, "verified-with-findings");
}));

test("losing tests is seen too when the parts are run one by one", using(FILES, (dir) => {
  ql(dir, "full");
  write(dir, "count.txt", "9");
  for (const part of ["suite-1", "suite-2"]) assert.doesNotMatch(ql(dir, "run", part).stdout, /NARROWED/);
  assert.match(ql(dir, "run", "suite-3").stdout, /NARROWED: suite ran 9 test\(s\) in 3 parts, 30 before/);
  assert.equal(ql(dir, "full").status, 0); // the parts are skipped
  assert.equal(receipt(dir).verdict, "verified-with-findings");
  ql(dir, "run", "suite-1", "--force"); // one part again: its new result keeps the finding
  assert.equal(receipt(dir).verdict, "verified-with-findings");
}));

test("undoing an edit brings the finding back with the earlier passes", using(FILES, (dir) => {
  ql(dir, "full");
  write(dir, "count.txt", "9");
  for (const part of ["suite-1", "suite-2", "suite-3"]) ql(dir, "run", part);
  write(dir, "count.txt", "30");
  write(dir, "part.cjs", PART + "\n// edited");
  ql(dir, "run", "suite-1");
  write(dir, "count.txt", "9");
  write(dir, "part.cjs", PART);
  const found = () => receipt(dir).checks.some((c) => c.narrowed);
  assert.ok(found());
  const before = ran(dir).length;
  assert.equal(ql(dir, "full").status, 0);
  assert.equal(ran(dir).length, before); // all skipped
  assert.ok(found());
  assert.equal(receipt(dir).verdict, "verified-with-findings");
}));

test("no more parts run at once than parallel says, and other jobs are not held back", async () => {
  let now = 0, most = 0, other = false, otherDuring = false;
  const part = (i) => ({ name: `s-${i}`, deps: [], retries: 0, optional: false, group: { name: "s", limit: 2 }, run: async () => {
    most = Math.max(most, ++now);
    await new Promise((r) => setTimeout(r, 20));
    if (other) otherDuring = true;
    now--;
    return { status: "succeeded" };
  } });
  const r = await runGraph([part(1), part(2), part(3), part(4), { name: "o", deps: [], retries: 0, optional: false, run: async () => { other = true; return { status: "succeeded" }; } }], { concurrency: null, failFast: true });
  assert.equal(r.state, "SUCCEEDED");
  assert.equal(most, 2);
  assert.ok(otherDuring);
});

test("a config that can't be split safely is refused", using(FILES, (dir) => {
  const bad = (yml, message) => { write(dir, "quietloop.yml", yml); assert.throws(() => loadProject(dir), message); };
  bad(YML().replace("--shard={shard}/{shards}", "--shard=1/3"), /needs \{shard\} and \{shards\}/);
  bad(YML().replace("--shard={shard}/{shards}", "--shard={shard}/3"), /needs \{shard\} and \{shards\}/);
  bad(YML("    parallel: 2\n"), /parallel is only for a job with shards/);
  bad(YML("    shards: 1\n"), /shards/);
  bad(YML().replaceAll("after", "suite-2"), /suite-2 is already taken/);
  bad(YML().replace("  full:", "  suite:"), /same name as a job/);
}));

test("gates.json can split a gate too", using({ "part.cjs": PART, "count.txt": "30", "fail.txt": "0", ".gitignore": FILES[".gitignore"], ".claude/gates.json": JSON.stringify({ gates: { suite: { cmd: "node part.cjs --shard={shard}/{shards}", shards: 2 } }, profiles: { full: ["suite"] } }) }, (dir) => {
  const run = ql(dir, "full");
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.deepEqual(ran(dir).sort(), ["1/2", "2/2"]);
}));

test("the hook points one part, or the whole suite, to the split job", using({ "quietloop.yml": `version: 1
jobs:
  integration:
    shell: npm run test:integration -- --shard={shard}/{shards}
    shards: 3
  unit:
    adapter: vitest
  other:
    adapter: vitest
    with: { config: vitest.other.ts, args: ["--shard={shard}/{shards}"] }
    shards: 2
` }, (dir) => {
  const p = loadProject(dir);
  const to = (command) => coveringJobs(command, p, dir, "");
  for (const c of ["npm run test:integration", "npm run test:integration -- --shard=1/3", "npm run test:integration -- --shard 2/4"]) assert.deepEqual(to(c), ["integration"], c);
  assert.deepEqual(to("for i in 1 2 3; do npm run test:integration -- --shard=$i/3; done"), []); // a loop is left alone
  assert.deepEqual(to("for d in a b; do cd $d; npx vitest run; done"), []); // each time in another folder
  assert.deepEqual(to("npx vitest run --config vitest.other.ts --shard=1/2"), ["other"]);
  assert.deepEqual(to("npx vitest run"), ["unit"]);
  for (const c of ["npx vitest run --shard=1/3", "npx vitest run --config vitest.third.ts", "npm run test:integration -- orders", "npm run test:integration -- --shard=1/3 orders"]) assert.deepEqual(to(c), [], c);
}));

test("fewer parts or a changed command is a change to the checks, for the guard and for the policy", using(FILES, (dir) => {
  const print = () => /[0-9a-f]{64}/.exec(ql(dir, "policy").stdout)?.[0];
  const was = print();
  assert.ok(was);
  write(dir, "quietloop.yml", YML("    shards: 2\n"));
  assert.notEqual(print(), was);
  assert.match(ql(dir, "guard").stdout, /quietloop\.yml/);
}));
