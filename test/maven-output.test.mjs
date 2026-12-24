// Maven output: the failing tests (Surefire's list) and compile errors are kept, progress and advice are dropped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { extractErrors } from "../dist/gate.js";

const HELP = [
  "[ERROR] ",
  "[ERROR] To see the full stack trace of the errors, re-run Maven with the -e switch.",
  "[ERROR] Re-run Maven using the -X switch to enable full debug logging.",
];

test("a failing Maven test is shown by name, each one of them", () => {
  const text = extractErrors([
    "[INFO] Running sample.CalcTest",
    "[ERROR] Tests run: 5, Failures: 4, Errors: 1, Skipped: 0, Time elapsed: 0.05 s <<< FAILURE! -- in sample.CalcTest",
    "[ERROR] sample.CalcTest.adds1 -- Time elapsed: 0.02 s <<< FAILURE!",
    "org.opentest4j.AssertionFailedError: expected: <3> but was: <-1>",
    "\tat sample.CalcTest.adds1(CalcTest.java:5)",
    "[INFO] Results:",
    "[INFO] ",
    "[ERROR] Failures: ",
    ...[1, 2, 3, 4].map((n) => `[ERROR]   CalcTest.adds${n}:${n + 4} expected: <3> but was: <-1>`),
    "[ERROR] Errors: ",
    '[ERROR]   CalcTest.reads:12 » NullPointer Cannot invoke "String.length()"',
    ...HELP,
  ].join("\n")).lines.join("\n");
  for (const n of ["adds1", "adds2", "adds3", "adds4", "reads"]) assert.match(text, new RegExp(`CalcTest\\.${n}:`), n);
  assert.doesNotMatch(text, /re-run Maven|Running/i);
});

test("a Maven compile error is shown with its place and symbol", () => {
  const text = extractErrors([
    "[ERROR] COMPILATION ERROR : ",
    "[ERROR] /home/me/my app/src/main/java/sample/Calc.java:[2,58] cannot find symbol",
    "[ERROR]   symbol:   variable c",
    ...HELP,
  ].join("\n")).lines.join("\n");
  assert.match(text, /Calc\.java:\[2,58\] cannot find symbol/);
  assert.match(text, /symbol: {3}variable c/);
  assert.doesNotMatch(text, /re-run Maven/i);
});
