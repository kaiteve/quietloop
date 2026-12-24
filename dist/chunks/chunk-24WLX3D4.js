// quietloop 0.24.0: built from src/ by scripts/build.mjs. Do not edit; edit src/ and run npm run build.
import { createRequire as __qlCreateRequire } from "node:module";
const require = __qlCreateRequire(import.meta.url);

// src/patterns.ts
var ERROR_PATTERNS = [
  /error TS\d+/,
  // tsc
  /^\s*\d+:\d+\s+error\b/,
  // eslint
  /^\S.*\.(?:[cm]?[jt]sx?|py)$/,
  // eslint file header line (kept only if followed by errors; filtered below)
  /\bFAIL\b/,
  /[×✗]/,
  /AssertionError/,
  /Error:/,
  /expected .* to /i,
  // vitest / node
  /^FAILED\b/,
  /^E\s{2,}/,
  /^ERROR\b/,
  // pytest / ruff / mypy
  /: error:/,
  // mypy
  /would be reformatted|^\s*--> \S/,
  // ruff format / ruff check locations
  /Type error|Failed to compile|Module not found/,
  // next build
  /\berror (?:CS|VB|FS|MSB|NU|CA)\d+/,
  /^\s*Failed\s+\S/,
  /Assert\.\w+\(\) Failure|^\s*(?:Expected|Actual):/,
  // dotnet build / test
  /^\[ERROR\]\s{2,}\S/,
  /^\[ERROR\] .+\.(?:java|kt|scala|groovy):\[\d+,\d+\]/
  // maven: a failing test in Surefire's list / compiler
];
var NODE_TEST = [
  /^\s*not ok \d+(?!.*\s# (?:TODO|SKIP)\b)/i,
  /^\s+error: (?!['"]\d+ subtests? failed['"])['"]/,
  // the reason of the test above it
  /^\s*✖ (?!failing tests:|\d+ problems?\b)/
  // not the heading, and not ESLint's total
];
var NODE_TEST_NOISE = /^\s+name: '\w*Error'$/;
var NOISE = [/^\s+at\s/, /^\s*❯\s.*node_modules/, /node:internal\//];

export {
  ERROR_PATTERNS,
  NODE_TEST,
  NODE_TEST_NOISE,
  NOISE
};
