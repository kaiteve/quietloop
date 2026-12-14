// Evidence regression tests (0.11): a receipt that was edited, a missing mandatory job, a changed check config,
// and an agent trying to approve (pin) its own config change.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "quietloop.mjs");
const HOME = mkdtempSync(path.join(tmpdir(), "ql-evidence-home-"));
const BASE = { ...process.env, QUIETLOOP_HOME: HOME, DO_NOT_TRACK: "1", GITHUB_ACTIONS: "", CI: "", CLAUDECODE: "", QUIETLOOP_MCP: "" };

function repo(gates) {
  const dir = mkdtempSync(path.join(tmpdir(), "ql-evidence-"));
  const sh = (...a) => spawnSync("git", a, { cwd: dir });
  sh("init", "-q"); sh("config", "user.email", "t@example.com"); sh("config", "user.name", "t");
  mkdirSync(path.join(dir, ".claude")); mkdirSync(path.join(dir, "src"));
  writeFileSync(path.join(dir, ".gitignore"), ".claude/state/\nreceipt*.json\n");
  writeFileSync(path.join(dir, ".claude", "gates.json"), JSON.stringify({ gates, profiles: { quick: Object.keys(gates), full: Object.keys(gates) } }));
  writeFileSync(path.join(dir, "src", "a.ts"), "export const a = 1;\n");
  sh("add", "-A"); sh("commit", "-qm", "init");
  return dir;
}
const cli = (dir, args, env = BASE) => spawnSync(process.execPath, [BIN, ...args], { cwd: dir, encoding: "utf8", env });
const receiptFile = (dir) => path.join(dir, "receipt.json");
const edit = (dir, fn) => {
  const r = JSON.parse(readFileSync(receiptFile(dir), "utf8"));
  fn(r);
  writeFileSync(receiptFile(dir), JSON.stringify(r));
};

test("a receipt whose verdict was edited to look better is refused", () => {
  const dir = repo({ lint: "node -e 0", test: "node -e process.exit(1)" });
  try {
    cli(dir, ["full"]);
    assert.equal(cli(dir, ["receipt", "--json", "--out", "receipt.json"]).status, 1, "failing check: not verified");
    assert.equal(JSON.parse(readFileSync(receiptFile(dir), "utf8")).verdict, "not-verified");
    edit(dir, (r) => { r.verdict = "verified"; });
    const v = cli(dir, ["verify-receipt", "receipt.json"]);
    assert.equal(v.status, 1);
    assert.match(v.stdout, /RECEIPT INCONSISTENT/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a receipt with a failing check made optional (verdict left as it was) is refused", () => {
  const dir = repo({ lint: "node -e 0", test: "node -e process.exit(1)" });
  try {
    cli(dir, ["full"]);
    cli(dir, ["receipt", "--json", "--out", "receipt.json"]);
    edit(dir, (r) => { r.checks.find((c) => c.name === "test").mandatory = false; });
    const v = cli(dir, ["verify-receipt", "receipt.json"]);
    assert.equal(v.status, 1);
    assert.match(v.stdout, /RECEIPT INCONSISTENT/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a mandatory job that was never run on this code leaves the verdict not-verified", () => {
  const dir = repo({ lint: "node -e 0", test: "node -e 0" });
  try {
    cli(dir, ["run", "lint"]);
    const r = JSON.parse(cli(dir, ["receipt", "--json"]).stdout);
    assert.equal(r.verdict, "not-verified");
    assert.equal(r.checks.find((c) => c.name === "test").result, "not-run");
    assert.match(r.reasons.join("\n"), /test not run on this code/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a receipt made for other code does not match after a source change (wrong tree)", () => {
  const dir = repo({ lint: "node -e 0" });
  try {
    cli(dir, ["full"]);
    cli(dir, ["receipt", "--json", "--out", "receipt.json"]);
    assert.equal(cli(dir, ["verify-receipt", "receipt.json"]).status, 0);
    edit(dir, (r) => { r.code.tree = "0".repeat(40); });
    assert.equal(cli(dir, ["verify-receipt", "receipt.json"]).status, 1, "a receipt naming another tree is a mismatch");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("an AI agent cannot approve (pin) a changed check config", () => {
  const dir = repo({ lint: "node -e 0" });
  try {
    const cfg = path.join(dir, ".claude", "gates.json");
    const weaker = JSON.parse(readFileSync(cfg, "utf8"));
    weaker.gates.lint = "node -e 0 # weakened";
    writeFileSync(cfg, JSON.stringify(weaker));
    for (const env of [{ CLAUDECODE: "1" }, { QUIETLOOP_MCP: "1" }, { CI: "true" }]) {
      const r = cli(dir, ["policy", "pin"], { ...BASE, ...env });
      assert.notEqual(r.status, 0, `pin must be refused under ${Object.keys(env)[0]}`);
      assert.match(r.stderr + r.stdout, /AI agent|CI|terminal/);
    }
    assert.match(cli(dir, ["policy"]).stdout + cli(dir, ["policy"]).stderr, /Not pinned/, "nothing was pinned");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// A check that rewrites committed build output changes the code while it runs, so its pass is for the code before.
const runsOf = (dir) => readFileSync(path.join(dir, ".claude", "state", "runs.txt"), "utf8").length;
function builtRepo(build) {
  const dir = repo({ test: "node build.cjs" });
  writeFileSync(path.join(dir, "build.cjs"), `const fs = require("node:fs");
fs.mkdirSync("dist", { recursive: true });
fs.appendFileSync(".claude/state/runs.txt", "x");
fs.writeFileSync("dist/a.js", ${build});
`);
  return dir;
}

test("a check that rebuilds committed output is run again, so one command ends verified", () => {
  const dir = builtRepo(`fs.readFileSync("src/a.ts", "utf8")`);
  try {
    const run = cli(dir, ["full"]);
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /files changed while the checks ran .*dist\/a\.js/);
    assert.equal(runsOf(dir), 2, "once, then once more on the rebuilt code");
    assert.equal(cli(dir, ["receipt"]).status, 0, "the receipt covers the code as it is now");
    cli(dir, ["full"]);
    assert.equal(runsOf(dir), 2, "nothing changed since: cached");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("output that differs on every run: one rerun only, and the run says it can't be verified", () => {
  const dir = builtRepo(`String(process.hrtime.bigint())`);
  try {
    const run = cli(dir, ["full"]);
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.equal(runsOf(dir), 2, "no loop");
    assert.match(run.stdout, /still changing .*not verified/);
    assert.equal(cli(dir, ["receipt"]).status, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("--json stays one document when checks are run again", () => {
  const dir = builtRepo(`fs.readFileSync("src/a.ts", "utf8")`);
  try {
    const run = cli(dir, ["full", "--json"]);
    const json = JSON.parse(run.stdout);
    assert.equal(json.result, "pass");
    assert.equal(json.tree, JSON.parse(cli(dir, ["receipt", "--json"]).stdout).code.tree, "reports the code the last run checked");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
