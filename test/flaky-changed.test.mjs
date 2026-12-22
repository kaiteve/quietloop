// A flaky pass fails the run when the flaky test was changed on this branch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { using, write, ql, git } from "./helpers/repo.mjs";

// Fails the first time it sees a code state, passes the second: FLAKY. The marker is outside the key.
const CHECK = `const fs = require("node:fs"); fs.mkdirSync(".claude/state", { recursive: true });
if (!fs.existsSync(".claude/state/seen")) { fs.writeFileSync(".claude/state/seen", ""); console.log("FAIL test/a.test.js > adds"); console.log("AssertionError: expected 1 to equal 2"); process.exit(1); }`;
const FILES = {
  "quietloop.yml": "version: 1\njobs:\n  test:\n    shell: node check.cjs\n",
  "check.cjs": CHECK,
  "test/a.test.js": "// v1\n",
};

test("a flaky test that was changed here fails the run, and keeps failing", using(FILES, (dir) => {
  git(dir, "switch", "-qc", "work");
  write(dir, "test/a.test.js", "// v2\n");
  assert.equal(ql(dir, "full").status, 1);
  const again = ql(dir, "full");
  assert.equal(again.status, 1);
  assert.match(again.stdout, /flaky test changed on this branch: test\/a\.test\.js/);
  assert.equal(ql(dir, "full").status, 1, "running it once more does not get past it");
  assert.equal(ql(dir, "receipt").status, 1);
  assert.equal(ql(dir, "blocked", "--reason", "cannot make it deterministic").status, 1);
}));

test("an older flaky test only warns", using(FILES, (dir) => {
  write(dir, "src.js", "// change\n");
  assert.equal(ql(dir, "full").status, 1);
  const again = ql(dir, "full");
  assert.equal(again.status, 0);
  assert.match(again.stdout, /FLAKY/);
}));

const NOISY = CHECK.replace('console.log("FAIL test/a.test.js > adds");', 'console.log("Error: setup"); console.log("Error: worker"); console.log("FAIL test/a.test.js > adds");');
test("showing fewer error lines does not hide which test was flaky", using({ ...FILES, "check.cjs": NOISY }, (dir) => {
  git(dir, "switch", "-qc", "work");
  write(dir, "test/a.test.js", "// v2\n");
  ql(dir, "full", "--max-lines", "1");
  assert.equal(ql(dir, "full", "--max-lines", "1").status, 1);
}));
