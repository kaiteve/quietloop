// Repeated-failure guard: the same failure across different versions of the code is reported as STUCK.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { failureIds, advance, stuckIn } from "../dist/loop.js";
import { renderCompact } from "../dist/render.js";

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "quietloop.mjs");
const HOME = mkdtempSync(path.join(tmpdir(), "ql-loop-home-"));
const ENV = { ...process.env, QUIETLOOP_HOME: HOME, DO_NOT_TRACK: "1", CI: "", QUIETLOOP_MCP: "", QUIETLOOP_POLICY_SHA256: "" };

// The check prints whatever fail.txt says; code.txt only stands for "the agent changed something".
const CHECK = `const fs = require("node:fs"); const f = fs.readFileSync("fail.txt", "utf8").trim(); if (f) { console.log(f); process.exit(1); }`;
function repo() {
  const dir = mkdtempSync(path.join(tmpdir(), "ql-loop-"));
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
let version = 0;
/** Changes the code, sets what the check prints, and runs it. */
function attempt(dir, fail, args = []) {
  writeFileSync(path.join(dir, "code.txt"), String(++version));
  writeFileSync(path.join(dir, "fail.txt"), fail);
  return run(dir, args);
}
const run = (dir, args = []) => spawnSync(process.execPath, [BIN, "full", ...args], { cwd: dir, encoding: "utf8", env: ENV });
const using = (fn) => () => { const dir = repo(); try { fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); } };
const A = "AssertionError: expected 1 to equal 2";

test("STUCK appears on the third different version that fails the same way", using((dir) => {
  assert.doesNotMatch(attempt(dir, A).stdout, /STUCK/);
  assert.doesNotMatch(attempt(dir, A).stdout, /STUCK/);
  const third = attempt(dir, A);
  assert.match(third.stdout, /STUCK: 1 failure unchanged/);
  assert.match(third.stdout, /test \(3x\): AssertionError: expected 1 to equal 2/);
  assert.match(third.stdout, /still failing, not as done/);
  assert.equal(third.status, 1);
}));

test("re-running unchanged code is not another attempt", using((dir) => {
  attempt(dir, A);
  for (let i = 0; i < 4; i++) assert.doesNotMatch(run(dir).stdout, /STUCK/);
}));

test("a changed value is a different failure, and a pass clears the count", using((dir) => {
  attempt(dir, A); attempt(dir, A);
  assert.doesNotMatch(attempt(dir, "AssertionError: expected 3 to equal 2").stdout, /STUCK/);
  attempt(dir, A); attempt(dir, A);
  assert.equal(attempt(dir, "").status, 0);
  assert.doesNotMatch(attempt(dir, A).stdout, /STUCK/);
}));

test("a moved line number is the same failure, and fixing another one does not hide it", using((dir) => {
  const at = (line) => `src/a.ts(${line},7): error TS2322: Type 'string' is not assignable to type 'number'.`;
  attempt(dir, `${at(3)}\n${A}`);
  attempt(dir, `${at(9)}\n${A}`);
  const third = attempt(dir, at(14));
  assert.match(third.stdout, /STUCK: 1 failure unchanged/);
  assert.match(third.stdout, /TS2322/);
}));

test("--json and the receipt say it too", using((dir) => {
  attempt(dir, A); attempt(dir, A);
  const json = JSON.parse(attempt(dir, A, ["--json"]).stdout);
  assert.deepEqual(json.stuck, [{ job: "test", title: A, attempts: 3 }]);
  const receipt = spawnSync(process.execPath, [BIN, "receipt"], { cwd: dir, encoding: "utf8", env: ENV });
  assert.match(receipt.stdout, /test failed \(the same failure on 3 different versions of the code\)/);
}));

test("adapter failures are told apart by file, name and values, not by line or stack", () => {
  const parsed = (line, got) => ({ problems: [], failures: [{ file: "a.test.js", line, title: "adds", message: `expected ${got} to be 4\n    at a.test.js:${line}:5` }] });
  const [one] = failureIds(parsed(3, 3), "");
  assert.equal(one.id, failureIds(parsed(20, 3), "")[0].id);
  assert.notEqual(one.id, failureIds(parsed(3, 5), "")[0].id);
  assert.match(one.title, /a\.test\.js: adds: expected 3 to be 4/);
});

test("a log with no recognised failure claims nothing", () => {
  assert.deepEqual(failureIds(undefined, "building\nKilled"), []);
  assert.equal(advance({ x: { attempts: 2, key: "k1", title: "t" } }, [], "k2"), undefined);
  assert.deepEqual(stuckIn(undefined), []);
});

test("the compact MCP reply carries it", () => {
  const j = { result: "fail", profile: "quick", mode: "full", run: { id: "r" }, gates: [], notRun: [], tamper: [], policy: { state: "none" }, stuck: [{ job: "test", title: "adds", attempts: 4 }] };
  assert.match(renderCompact(j), /STUCK: 1 failure unchanged[\s\S]*test \(4x\): adds/);
});

test("values below the first message line count too: Jest's report, and pytest's E lines", () => {
  const jest = (got, line) => ({ problems: [], failures: [{ file: "a.test.js", title: "adds", message: "Error: expect(received).toBe(expected)", detail: `Error: expect(received).toBe(expected)\n\nExpected: 4\nReceived: ${got}\n    at Object.<anonymous> (a.test.js:${line}:5)\n    at more` }] });
  const [one] = failureIds(jest(3, 2), "");
  assert.equal(one.id, failureIds(jest(3, 9), "")[0].id);
  assert.notEqual(one.id, failureIds(jest(5, 2), "")[0].id);
  assert.match(one.title, /Expected: 4 \| Received: 3/);
  const py = (source, got) => ({ problems: [], failures: [{ file: "t.py", title: "test_add", message: "assert", detail: `def test_add():\n${source}\n>       assert add() == 4\nE       assert ${got} == 4\n\nt.py:5: AssertionError` }] });
  assert.equal(failureIds(py("    # one", 3), "")[0].id, failureIds(py("    # two", 3), "")[0].id);
  assert.notEqual(failureIds(py("", 3), "")[0].id, failureIds(py("", 5), "")[0].id);
});

test("the JUnit reader keeps the whole failure text besides its first line", async () => {
  const { readJUnit } = await import("../dist/adapters/junit.js");
  const xml = `<testsuite><testcase name="adds"><failure>Error: nope\n\nExpected: 4\nReceived: 3</failure></testcase></testsuite>`;
  const [f] = readJUnit(xml).failures;
  assert.equal(f.message, "Error: nope");
  assert.match(f.detail, /Received: 3/);
});

test("the title does not repeat the message or show diff headings", () => {
  const [f] = failureIds({ problems: [], failures: [{ file: "a.test.mjs", title: "adds", message: "expected 3 to be 4", detail: "expected 3 to be 4\nAssertionError: expected 3 to be 4\n- Expected\n+ Received\n- 4\n+ 3" }] }, "");
  assert.equal(f.title, "a.test.mjs: adds: expected 3 to be 4 | - 4 | + 3");
});

test("--changed runs count, and a full pass clears them", using((dir) => {
  attempt(dir, A, ["--changed"]); attempt(dir, A, ["--changed"]);
  assert.match(attempt(dir, A, ["--changed"]).stdout, /STUCK/);
  assert.equal(attempt(dir, "").status, 0);
  assert.doesNotMatch(attempt(dir, A, ["--changed"]).stdout, /STUCK/);
}));

test("the receipt does not carry a streak over to code that was not run", using((dir) => {
  attempt(dir, A); attempt(dir, A); attempt(dir, A);
  writeFileSync(path.join(dir, "code.txt"), "edited since");
  const receipt = spawnSync(process.execPath, [BIN, "receipt"], { cwd: dir, encoding: "utf8", env: ENV });
  assert.match(receipt.stdout, /test not run on this code/);
  assert.doesNotMatch(receipt.stdout, /same failure/);
}));
