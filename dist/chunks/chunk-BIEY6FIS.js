// quietloop 0.24.0: built from src/ by scripts/build.mjs. Do not edit; edit src/ and run npm run build.
import { createRequire as __qlCreateRequire } from "node:module";
const require = __qlCreateRequire(import.meta.url);

// src/precheck.ts
import { readFileSync } from "node:fs";
var CHECK_TOOLS = /\b(p?npm|npx|yarn|bunx?|tsc|vitest|jest|eslint|pytest|ruff|go (test|vet|build)|cargo|dotnet|mvnw?|gradlew?)\b/;
var text;
function stdinText() {
  return text ??= readFileSync(0, "utf8");
}
function maybeCheck(input) {
  const command = input.tool_input?.command;
  return (input.tool_name === "Bash" || input.tool_name === "PowerShell") && typeof command === "string" && CHECK_TOOLS.test(command);
}
function stdinMaybeCheck() {
  try {
    return maybeCheck(JSON.parse(stdinText() || "{}"));
  } catch {
    return false;
  }
}

export {
  stdinText,
  maybeCheck,
  stdinMaybeCheck
};
