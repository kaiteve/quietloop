// What an error line looks like, and what never is one. Used on local check output and on CI logs.
export const ERROR_PATTERNS = [
  /error TS\d+/,                       // tsc
  /^\s*\d+:\d+\s+error\b/,             // eslint
  /^\S.*\.(?:[cm]?[jt]sx?|py)$/,       // eslint file header line (kept only if followed by errors; filtered below)
  /\bFAIL\b/, /[×✗]/, /AssertionError/, /Error:/, /expected .* to /i, // vitest / node
  /^FAILED\b/, /^E\s{2,}/, /^ERROR\b/,  // pytest / ruff / mypy
  /: error:/,                          // mypy
  /would be reformatted|^\s*--> \S/,   // ruff format / ruff check locations
  /Type error|Failed to compile|Module not found/, // next build
  /\berror (?:CS|VB|FS|MSB|NU|CA)\d+/, /^\s*Failed\s+\S/, /Assert\.\w+\(\) Failure|^\s*(?:Expected|Actual):/, // dotnet build / test
  /^\[ERROR\]\s{2,}\S/, /^\[ERROR\] .+\.(?:java|kt|scala|groovy):\[\d+,\d+\]/, // maven: a failing test in Surefire's list / compiler
];
/** `node --test`, for local output only: the CI digest reads its two formats (TAP, spec) as a whole. */
export const NODE_TEST = [
  /^\s*not ok \d+(?!.*\s# (?:TODO|SKIP)\b)/i,
  /^\s+error: (?!['"]\d+ subtests? failed['"])['"]/, // the reason of the test above it
  /^\s*✖ (?!failing tests:|\d+ problems?\b)/,        // not the heading, and not ESLint's total
];
export const NODE_TEST_NOISE = /^\s+name: '\w*Error'$/;
export const NOISE = [/^\s+at\s/, /^\s*❯\s.*node_modules/, /node:internal\//];
