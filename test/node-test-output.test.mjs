// Output of `node --test`: every failing test is shown by name with its error, in both formats (TAP, spec).
import { test } from "node:test";
import assert from "node:assert/strict";
import { extractErrors } from "../dist/gate.js";

const shown = (lines) => extractErrors(lines.join("\n")).lines.join("\n");
const failed = (n, name, error) => [`# Subtest: ${name}`, `not ok ${n} - ${name}`, "  ---", "  duration_ms: 2.1", "  type: 'test'", "  failureType: 'testCodeFailure'", `  error: ${error}`, "  code: 'ERR_ASSERTION'", "  name: 'AssertionError'", "  stack: |-", "    Test.run (node:internal/test_runner/test:1047:25)", "  ..."];

test("TAP: each failing test is named with its error", () => {
  const text = shown(["TAP version 13", ...[1, 2, 3, 4, 5].flatMap((n) => failed(n, `adds case ${n}`, `'${n} == 9'`)), "1..5"]);
  for (const n of [1, 2, 3, 4, 5]) {
    assert.match(text, new RegExp(`not ok ${n} - adds case ${n}`));
  }
  assert.match(text, /error: '1 == 9'/);
  assert.doesNotMatch(text, /name: 'AssertionError'|duration_ms|# Subtest/);
});

test("TAP: a nested failure is shown, and tests that do not count are not", () => {
  const text = shown([
    "    not ok 1 - is empty", "      error: \"Cannot read properties of null (reading 'x')\"",
    "    ok 2 - not ok 3 - odd name", "    not ok 3 - later # TODO", "    not ok 4 - other # SKIP slow",
    "not ok 2 - cart", "  error: '1 subtest failed'",
  ]);
  assert.match(text, /not ok 1 - is empty/);
  assert.match(text, /Cannot read properties of null/);
  assert.doesNotMatch(text, /odd name|later|other|1 subtest failed/);
});

test("spec: each failing test is named, headings and ESLint's total are not errors", () => {
  const text = shown(["✔ ok (0.2ms)", ...[1, 2, 3, 4].map((n) => `✖ adds case ${n} (2.${n}ms)`), "✖ failing tests:", "test at a.test.js:2:1", "✖ adds case 1 (2.1ms)", "  AssertionError [ERR_ASSERTION]: 100 == 300"]);
  for (const n of [1, 2, 3, 4]) assert.match(text, new RegExp(`✖ adds case ${n}`));
  assert.match(text, /100 == 300/);
  assert.doesNotMatch(text, /failing tests|✔/);
  assert.doesNotMatch(shown(["/app/a.js", "  3:5  error  'x' is never used  no-unused-vars", "", "✖ 1 problem (1 error, 0 warnings)"]), /1 problem/);
});
