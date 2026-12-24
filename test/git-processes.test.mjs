// How many git processes the slow paths start (counted, not timed), and that reading untracked files without git
// finds what git's diff found.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { commit, git, ql, using, write } from "./helpers/repo.mjs";
import { guard } from "../dist/guard.js";
import { findBase } from "../dist/guard-base.js";
import { guardConfigAt } from "../dist/config.js";

/** Runs `fn` and returns its result with the number of git commands it started. */
function counting(fn) {
  const temp = mkdtempSync(path.join(tmpdir(), "ql-trace-"));
  const file = path.join(temp, "trace.txt");
  const before = process.env.GIT_TRACE;
  process.env.GIT_TRACE = file;
  try {
    const result = fn();
    const started = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter((l) => l.includes("trace: built-in: git")).length : 0;
    return { result, started };
  } finally {
    if (before === undefined) delete process.env.GIT_TRACE; else process.env.GIT_TRACE = before;
    rmSync(temp, { recursive: true, force: true });
  }
}
const ids = (found) => found.map((f) => `${f.id} ${f.file}${f.line ? `:${f.line}` : ""}`).sort();

test("the guard starts as many git processes for 30 untracked files as for one", using({ "a.js": "1\n" }, (dir) => {
  write(dir, "n/0.js", "// eslint-disable-next-line\nx();\n");
  const one = counting(() => guard(dir, [{}]));
  for (let i = 1; i < 30; i++) write(dir, `n/${i}.js`, "// eslint-disable-next-line\nx();\n");
  const many = counting(() => guard(dir, [{}]));
  assert.ok(one.started > 0, "the trace counts git");
  assert.equal(many.started, one.started);
  assert.equal(one.result.length, 1);
  assert.equal(many.result.length, 30);
}));

test("untracked files: code is read whatever it holds, other binary files are not", using({ ".gitattributes": "*.txt binary\n*.ts binary\n" }, (dir) => {
  write(dir, "zero.js", "const z = '\0';\r\n// eslint-disable-line\r\n");
  write(dir, "attr.ts", "// @ts-ignore\nx();");
  write(dir, "notes.txt", "a\n// eslint-disable-line\n");
  write(dir, "image.png", "\0\n// eslint-disable-line\n");
  write(dir, "test/naïve test.js", "\nit.skip('a', () => {});\n");
  write(dir, "empty.js", "");
  assert.deepEqual(ids(guard(dir, [{}])), [
    "suppression-added attr.ts:1",
    "suppression-added notes.txt:2",
    "suppression-added zero.js:2",
    "test-skipped test/naïve test.js:2",
  ]);
}));

test("review-scope puts tracked and untracked changes in one diff", using({
  "a.js": "1\n", "gates.md": "x\n", ".claude/gates.json": JSON.stringify({ gates: { ok: "node -e 0" } }),
}, (dir) => {
  write(dir, "a.js", "2\n");
  write(dir, "new/0.js", "new file 0\n");
  for (let i = 1; i < 5; i++) write(dir, `new/${i}.js`, `new file ${i}\n`);
  write(dir, "new/ñ.js", "accented\n");
  write(dir, "notes.md", "prose\n");
  const r = ql(dir, "review-scope", "--base", "main");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /8 file\(s\)/);
  assert.match(r.stdout, /^ {4}new\/ñ\.js$/m);
  const diff = readFileSync(path.join(dir, ".claude/state/review.diff"), "utf8");
  for (const l of ["-1", "+2", "+new file 0", "+new file 4", "+accented"]) assert.ok(diff.split("\n").includes(l), `${l} is in the diff`);
  assert.doesNotMatch(diff, /prose/);
  assert.equal(git(dir, "diff", "--cached", "--name-only").stdout, "", "nothing is staged");
}));

test("finding the base: main, the nearer of two branches, and no branch to compare with", using({ "a.js": "1\n" }, (dir) => {
  const first = git(dir, "rev-parse", "HEAD").stdout.trim();
  assert.equal(findBase(dir).commit, "HEAD", "on main itself");
  git(dir, "switch", "-qc", "feat");
  assert.equal(findBase(dir).commit, "HEAD", "a branch without commits");
  write(dir, "a.js", "2\n"); commit(dir, "two");
  const two = git(dir, "rev-parse", "HEAD").stdout.trim();
  const local = counting(() => findBase(dir));
  assert.deepEqual([local.result.ref, local.result.commit], ["main", first]);
  assert.ok(local.started <= 3, `${local.started} git processes`);
  git(dir, "branch", "master"); // now at the same commit as HEAD, so nearer than main
  assert.equal(findBase(dir).commit, "HEAD");
  write(dir, "a.js", "3\n"); commit(dir, "three");
  assert.deepEqual([findBase(dir).ref, findBase(dir).commit], ["master", two]);
  git(dir, "update-ref", "refs/remotes/origin/dev", first);
  git(dir, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/dev");
  assert.deepEqual([findBase(dir).ref, findBase(dir).commit], ["origin/dev", first], "the remote's own main branch comes first");
  git(dir, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/gone");
  assert.equal(findBase(dir).ref, "master", "a remote HEAD that points nowhere is passed over");
}));

test("the guard settings of a commit are read with one git process", using({ ".claude/gates.json": JSON.stringify({ gates: { ok: "node -e 0" }, guard: { block: true } }) }, (dir) => {
  const old = counting(() => guardConfigAt(dir, "HEAD"));
  assert.deepEqual(old.result.guard, { block: true });
  assert.equal(old.started, 1);
  write(dir, "quietloop.yml", "version: 1\njobs: {}\nguard: { allow: ['ñ:é'] }\n"); commit(dir, "yaml");
  assert.deepEqual(guardConfigAt(dir, "HEAD").guard, { allow: ["ñ:é"] }, "quietloop.yml comes before the older file");
  assert.equal(guardConfigAt(dir, "no-such-commit"), null);
}));

test("an untracked link named like the check config is still a finding", (t) => using({ "a.js": "1\n" }, (dir) => {
  try { symlinkSync("elsewhere.yml", path.join(dir, "quietloop.yml"), "file"); } catch (e) {
    if (e.code === "EPERM") return t.skip("this Windows account may not create links; Linux and macOS run it");
    throw e;
  }
  assert.deepEqual(ids(guard(dir, [{}])), ["gates-config-changed quietloop.yml"]);
})());

test("review-scope: a file moved out of a risky folder still needs a review", using({
  "src/auth/login.js": "one\ntwo\nthree\n", ".claude/gates.json": JSON.stringify({ gates: { ok: "node -e 0" }, reviewTriggers: ["src/auth/**"] }),
}, (dir) => {
  renameSync(path.join(dir, "src/auth/login.js"), path.join(dir, "login.js"));
  assert.match(ql(dir, "review-scope").stdout, /REVIEW: NEEDED/);
}));

test("a test deleted and committed by a job during the run is found, with and without --changed", () => {
  const GONE = "git rm -q x.test.js && git commit -qm gone";
  for (const extra of [[], ["--changed"]]) using({
    "x.test.js": "assert.equal(1, 1);\n", "a.js": "1\n",
    ".claude/gates.json": JSON.stringify({ gates: { t: { cmd: GONE, changed: `${GONE} && echo {files}` } }, profiles: { quick: ["t"] } }),
  }, (dir) => {
    git(dir, "update-ref", "refs/remotes/origin/main", "HEAD"); // the base is HEAD itself when the run starts
    git(dir, "switch", "-qc", "feat");
    write(dir, "a.js", "2\n"); // --changed needs something to run on
    const r = JSON.parse(ql(dir, "quick", "--json", ...extra).stdout);
    assert.deepEqual(r.tamper.map((f) => f.id), ["test-deleted"], extra.join());
  })();
});
