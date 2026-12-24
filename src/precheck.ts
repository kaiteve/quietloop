// The first look at a pre-command hook call. Claude Code starts the hook before every shell command, and most of them
// are no check at all, so this imports nothing of quietloop: bin/quietloop.mjs asks here before it loads the rest.
import { readFileSync } from "node:fs";

/** The tools whose commands a job can cover. A command without any of these words is never one. */
const CHECK_TOOLS = /\b(p?npm|npx|yarn|bunx?|tsc|vitest|jest|eslint|pytest|ruff|go (test|vet|build)|cargo|dotnet|mvnw?|gradlew?)\b/;

let text: string | undefined;
/** What Claude Code wrote to stdin. It can be read only once, so it is kept for the code that runs after this. */
export function stdinText(): string {
  return (text ??= readFileSync(0, "utf8"));
}

/** Can this hook call be about a check? True when in doubt. */
export function maybeCheck(input: { tool_name?: unknown; tool_input?: { command?: unknown } }): boolean {
  const command = input.tool_input?.command;
  return (input.tool_name === "Bash" || input.tool_name === "PowerShell") && typeof command === "string" && CHECK_TOOLS.test(command);
}

/** The same for the call on stdin. What can't be read is no check, as in the hook itself. */
export function stdinMaybeCheck(): boolean {
  try { return maybeCheck(JSON.parse(stdinText() || "{}")); } catch { return false; }
}
