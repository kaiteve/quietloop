// `quietloop ci --strict`: a pull request that deletes a test cannot pass.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync, readFileSync } from "node:fs";
import path from "node:path";
import { using, git, ql, write } from "./helpers/repo.mjs";

const FILES = { "quietloop.yml": "version: 1\njobs:\n  test:\n    shell: node -e 0\n", "test/a.test.js": "test('a', () => {});\n" };

test("deleting a test passes plain ci with a warning and fails strict ci", using(FILES, (dir) => {
  git(dir, "switch", "-qc", "work");
  rmSync(path.join(dir, "test", "a.test.js"));
  git(dir, "commit", "-qam", "drop test");
  assert.equal(ql(dir, "ci", "--base", "main").status, 0);
  const r = ql(dir, "ci", "--base", "main", "--strict");
  assert.equal(r.status, 1);
  assert.match(r.stdout, /STRICT: .*tamper/);
}));

test("strict ci passes an ordinary change", using(FILES, (dir) => {
  git(dir, "switch", "-qc", "work");
  write(dir, "src.js", "1\n");
  git(dir, "add", "-A"); git(dir, "commit", "-qm", "work");
  assert.equal(ql(dir, "ci", "--base", "main", "--strict").status, 0);
}));

test("the action and the example workflow use it", () => {
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  assert.match(read("action.yml"), /strict:[\s\S]*--strict/);
  assert.match(read("examples/quietloop-strict.yml"), /strict: "true"/);
});

test("strict ci ignores a change that switches the guard off or allows the finding", using(FILES, (dir) => {
  git(dir, "switch", "-qc", "work");
  rmSync(path.join(dir, "test", "a.test.js"));
  write(dir, "quietloop.yml", FILES["quietloop.yml"] + 'guard:\n  enabled: false\n  allow: ["*"]\n');
  git(dir, "add", "-A"); git(dir, "commit", "-qm", "drop test and guard");
  assert.equal(ql(dir, "ci", "--base", "main", "--strict").status, 1);
}));

test("strict ci with nothing to compare with fails closed", using(FILES, (dir) => {
  rmSync(path.join(dir, "test", "a.test.js"));
  git(dir, "commit", "-qam", "drop test");
  const r = ql(dir, "ci", "--strict");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--base/);
}));

test("strict ci refuses a base that is the commit being checked", using(FILES, (dir) => {
  rmSync(path.join(dir, "test", "a.test.js"));
  git(dir, "commit", "-qam", "drop test");
  git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
  for (const args of [[], ["--base", "origin/main"]]) {
    const r = ql(dir, "ci", "--strict", ...args);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /nothing to compare/);
  }
}));

test("a job that moves the base branch or restores the test does not hide the deletion", () => {
  for (const job of ["git update-ref refs/heads/main HEAD", "git checkout -q main -- test"]) {
    using({ ...FILES, "quietloop.yml": `version: 1\njobs:\n  test:\n    shell: ${job}\n` }, (dir) => {
      git(dir, "switch", "-qc", "work");
      rmSync(path.join(dir, "test", "a.test.js"));
      git(dir, "commit", "-qam", "drop test");
      const r = ql(dir, "ci", "--base", "main", "--strict");
      assert.equal(r.status, 1, `${job}\n${r.stdout}${r.stderr}`);
      assert.match(r.stdout, /STRICT: .*tamper/);
    })();
  }
});

test("with block: true, a job that puts the deleted test back does not hide the deletion", using({ ...FILES, "quietloop.yml": "version: 1\njobs:\n  test:\n    shell: git checkout -q main -- test\nguard:\n  block: true\n" }, (dir) => {
  git(dir, "switch", "-qc", "work");
  rmSync(path.join(dir, "test", "a.test.js"));
  git(dir, "commit", "-qam", "drop test");
  const r = ql(dir, "ci", "--base", "main", "--out", ".claude/state/out");
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const receipt = JSON.parse(readFileSync(path.join(dir, ".claude/state/out/quietloop-receipt.json"), "utf8"));
  assert.ok(receipt.tamper.some((f) => f.id === "test-deleted"));
  assert.notEqual(receipt.verdict, "verified");
}));

test("the ci receipt lists every finding, also two alike in one file", using(FILES, (dir) => {
  git(dir, "switch", "-qc", "work");
  write(dir, "src.js", "// eslint-disable-next-line\na();\n// eslint-disable-next-line\nb();\n");
  git(dir, "add", "-A"); git(dir, "commit", "-qm", "work");
  ql(dir, "ci", "--base", "main", "--out", ".claude/state/out");
  const { tamper } = JSON.parse(readFileSync(path.join(dir, ".claude/state/out/quietloop-receipt.json"), "utf8"));
  assert.deepEqual(tamper.map((f) => f.line), [1, 3]);
}));
