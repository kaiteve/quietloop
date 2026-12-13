// Which configured job already does what a raw check command does. Deliberately strict: a command with any extra
// argument, or one no job covers, is left alone, so the pre-command hook never stops a different operation.
import { readFileSync } from "node:fs";
import path from "node:path";
import { runnableText } from "./stats.js";
import type { Job, Project } from "./types.js";

const only = (args: string[], allowed: RegExp): boolean => args.every((a) => allowed.test(a));

/** A comparable name for one simple command (`script:test`, `tool:tsc`), or null. */
function keyOf(words: string[]): string | null {
  let w = words.slice();
  while (w.length && /^(\w+=\S*|export|command|exec|time)$/.test(w[0]!)) w.shift();
  if (w[0] === "timeout") w = w.slice(2);
  if (/^(uv|poetry|pdm)$/.test(w[0] ?? "") && w[1] === "run") w = w.slice(2);
  if (/^(python3?|py)$/.test(w[0] ?? "") && w[1] === "-m") w = w.slice(2);
  if (w[0] === "npx") w = w.slice(w[1] === "-y" ? 2 : 1);
  const [tool, ...args] = w;
  if (tool === "npm") {
    if (args.length === 1 && (args[0] === "test" || args[0] === "t")) return "script:test";
    return args.length === 2 && args[0] === "run" ? `script:${args[1]}` : null;
  }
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

function jobKeys(job: Job): Array<string | null> {
  const e = job.exec;
  if (e.kind === "argv") return [keyOf(e.argv)];
  if (e.kind === "shell") return segments(e.command).map(keyOf);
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
