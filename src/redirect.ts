// Which configured job already does what a raw check command does. Deliberately strict: a command with any extra
// argument, or one no job covers, is left alone, so the pre-command hook never stops a different operation.
import { readFileSync } from "node:fs";
import path from "node:path";
import { runnableText } from "./stats.js";
import type { Job, Project } from "./types.js";

const only = (args: string[], allowed: RegExp): boolean => args.every((a) => allowed.test(a));

// Words after pnpm or yarn that are their own commands, never a script of the project.
const PM_COMMAND = /^(add|audit|config|create|dlx|exec|help|i|import|info|init|install|licenses|link|list|ls|outdated|pack|patch|prune|publish|rebuild|remove|rm|store|un|uninstall|unlink|up|update|upgrade|why|x)$/;

/** A comparable name for one simple command (`script:test`, `tool:tsc`), or null. */
function keyOf(words: string[]): string | null {
  let w = words.slice();
  while (w.length && /^(\w+=\S*|export|command|exec|time)$/.test(w[0]!)) w.shift();
  if (w[0] === "timeout") w = w.slice(2);
  if (/^(uv|poetry|pdm)$/.test(w[0] ?? "") && w[1] === "run") w = w.slice(2);
  if (/^(python3?|py)$/.test(w[0] ?? "") && w[1] === "-m") w = w.slice(2);
  if (w[0] === "npx") w = w.slice(w[1] === "-y" ? 2 : 1);
  if ((/^(pnpm|yarn)$/.test(w[0] ?? "") && w[1] === "exec") || (w[0] === "bun" && w[1] === "x")) w = w.slice(2);
  if (w[0] === "bunx") w = w.slice(1);
  const [first, ...args] = w;
  const tool = first?.replace(/^\.[\\/](?=mvnw|gradlew)/, "").replace(/\.(cmd|bat)$/i, "");
  if (tool === "npm") {
    if (args.length === 1 && (args[0] === "test" || args[0] === "t")) return "script:test";
    return args.length === 2 && args[0] === "run" ? `script:${args[1]}` : null;
  }
  if (tool === "pnpm" || tool === "yarn") {
    if (args.length === 2 && args[0] === "run") return `script:${args[1]}`;
    if (args.length !== 1 || !/^[A-Za-z]/.test(args[0]!) || PM_COMMAND.test(args[0]!)) return null;
    return `script:${tool === "pnpm" && args[0] === "t" ? "test" : args[0]}`;
  }
  // `bun test` is Bun's own test runner, not the project's test script.
  if (tool === "bun") return args.length === 2 && args[0] === "run" ? `script:${args[1]}` : args.length === 1 && args[0] === "test" ? "tool:bun-test" : null;
  if (tool === "go") return /^(test|vet|build)$/.test(args[0] ?? "") && args.includes("./...") && only(args.slice(1), /^(\.\/\.\.\.|-v)$/) ? `tool:go-${args[0]}` : null;
  if (tool === "cargo") {
    if (!/^(test|build|check)$/.test(args[0] ?? "") || !only(args.slice(1), /^(--workspace|--all|-q|--quiet)$/)) return null;
    return `tool:cargo-${args[0]}${args.some((a) => /^--(workspace|all)$/.test(a)) ? ALL : ""}`;
  }
  if (tool === "dotnet") return args[0] === "test" && only(args.slice(1), /^--nologo$/) ? "tool:dotnet-test" : null;
  if (tool === "mvn" || tool === "mvnw") return args.includes("test") && only(args, /^(test|-B|--batch-mode|-q|--quiet|-ntp|--no-transfer-progress)$/) ? "tool:mvn-test" : null;
  if (tool === "gradle" || tool === "gradlew") return args.includes("test") && only(args, /^(test|-q|--quiet|--console=plain)$/) ? "tool:gradle-test" : null;
  if (tool === "tsc") return args.includes("--noEmit") && only(args, /^(--noEmit|--pretty|false)$/) ? "tool:tsc" : null;
  if (tool === "vitest") return only(args, /^run$/) ? "tool:vitest" : null;
  if (tool === "jest") return only(args, /^--ci$/) ? "tool:jest" : null;
  if (tool === "eslint") return only(args, /^\.$/) ? "tool:eslint" : null;
  if (tool === "pytest") return only(args, /^(-q|--junitxml=\S+)$/) ? "tool:pytest" : null;
  if (tool === "ruff" && args[0] === "check") return only(args.slice(1), /^\.$/) ? "tool:ruff-check" : null;
  if (tool === "ruff" && args[0] === "format") return args.includes("--check") && only(args.slice(1), /^(\.|--check)$/) ? "tool:ruff-format" : null;
  return null;
}

const segments = (command: string): string[][] =>
  runnableText(command).split(/&&|\|\||[;|\n(]|\$\(/).map((s) => s.trim().split(/\s+/).filter(Boolean)).filter((w) => w.length);

/** A key plus, for an npm script that is one plain tool call, that tool's key: `npm test` is also `vitest run`. */
function expand(key: string | null, dir: string): string[] {
  if (!key) return [];
  if (!key.startsWith("script:")) return [key];
  try {
    const script = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")).scripts?.[key.slice(7)];
    const parts = typeof script === "string" ? segments(script) : [];
    const inner = parts.length === 1 ? keyOf(parts[0]!) : null;
    return inner && !inner.startsWith("script:") ? [key, inner] : [key];
  } catch { return [key]; }
}

/** Marks a cargo command for every package. A job that does that also covers the plain command, not the other way round. */
const ALL = "-all";
const withPlain = (keys: Array<string | null>): Array<string | null> => keys.flatMap((k) => (k?.startsWith("tool:cargo-") && k.endsWith(ALL) ? [k, k.slice(0, -ALL.length)] : [k]));

function jobKeys(job: Job): Array<string | null> {
  const e = job.exec;
  if (e.kind === "argv") return withPlain([keyOf(e.argv)]);
  if (e.kind === "shell") return withPlain(segments(e.command).map(keyOf));
  const o = e.with as { script?: string; args?: string[]; run?: string[] };
  if (e.adapter === "junit") return [keyOf(o.run ?? [])];
  if (e.adapter === "npm-script" || e.adapter === "build") return o.args?.length ? [] : [`script:${o.script ?? "build"}`];
  return Object.keys(o).length ? [] : [`tool:${e.adapter}`];
}

const folder = (p: string | undefined): string => (p ?? "").replace(/\\/g, "/").replace(/^\.(\/|$)/, "").replace(/\/$/, "");

/** The jobs that cover the raw checks in `command`, run from `cwd` (repo-relative). Empty: let it run. */
export function coveringJobs(command: string, project: Project, root: string, cwd: string): string[] {
  if (command.includes("QUIETLOOP_RAW")) return [];
  const parts = segments(command);
  if (parts.some((w) => /^(cd|pushd|set-location)$/i.test(w[0]!))) return []; // it runs somewhere we can't know
  const dir = path.join(root, folder(cwd));
  const here = Object.values(project.jobs)
    .filter((j) => folder(j.cwd) === folder(cwd))
    .map((j) => ({ name: j.name, keys: new Set(jobKeys(j).flatMap((k) => expand(k, dir))) }));
  const found = new Set<string>();
  for (const words of parts) {
    const keys = expand(keyOf(words), dir);
    const job = here.find((j) => keys.some((k) => j.keys.has(k)));
    if (job) found.add(job.name);
  }
  return [...found];
}
