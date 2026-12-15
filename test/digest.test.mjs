// CI failure digest: extraction. Logs are trimmed shapes of real GitHub Actions output with invented paths and values.
import { test } from "node:test";
import assert from "node:assert/strict";
import { prepare, splitSteps, findFailures, signatureOf, digestJobs } from "../dist/digest-extract.js";

const TS = "2026-01-02T03:04:05.1234567Z ";
export const log = (...lines) => lines.map((l) => TS + l).join("\n");
export const step = (name, ...lines) => [`##[group]Run ${name}`, `${name}`, "##[endgroup]", ...lines];
export const tap = (dir, actual = 2) => [
  "# Subtest: a passing test that mentions FAIL",
  "ok 3 - junit: a report listing failures is a FAIL",
  "✔ no report at all is a FAIL (12.5ms)",
  "not ok 4 - ci without a workflow name runs full",
  "  ---",
  "  duration_ms: 128.6",
  `  location: '${dir}/test/features.test.mjs:332:1'`,
  "  failureType: 'testCodeFailure'",
  "  error: |-",
  "    Can't compare with abc123: it is not in this clone.",
  "",
  `    ${actual} !== 0`,
  "  code: 'ERR_ASSERTION'",
  "  name: 'AssertionError'",
  "  expected: 0",
  `  actual: ${actual}`,
  "  ...",
];
const failed = (...body) => log(...step("npm test", ...body), "##[error]Process completed with exit code 1.", "Post job cleanup.");
const job = (id, name, raw) => ({ id, name, lines: prepare(raw) });

test("prepare removes the BOM, timestamps and colour codes and keeps the line count", () => {
  const raw = "\uFEFF" + log("\x1b[31mred\x1b[0m", "two") + "\r\n" + TS + "three";
  assert.deepEqual(prepare(raw), ["red", "two", "three"]);
});

test("secrets are hidden and line numbers do not move", () => {
  const lines = prepare(log("url mongodb+srv://bob:hunter22@db.example.com/x", "-----BEGIN RSA PRIVATE KEY-----", "MIIabc", "-----END RSA PRIVATE KEY-----", "after"));
  assert.equal(lines.length, 5);
  assert.doesNotMatch(lines.join("\n"), /hunter22|MIIabc/);
  assert.equal(lines[4], "after");
});

test("only the failed step is read, and it ends at its exit line", () => {
  const lines = prepare(log(...step("npm ci", "Error: harmless warning"), ...step("npm test", "boom"), "##[error]Process completed with exit code 1.", "Post job cleanup.", "Error: later noise"));
  const bad = splitSteps(lines).filter((s) => s.failed);
  assert.deepEqual(bad.map((s) => s.name), ["Run npm test"]);
  assert.ok(!bad[0].lines.includes("Error: later noise"));
});

test("a TAP failure is reported with its message and line, and passing lines that say FAIL are not", () => {
  const [entry, ...rest] = digestJobs([job("1", "test", failed(...tap("/home/runner/work/app/app")))]);
  assert.equal(rest.length, 0);
  assert.deepEqual(entry.titles, ["ci without a workflow name runs full"]);
  assert.equal(entry.message[0], "Can't compare with abc123: it is not in this clone.");
  assert.ok(entry.message.includes("2 !== 0"));
  assert.equal(entry.step, "Run npm test");
  assert.equal(entry.jobs[0].line, 7);
  assert.equal(entry.count, 1);
});

test("39 Jest tests with the same error are one entry that counts and names them", () => {
  const body = Array.from({ length: 39 }, (_, i) => [`  ● cart › case ${i}`, "", "    TypeError: total is not a function", "", `      at Object.<anonymous> (src/cart.test.js:${i + 1}:5)`, ""]).flat();
  const entries = digestJobs([job("1", "unit", failed(...body))]);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].count, 39);
  assert.equal(entries[0].titles.length, 39);
  assert.equal(entries[0].message[0], "TypeError: total is not a function");
});

test("one cause failing jobs on three operating systems is one entry with three jobs", () => {
  const entries = digestJobs([
    job("1", "test (ubuntu)", failed(...tap("/home/runner/work/app/app"))),
    job("2", "test (macos)", failed(...tap("/Users/runner/work/app/app"))),
    job("3", "test (windows)", failed(...tap("D:\\a\\app\\app")).replace(/\n/g, "\r\n")),
  ]);
  assert.equal(entries.length, 1);
  assert.deepEqual(entries[0].jobs.map((j) => j.id), ["1", "2", "3"]);
});

test("a different value is a different failure; runner paths and timings are not", () => {
  const two = digestJobs([job("1", "a", failed(...tap("/home/runner/work/app/app", 2))), job("2", "b", failed(...tap("/home/runner/work/app/app", 3)))]);
  assert.equal(two.length, 2);
  assert.equal(signatureOf("t", ["Error in /home/runner/work/a/a/x.js after 12ms"]), signatureOf("t", ["Error in D:\\a\\a\\a\\x.js after 3.5s"]));
});

test("npm errors and GitHub error annotations are failures", () => {
  const npm = digestJobs([job("1", "a", failed("npm error code ERESOLVE", "npm error ERESOLVE unable to resolve dependency tree"))]);
  assert.equal(npm.length, 1);
  assert.match(npm[0].message.join(" "), /unable to resolve dependency tree/);
  const gh = digestJobs([job("2", "b", failed("##[error]The action 'Deploy' could not find credentials"))]);
  assert.deepEqual(gh[0].titles, ["The action 'Deploy' could not find credentials"]);
});

test("a failed step with no known pattern shows its last lines and says so", () => {
  const [entry] = digestJobs([job("1", "a", failed("installing", "Killed"))]);
  assert.equal(entry.fromTail, true);
  assert.ok(entry.message.includes("Killed"));
});

test("a log with no step markers is read whole", () => {
  const [entry] = digestJobs([job("f", "file", "compiling\nsrc/a.ts(3,7): error TS2322: nope\ndone")]);
  assert.equal(entry.jobs[0].line, 2);
  assert.equal(entry.step, "");
});

test("findFailures line numbers count from the start of the job log", () => {
  const steps = splitSteps(prepare(log(...step("a", "ok"), ...step("b", "Error: here"))));
  assert.equal(findFailures(steps.at(-1))[0].line, 8);
});

test("200,000 lines and one 5 MB line are handled quickly", () => {
  const filler = Array.from({ length: 200_000 }, (_, i) => `${TS}line ${i}`).join("\n"); // too many to spread as arguments
  const raw = `${TS}##[group]Run npm test\n${TS}##[endgroup]\n${filler}\n${log("expected ".repeat(600_000), "Error: real one", "##[error]Process completed with exit code 1.")}`;
  const t = Date.now();
  const entries = digestJobs([job("1", "a", raw)]);
  assert.ok(entries.some((e) => e.titles.includes("Error: real one")));
  assert.ok(Date.now() - t < 5000, `took ${Date.now() - t} ms`);
});

// Shapes taken from a real run: one assertion printed by node's spec reporter, by TAP, and inside another tool's summary.
const spec = [
  "✖ ci without a workflow name runs full (596.1ms)",
  "✔ a failure shows as FAIL (12ms)",
  "✖ failing tests:",
  "",
  "test at test\\features.test.mjs:332:1",
  "✖ ci without a workflow name runs full (596.1ms)",
  "  AssertionError [ERR_ASSERTION]: Can't compare with abc123: it is not in this clone.",
  "  ",
  "  ",
  "  2 !== 0",
  "  ",
  "      at TestContext.<anonymous> (file:///D:/a/app/app/test/features.test.mjs:336:12)",
];

test("node's spec reporter: the failing test and its message, once", () => {
  const entries = digestJobs([job("1", "a", failed(...spec))]);
  assert.equal(entries.length, 1, JSON.stringify(entries.map((e) => e.title)));
  assert.equal(entries[0].title, "ci without a workflow name runs full");
  assert.deepEqual(entries[0].message.slice(-1), ["2 !== 0"]);
});

test("the same assertion from spec, TAP and a bare summary line is one entry", () => {
  const nested = ["  test       FAIL 37s (exit 1) full log: .claude/state/logs/test.log", "  AssertionError [ERR_ASSERTION]: Can't compare with abc123: it is not in this clone.", "RESULT: FAIL (test)"];
  const entries = digestJobs([job("1", "node 26", failed(...spec)), job("2", "node 22", failed(...tap("/home/runner/work/app/app"))), job("3", "action", failed(...nested))]);
  assert.equal(entries.length, 1, JSON.stringify(entries.map((e) => e.title)));
  assert.deepEqual(entries[0].jobs.map((j) => j.id).sort(), ["1", "2", "3"]);
  assert.ok(entries[0].message.includes("2 !== 0"), "the most detailed form is shown");
});

test("a bare line that could belong to two different failures stays on its own", () => {
  const bare = ["  AssertionError [ERR_ASSERTION]: Can't compare with abc123: it is not in this clone."];
  const entries = digestJobs([job("1", "a", failed(...tap("/home/runner/work/app/app", 2))), job("2", "b", failed(...tap("/home/runner/work/app/app", 3))), job("3", "c", failed(...bare))]);
  assert.equal(entries.length, 3);
});

test("a summary line is kept when it is all there is", () => {
  const [entry] = digestJobs([job("1", "a", failed("RESULT: FAIL (test)"))]);
  assert.equal(entry.title, "RESULT: FAIL (test)");
});

test("Jest expected and received values are part of the failure, across its blank lines", () => {
  const jest = (got) => ["  ● adds up", "", "    expect(received).toBe(expected)", "", "    Expected: 1", `    Received: ${got}`, "", "      at Object.<anonymous> (src/a.test.js:3:1)"];
  const entries = digestJobs([job("1", "a", failed(...jest(2))), job("2", "b", failed(...jest(3)))]);
  assert.equal(entries.length, 2);
  assert.ok(entries[0].message.includes("Expected: 1"));
});

test("MCP ci_digest builds a fixed command and refuses anything else", async () => {
  const { cliArgs } = await import("../dist/mcp.js");
  assert.deepEqual(cliArgs("ci_digest"), ["digest", "--gh"]);
  assert.deepEqual(cliArgs("ci_digest", { run: "123" }), ["digest", "--gh", "123"]);
  assert.deepEqual(cliArgs("ci_digest", { branch: "feat/x" }), ["digest", "--branch", "feat/x"]);
  assert.deepEqual(cliArgs("ci_digest", { pr: 4 }), ["digest", "--pr", "4"]);
  assert.deepEqual(cliArgs("ci_digest", { file: "logs/build.log" }), ["digest", "logs/build.log"]);
  for (const bad of [{ file: ".env" }, { file: "../x.log" }, { file: "/etc/x.log" }, { file: "C:\\x.log" }, { file: "-x.log" }, { run: "--force" }, { branch: "-x" }, { pr: 0 }, { run: "1", pr: 2 }, { gh: true }, { maxLines: 5 }]) {
    assert.throws(() => cliArgs("ci_digest", bad), JSON.stringify(bad));
  }
});

test("Jest's console section is not a failure", () => {
  const entries = digestJobs([job("1", "a", failed("  ● Console", "", "    console.log", "      hello", "", "  ● adds up", "", "    TypeError: nope"))]);
  assert.deepEqual(entries.map((e) => e.title), ["adds up"]);
});

test("an ESLint error keeps its file, and the problem count is not a second failure", () => {
  const entries = digestJobs([job("1", "a", failed("/home/runner/work/app/app/src/a.js", "  3:5  error  'x' is never used  no-unused-vars", "", "/home/runner/work/app/app/src/b.js", "  3:5  error  'x' is never used  no-unused-vars", "", "✖ 2 problems (2 errors, 0 warnings)"))]);
  assert.equal(entries.length, 2, JSON.stringify(entries.map((e) => e.title)));
  assert.match(entries[0].title, /src\/a\.js:3:5 +error +'x' is never used/);
});
