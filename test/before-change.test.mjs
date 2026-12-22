// A failure that also happens on the base commit is labelled, so old breakage is not mistaken for new.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { using, write, ql, git } from "./helpers/repo.mjs";

// Fails with one line per name in broken.txt.
const CHECK = `const fs = require("node:fs"); const bad = fs.readFileSync("broken.txt", "utf8").split(/\\s+/).filter(Boolean); for (const n of bad) console.log("FAIL test/" + n + ".test.js > " + n); if (bad.length) process.exit(1);`;
const files = (broken) => ({ "quietloop.yml": "version: 1\njobs:\n  test:\n    shell: node check.cjs\n", "check.cjs": CHECK, "broken.txt": broken });

test("old breakage is labelled, new breakage is not", using(files("old"), (dir) => {
  write(dir, "broken.txt", "old fresh");
  const r = ql(dir, "full");
  assert.equal(r.status, 1);
  const label = r.stdout.split("\n").filter((l) => l.includes("failing before this change")).join("\n");
  assert.match(label, /1 of 2/);
  assert.match(r.stdout, /before this change.*\n\s+.*old/);
  assert.doesNotMatch(r.stdout.slice(r.stdout.indexOf("failing before this change")), /test: .*fresh/);
}));

test("says so when the check passes on the base commit", using(files(""), (dir) => {
  write(dir, "broken.txt", "fresh");
  assert.match(ql(dir, "full").stdout, /passes without this change/);
}));

test("compares with where the branch left main, not with HEAD", using(files(""), (dir) => {
  git(dir, "switch", "-qc", "work");
  write(dir, "broken.txt", "mine");
  git(dir, "commit", "-qam", "break it");
  assert.match(ql(dir, "full").stdout, /passes without this change/);
}));

const NEEDS_PACKAGE = `require("dep"); ${CHECK}`;
test("the earlier code gets the installed packages, and they are still there afterwards", using({ ...files("old"), "check.cjs": NEEDS_PACKAGE, ".gitignore": ".claude/state/\nnode_modules/\n" }, (dir) => {
  write(dir, "node_modules/dep/index.js", "module.exports = 1;\n");
  write(dir, "broken.txt", "old fresh");
  assert.match(ql(dir, "full").stdout, /1 of 2 failure\(s\) failing before this change/);
  assert.equal(readFileSync(path.join(dir, "node_modules", "dep", "index.js"), "utf8"), "module.exports = 1;\n");
}));

test("leaves no checkout and no change behind", using(files("old"), (dir) => {
  write(dir, "broken.txt", "old fresh");
  ql(dir, "full");
  assert.equal(git(dir, "status", "--porcelain").stdout.trim(), "M broken.txt");
  assert.equal(git(dir, "worktree", "list").stdout.trim().split("\n").length, 1);
}));
