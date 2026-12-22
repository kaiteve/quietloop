// A run that quietly covers far fewer tests than before (`pytest -k`) is shown on the receipt.
import { test } from "node:test";
import assert from "node:assert/strict";
import { using, write, commit, git, ql } from "./helpers/repo.mjs";

// Writes a JUnit report with as many passing cases as count.txt says.
const CHECK = `const fs = require("node:fs"); const n = Number(fs.readFileSync("count.txt", "utf8")); fs.writeFileSync("report.xml", "<testsuite>" + Array.from({ length: n }, (_, i) => '<testcase name="t' + i + '"/>').join("") + "</testsuite>");`;
const FILES = {
  "quietloop.yml": "version: 1\njobs:\n  test:\n    adapter: junit\n    with: { run: [node, check.cjs], report: report.xml }\n",
  "check.cjs": CHECK,
  "count.txt": "20",
};
const receipt = (dir) => JSON.parse(ql(dir, "receipt", "--json").stdout);

test("a sharp drop in tests is flagged in the run and on the receipt", using(FILES, (dir) => {
  assert.equal(ql(dir, "full").status, 0);
  assert.equal(receipt(dir).verdict, "verified");
  write(dir, "count.txt", "3");
  const run = ql(dir, "full");
  assert.equal(run.status, 0);
  assert.match(run.stdout, /NARROWED: test ran 3 test\(s\), 20 before/);
  const r = receipt(dir);
  assert.equal(r.verdict, "verified-with-findings");
  assert.deepEqual([r.checks[0].narrowed.was, r.checks[0].narrowed.now], [20, 3]);
  const md = ql(dir, "receipt").stdout;
  assert.match(md, /Fewer tests ran/);
  assert.match(md, /test: 3 test\(s\), `junit: /);
}));

test("the flag stays while the same commit is the base, and a skipped run keeps it", using(FILES, (dir) => {
  ql(dir, "full");
  write(dir, "count.txt", "3");
  ql(dir, "full");
  ql(dir, "full"); // cached
  assert.equal(receipt(dir).verdict, "verified-with-findings");
  write(dir, "other.txt", "x");
  ql(dir, "full"); // run again on new code: still narrow
  assert.equal(receipt(dir).verdict, "verified-with-findings");
}));

test("once the smaller suite is committed on main it becomes the new normal", using(FILES, (dir) => {
  ql(dir, "full");
  write(dir, "count.txt", "3");
  ql(dir, "full");
  commit(dir, "remove tests");
  write(dir, "other.txt", "x");
  ql(dir, "full");
  assert.equal(receipt(dir).verdict, "verified");
}));

test("a small change in the count is not flagged", using(FILES, (dir) => {
  ql(dir, "full");
  write(dir, "count.txt", "18");
  assert.doesNotMatch(ql(dir, "full").stdout, /NARROWED/);
}));

test("shrinking a little at a time is still flagged", using(FILES, (dir) => {
  ql(dir, "full");
  write(dir, "count.txt", "17");
  assert.doesNotMatch(ql(dir, "full").stdout, /NARROWED/);
  write(dir, "count.txt", "14");
  assert.match(ql(dir, "full").stdout, /NARROWED: test ran 14 test\(s\), 20 before/);
}));

test("main moving on does not accept a narrowed run on a branch", using(FILES, (dir) => {
  ql(dir, "full");
  git(dir, "switch", "-qc", "work");
  write(dir, "count.txt", "3");
  commit(dir, "narrow");
  ql(dir, "full");
  git(dir, "switch", "-q", "main");
  write(dir, "elsewhere.txt", "x");
  commit(dir, "main moves");
  git(dir, "switch", "-q", "work");
  git(dir, "merge", "-q", "--no-edit", "main");
  ql(dir, "full");
  assert.equal(receipt(dir).verdict, "verified-with-findings");
}));

test("main moving on does not accept an uncommitted narrowing", using(FILES, (dir) => {
  ql(dir, "full");
  write(dir, "count.txt", "3");
  ql(dir, "full");
  write(dir, "elsewhere.txt", "x");
  git(dir, "add", "elsewhere.txt");
  git(dir, "commit", "-qm", "main moves", "--", "elsewhere.txt");
  ql(dir, "full");
  assert.equal(receipt(dir).verdict, "verified-with-findings");
}));

test("small drops do not add up when only the base moves", using(FILES, (dir) => {
  ql(dir, "full");
  write(dir, "count.txt", "17");
  ql(dir, "full");
  write(dir, "elsewhere.txt", "x");
  git(dir, "add", "elsewhere.txt");
  git(dir, "commit", "-qm", "main moves", "--", "elsewhere.txt");
  write(dir, "other.txt", "x");
  ql(dir, "full");
  write(dir, "count.txt", "14");
  assert.match(ql(dir, "full").stdout, /NARROWED: test ran 14 test\(s\), 20 before/);
}));

test("accepting a merged drop does not accept a further uncommitted one", using(FILES, (dir) => {
  ql(dir, "full");
  write(dir, "count.txt", "10");
  ql(dir, "full");
  commit(dir, "remove tests");
  write(dir, "count.txt", "2");
  assert.match(ql(dir, "full").stdout, /NARROWED: test ran 2 test\(s\), 10 before/);
}));

test("a drop that no file change explains is not accepted when main moves", using({ ...FILES, "check.cjs": CHECK.replace('"count.txt"', 'fs.existsSync(".claude/state/n") ? ".claude/state/n" : "count.txt"') }, (dir) => {
  ql(dir, "full");
  write(dir, ".claude/state/n", "3"); // like PYTEST_ADDOPTS: not part of the code
  assert.match(ql(dir, "full", "--force").stdout, /NARROWED/);
  write(dir, "elsewhere.txt", "x");
  commit(dir, "main moves");
  assert.match(ql(dir, "full").stdout, /NARROWED: test ran 3 test\(s\), 20 before/);
}));

test("a smaller suite pulled from main is accepted once main moves again", using(FILES, (dir) => {
  ql(dir, "full");
  write(dir, "count.txt", "3");
  commit(dir, "someone removed tests");
  assert.match(ql(dir, "full").stdout, /NARROWED/);
  write(dir, "elsewhere.txt", "x");
  commit(dir, "main moves");
  assert.doesNotMatch(ql(dir, "full").stdout, /NARROWED/);
}));
