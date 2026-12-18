// `quietloop blocked --reason "..."`: the honest "I'm stuck" exit. It needs a real failing run on this exact code,
// never exits 0, and tells the Stop hook to hand back to the person instead of looping.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "quietloop.mjs");
const HOME = mkdtempSync(path.join(tmpdir(), "ql-blocked-home-"));
const ENV = { ...process.env, QUIETLOOP_HOME: HOME, DO_NOT_TRACK: "1", CI: "", QUIETLOOP_MCP: "", QUIETLOOP_POLICY_SHA256: "" };

// The check prints whatever fail.txt says and fails; code.txt only stands for "the agent changed something".
const CHECK = `const fs = require("node:fs"); const f = fs.readFileSync("fail.txt", "utf8").trim(); if (f) { console.log(f); process.exit(1); }`;
function repo() {
  const dir = mkdtempSync(path.join(tmpdir(), "ql-blocked-"));
  const sh = (...a) => spawnSync("git", a, { cwd: dir });
  sh("init", "-q"); sh("config", "user.email", "t@example.com"); sh("config", "user.name", "t");
  mkdirSync(path.join(dir, ".claude"));
  writeFileSync(path.join(dir, ".gitignore"), ".claude/state/\n");
  writeFileSync(path.join(dir, ".claude", "gates.json"), JSON.stringify({ gates: { test: "node check.cjs" }, profiles: { quick: ["test"], full: ["test"] } }));
  writeFileSync(path.join(dir, "check.cjs"), CHECK);
  writeFileSync(path.join(dir, "fail.txt"), "");
  sh("add", "-A"); sh("commit", "-qm", "init");
  return dir;
}
const using = (fn) => () => { const dir = repo(); try { fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); } };
const ql = (dir, ...args) => spawnSync(process.execPath, [BIN, ...args], { cwd: dir, encoding: "utf8", env: ENV });
const hook = (dir, sub) => spawnSync(process.execPath, [BIN, "hook", sub], { cwd: dir, encoding: "utf8", env: ENV, input: JSON.stringify({ session_id: "s1", cwd: dir }) });
const edit = (dir, fail) => { writeFileSync(path.join(dir, "code.txt"), String(Math.random())); writeFileSync(path.join(dir, "fail.txt"), fail); };
const A = "AssertionError: expected 1 to equal 2";

test("blocked without a reason is a usage error", using((dir) => {
  edit(dir, A); ql(dir, "full");
  const r = ql(dir, "blocked");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--reason/);
  assert.equal(ql(dir, "blocked", "--reason", "   ").status, 2);
}));

test("blocked needs a real failing run: green code, or no run at all, is refused", using((dir) => {
  const never = ql(dir, "blocked", "--reason", "cannot get the fixture to load");
  assert.equal(never.status, 2);
  assert.match(never.stdout + never.stderr, /nothing is failing/i);
  assert.equal(ql(dir, "full").status, 0);
  assert.equal(ql(dir, "blocked", "--reason", "cannot get the fixture to load").status, 2);
}));

test("a failing run from older code does not count", using((dir) => {
  edit(dir, A); ql(dir, "full");
  edit(dir, A); // the code moved on and was not run again
  assert.equal(ql(dir, "blocked", "--reason", "stuck").status, 2);
}));

test("blocked records the reason and never exits 0", using((dir) => {
  edit(dir, A); ql(dir, "full");
  const r = ql(dir, "blocked", "--reason", "the fixture needs a database I cannot start");
  assert.equal(r.status, 1);
  assert.match(r.stdout, /BLOCKED/);
  assert.match(r.stdout, /the fixture needs a database I cannot start/);
  assert.match(r.stdout, /test/);
  assert.equal(ql(dir, "full").status, 1, "the checks stay red");
}));

test("the Stop hook hands back to the person once, and does not loop", using((dir) => {
  hook(dir, "turn-start");
  edit(dir, A);
  const first = JSON.parse(hook(dir, "stop").stdout);
  assert.equal(first.decision, "block"); // an ordinary red run still sends the agent back
  assert.equal(ql(dir, "blocked", "--reason", "the fixture needs a database I cannot start").status, 1);
  for (let i = 0; i < 4; i++) {
    const out = JSON.parse(hook(dir, "stop").stdout);
    assert.equal(out.decision, undefined, "no more rounds");
    assert.match(out.systemMessage, /blocked/i);
    assert.match(out.systemMessage, /the fixture needs a database I cannot start/);
  }
}));

test("changing the code after blocked ends the block", using((dir) => {
  hook(dir, "turn-start");
  edit(dir, A); ql(dir, "full");
  ql(dir, "blocked", "--reason", "stuck");
  edit(dir, A);
  const out = JSON.parse(hook(dir, "stop").stdout);
  assert.equal(out.decision, "block");
}));

test("the receipt says the run is blocked and stays not verified", using((dir) => {
  edit(dir, A); ql(dir, "full");
  ql(dir, "blocked", "--reason", "the fixture needs a database I cannot start");
  const r = ql(dir, "receipt");
  assert.match(r.stdout, /NOT VERIFIED|not verified/i);
  assert.match(r.stdout, /BLOCKED/);
  assert.match(r.stdout, /the fixture needs a database I cannot start/);
}));
