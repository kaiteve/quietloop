// `quietloop digest --gh`: which run is read and what the verdict is, against a fake gh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fetchRun } from "../dist/digest-github.js";
import { digestCommand } from "../dist/digest.js";

process.env.QUIETLOOP_HOME = mkdtempSync(path.join(tmpdir(), "ql-gh-home-"));
process.env.DO_NOT_TRACK = "1";

const LOG = "2026-01-02T03:04:05.000Z Error: boom\n2026-01-02T03:04:05.000Z ##[error]Process completed with exit code 1.";
const listed = (id, sha, conclusion, at = "2026-01-02T00:00:00Z", status = "completed") => ({ databaseId: id, headSha: sha, status, conclusion, createdAt: at });
const view = (id, sha, conclusion, jobs, status = "completed") => ({ databaseId: id, name: "CI", headSha: sha, status, conclusion, url: `https://example.test/runs/${id}`, jobs });
const jobOf = (id, conclusion, name = `test ${id}`) => ({ databaseId: id, name, conclusion, status: "completed" });
const ok = (v) => ({ code: 0, out: Buffer.from(typeof v === "string" ? v : JSON.stringify(v)), err: "", cut: false });
const bad = (err) => ({ code: 1, out: Buffer.alloc(0), err, cut: false });

/** A gh that answers from tables and remembers how it was called. */
function fake({ list = [], views = {}, logs = {}, oldFlag = false, pr } = {}) {
  const calls = [];
  const gh = async (args) => {
    calls.push(args);
    if (args[0] === "run" && args[1] === "list") return ok(list);
    if (args[0] === "run" && args[1] === "view") return views[args[2]] ? ok(views[args[2]]) : bad("not found");
    if (args[0] === "pr") return ok({ headRefOid: pr });
    if (args[0] === "api") {
      if (oldFlag && args.includes("--allow-escape-sequences")) return bad("unknown flag: --allow-escape-sequences");
      const id = /jobs\/(\d+)\/logs/.exec(args.at(-1))[1];
      return id in logs ? ok(logs[id]) : bad("HTTP 404: Not Found");
    }
    return bad("unexpected");
  };
  return { gh, calls };
}
const here = { branch: "main", head: "aaaaaaa1" };

test("the newest commit's failed jobs are fetched", async () => {
  const { gh, calls } = fake({ list: [listed(2, "aaaaaaa1", "failure")], views: { 2: view(2, "aaaaaaa1", "failure", [jobOf(21, "failure"), jobOf(22, "success")]) }, logs: { 21: LOG } });
  const f = await fetchRun(gh, {}, here);
  assert.equal(f.verdict, "failed");
  assert.deepEqual(f.jobs.map((j) => j.id), ["21"]);
  assert.equal(f.jobsFailed, 1);
  assert.equal(f.run.id, "2");
  assert.ok(calls[0].includes("main"));
});

test("a newer passing commit is reported as passed, never an older failure", async () => {
  const { gh, calls } = fake({ list: [listed(1, "old", "failure", "2026-01-01T00:00:00Z"), listed(2, "aaaaaaa1", "success")] });
  const f = await fetchRun(gh, {}, here);
  assert.equal(f.verdict, "passed");
  assert.equal(calls.length, 1);
});

test("still running or cancelled is no verdict, and no runs is no verdict", async () => {
  for (const [conclusion, status, word] of [["", "in_progress", /still running/], ["cancelled", "completed", /cancelled/]]) {
    const { gh } = fake({ list: [listed(3, "aaaaaaa1", conclusion, undefined, status)], views: { 3: view(3, "aaaaaaa1", conclusion, [], status) } });
    const f = await fetchRun(gh, {}, here);
    assert.equal(f.verdict, "none");
    assert.match(f.notes.join(" "), word);
  }
  assert.equal((await fetchRun(fake().gh, {}, here)).verdict, "none");
});

test("a note says so when the runs are not for your HEAD", async () => {
  const { gh } = fake({ list: [listed(2, "bbbbbbb2", "success")] });
  assert.match((await fetchRun(gh, {}, here)).notes.join(" "), /your HEAD is aaaaaaa.*bbbbbbb/);
});

test("an older gh without --allow-escape-sequences still works", async () => {
  const { gh } = fake({ oldFlag: true, views: { 5: view(5, "s", "failure", [jobOf(51, "failure")]) }, logs: { 51: LOG } });
  assert.equal((await fetchRun(gh, { run: "5" }, here)).jobs.length, 1);
});

test("a job whose log is gone is a note; all logs gone is an error", async () => {
  const views = { 5: view(5, "s", "failure", [jobOf(51, "failure"), jobOf(52, "failure", "gone job")]) };
  const f = await fetchRun(fake({ views, logs: { 51: LOG } }).gh, { run: "5" }, here);
  assert.match(f.notes.join(" "), /could not fetch the log of gone job/);
  assert.equal(f.jobsFailed, 2);
  await assert.rejects(fetchRun(fake({ views }).gh, { run: "5" }, here), /could not fetch/i);
});

test("only 20 jobs are fetched and the rest are stated", async () => {
  const jobs = Array.from({ length: 23 }, (_, i) => jobOf(100 + i, "failure"));
  const logs = Object.fromEntries(jobs.map((j) => [j.databaseId, LOG]));
  const f = await fetchRun(fake({ views: { 5: view(5, "s", "failure", jobs) }, logs }).gh, { run: "5" }, here);
  assert.equal(f.jobs.length, 20);
  assert.match(f.notes.join(" "), /3 more failed job\(s\) not fetched/);
});

test("a failed run without a failed job is still a failure", async () => {
  const f = await fetchRun(fake({ views: { 7: view(7, "s", "failure", []) } }).gh, { run: "7" }, here);
  assert.equal(f.verdict, "failed");
  assert.match(f.notes.join(" "), /without any failed job/);
});

test("cancelled jobs in a failed run are named, not blamed on the workflow file", async () => {
  const views = { 7: view(7, "s", "failure", [jobOf(71, "cancelled", "mac 24"), jobOf(72, "success")]) };
  const f = await fetchRun(fake({ views }).gh, { run: "7" }, here);
  assert.equal(f.verdict, "failed");
  assert.match(f.notes.join(" "), /1 job\(s\) cancelled.*timeout.*mac 24/);
  assert.doesNotMatch(f.notes.join(" "), /workflow file/);
  const mixed = { 8: view(8, "s", "failure", [jobOf(81, "failure"), jobOf(82, "cancelled", "mac 26")]) };
  assert.match((await fetchRun(fake({ views: mixed, logs: { 81: LOG } }).gh, { run: "8" }, here)).notes.join(" "), /cancelled.*mac 26/);
});

test("--pr reads the runs of the pull request's head commit", async () => {
  const { gh, calls } = fake({ pr: "ccccccc3", list: [listed(9, "ccccccc3", "success")] });
  assert.equal((await fetchRun(gh, { pr: 12 }, here)).verdict, "passed");
  assert.deepEqual(calls[0].slice(0, 3), ["pr", "view", "12"]);
  assert.ok(calls[1].includes("--commit") && calls[1].includes("ccccccc3"));
});

test("a signed-out gh says what to do; a detached HEAD needs --branch", async () => {
  const out = async () => bad("To get started with GitHub CLI, please run: gh auth login");
  await assert.rejects(fetchRun(out, {}, here), /gh auth login/);
  await assert.rejects(fetchRun(fake().gh, {}, { branch: "HEAD" }), /--branch/);
});

test("ids from GitHub that are not numbers are refused: they become file names", async () => {
  const views = { 5: view(5, "s", "failure", [{ ...jobOf(1, "failure"), databaseId: "../../x" }]) };
  await assert.rejects(fetchRun(fake({ views }).gh, { run: "5" }, here), /unexpected/i);
});

test("exit codes: 1 failed, 0 passed, 2 no verdict", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ql-gh-repo-"));
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  const lines = [];
  const real = console.log;
  console.log = (s) => lines.push(s);
  try {
    const failed = fake({ views: { 5: view(5, "s", "failure", [jobOf(51, "failure")]) }, logs: { 51: LOG } });
    assert.equal(await digestCommand(dir, ["--gh", "5"], { gh: failed.gh }), 1);
    assert.match(lines.at(-1), /run 5 "CI" at s: 1 job failed, 1 distinct failure/);
    assert.match(lines.at(-1), /jobs: test 51/);
    assert.match(lines.at(-1), /quietloop log ci-51/);
    assert.equal(await digestCommand(dir, ["--gh", "6"], { gh: fake({ views: { 6: view(6, "s", "success", []) } }).gh }), 0);
    assert.match(lines.at(-1), /passed/);
    assert.equal(await digestCommand(dir, ["--branch", "main"], { gh: fake().gh }), 2);
    assert.match(lines.at(-1), /no verdict/);
  } finally {
    console.log = real;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a later passing run of the same workflow on the same commit replaces the failed one", async () => {
  const run = (id, conclusion, at, workflowName = "CI") => ({ ...listed(id, "aaaaaaa1", conclusion, at), workflowName, event: "push" });
  const passed = fake({ list: [run(1, "failure", "2026-01-01T00:00:00Z"), run(2, "success", "2026-01-02T00:00:00Z")] });
  assert.equal((await fetchRun(passed.gh, {}, here)).verdict, "passed");
  const other = fake({ list: [run(1, "failure", "2026-01-01T00:00:00Z", "Release"), run(2, "success", "2026-01-02T00:00:00Z")], views: { 1: view(1, "aaaaaaa1", "failure", [jobOf(11, "failure")]) }, logs: { 11: LOG } });
  assert.equal((await fetchRun(other.gh, {}, here)).verdict, "failed");
});

test("--json says the result is incomplete when a job log could not be fetched", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ql-gh-repo-"));
  spawnSync("git", ["init", "-q"], { cwd: dir });
  const lines = [];
  const real = console.log;
  console.log = (s) => lines.push(s);
  try {
    const gh = fake({ views: { 5: view(5, "s", "failure", [jobOf(51, "failure"), jobOf(52, "failure")]) }, logs: { 51: LOG } }).gh;
    await digestCommand(dir, ["--gh", "5", "--json"], { gh });
    assert.equal(JSON.parse(lines.at(-1)).truncated, true);
  } finally {
    console.log = real;
    rmSync(dir, { recursive: true, force: true });
  }
});
