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
];
export const NOISE = [/^\s+at\s/, /^\s*❯\s.*node_modules/, /node:internal\//];
