// `--changed` must look at everything the change did since the job last passed: committed work and deleted files too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { using, write, commit, git, ql } from "./helpers/repo.mjs";

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "quietloop.mjs");
const HOME = mkdtempSync(path.join(tmpdir(), "ql-changed-home-"));
const hook = (dir, sub) => spawnSync(process.execPath, [BIN, "hook", sub], { cwd: dir, encoding: "utf8", input: JSON.stringify({ cwd: dir, session_id: "s" }), env: { ...process.env, QUIETLOOP_HOME: HOME, DO_NOT_TRACK: "1", QUIETLOOP_MCP: "", QUIETLOOP_POLICY_SHA256: "" } });

// The full check loads a.cjs. The changed one does too, and prints the files it was given.
const FILES = {
  "quietloop.yml": 'version: 1\njobs:\n  test:\n    run: [node, check.cjs]\n    changed: { run: [node, check.cjs, "{files}"], match: ["src/**"] }\n',
  "check.cjs": 'console.log("files", process.argv.slice(2).join(" ")); if (require("./src/a.cjs") !== 1) { console.error("Error: a is wrong"); process.exit(1); }\n',
  "src/a.cjs": "module.exports = 1;\n",
  "src/b.cjs": "module.exports = 1;\n",
};
const BROKEN = "module.exports = 2;\n";

test("broken code that was committed on a branch still fails --changed", using(FILES, (dir) => {
  git(dir, "switch", "-qc", "work");
  write(dir, "src/a.cjs", BROKEN);
  commit(dir, "break");
  const r = ql(dir, "--changed");
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /test\s+FAIL \d+s on 1 changed file/);
}));

test("on main without a remote, what was committed since the last full pass is checked", using(FILES, (dir) => {
  assert.equal(ql(dir).status, 0);
  write(dir, "src/a.cjs", BROKEN);
  commit(dir, "break");
  assert.equal(ql(dir, "--changed").status, 1);
}));

test("a deleted or renamed file runs the whole job", using(FILES, (dir) => {
  ql(dir);
  rmSync(path.join(dir, "src", "a.cjs"));
  const gone = ql(dir, "--changed");
  assert.equal(gone.status, 1, gone.stdout);
  assert.match(gone.stdout, /file\(s\) deleted or renamed: ran the full job/);
  write(dir, "src/a.cjs", FILES["src/a.cjs"]);
  renameSync(path.join(dir, "src", "a.cjs"), path.join(dir, "src", "c.cjs"));
  assert.equal(ql(dir, "--changed").status, 1);
}));

test("files that were part of the last full pass are not checked again", using(FILES, (dir) => {
  git(dir, "switch", "-qc", "work");
  write(dir, "src/b.cjs", "module.exports = 3;\n");
  write(dir, "src/new.cjs", "module.exports = 3;\n"); // untracked
  ql(dir);
  write(dir, "README.md", "docs\n");
  assert.match(ql(dir, "--changed").stdout, /SKIP \(no related changes\)/);
  write(dir, "src/new.cjs", "module.exports = 4;\n");
  assert.match(ql(dir, "--changed").stdout, /PASS \d+s on 1 changed file/);
}));

test("too many changed files for one command line runs the whole job", using(FILES, (dir) => {
  git(dir, "switch", "-qc", "work");
  const many = process.platform === "win32" ? 400 : 1300;
  for (let i = 0; i < many; i++) write(dir, `src/${"long".repeat(20)}-${i}.cjs`, "1\n");
  commit(dir, "many");
  const r = ql(dir, "--changed");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /too many changed files for one command: ran the full job/);
}));

test("with only the last commit to compare with, a skip says so", using(FILES, (dir) => {
  assert.match(ql(dir, "--changed").stdout, /NOTE: .*test.* only uncommitted changes/);
  ql(dir);
  write(dir, "README.md", "docs\n");
  assert.doesNotMatch(ql(dir, "--changed").stdout, /NOTE:/);
}));

test("the finish hook does not let a turn end on broken code it committed", using(FILES, (dir) => {
  hook(dir, "turn-start");
  write(dir, "src/a.cjs", BROKEN);
  commit(dir, "break");
  const r = hook(dir, "stop");
  assert.match(r.stdout, /"decision":\s*"block"/);
  assert.match(r.stdout, /a is wrong/);
}));

test("a job whose last full run failed on this code is not skipped", using({ ...FILES, "check.cjs": 'if (require("node:fs").existsSync(".claude/state/down")) { console.error("Error: database down"); process.exit(1); }\n' }, (dir) => {
  assert.equal(ql(dir).status, 0);
  write(dir, ".claude/state/down", ""); // outside the key, like a database
  assert.equal(ql(dir, "--force").status, 1);
  const r = ql(dir, "--changed");
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /failed on this code before: ran the full job/);
}));
