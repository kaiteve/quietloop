// Core of quietloop: deterministic checks with checkpoints, so an AI agent only reads failures.
//
// The config (quietloop.yml, or .claude/gates.json from earlier versions; see config.ts) becomes a Project of
// jobs and workflows. `check()` plans each job (cache key, --changed files), hands the graph to the engine
// (engine.ts), runs each job's process (exec.ts, through a tool adapter when one is set) and prints only what
// failed. Every run is journaled (journal.ts) and gated by the check-policy pin (policy.ts) when one is set.
// State (gitignored): <repo>/.claude/state/{gates.json,logs/,reports/,runs/,review.diff}

import { cleanText, hiddenNote } from "./display.js";
import { ERROR_PATTERNS, NODE_TEST, NODE_TEST_NOISE, NOISE } from "./patterns.js";
import { advance, failureIds, stuckIn, stuckLines, type FailureId, type Stuck } from "./loop.js";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { record, maybeWeeklyReport } from "./stats.js";
import { track, flushInBackground } from "./telemetry.js";
import { guard, formatFinding } from "./guard.js";
import { blocks, findBase, guardSettings, namedBase, type GuardBase } from "./guard-base.js";
import { loadProject } from "./config.js";
import { adapterOptions, getAdapter } from "./adapters/registry.js";
import type { Adapter, AdapterContext, Failure, Parsed } from "./adapters/types.js";
import { ExecError, redact, resolveProgram, runProcess, type ProcessResult } from "./exec.js";
import { runGraph, type EngineJob, type JobOutcome, type RunState } from "./engine.js";
import { Journal, acquireLock, markInterrupted } from "./journal.js";
import { pinStatus, workflowFingerprint } from "./policy.js";
import { matcher } from "./glob.js";
import { rememberRepo } from "./known-repos.js";
import { compareCounts } from "./narrowed.js";
import { everyJob, jobNames } from "./shards.js";
import { changedTests, failedIn, named } from "./flaky.js";
import { atCommit } from "./before.js";
import { dropPass, keepPass, passOn } from "./passes.js";
import type { GuardConfig, Job, Narrowed, Pass, Project, State, TamperFinding, TestCounts } from "./types.js";

export { globToRegExp, matcher } from "./glob.js";

const DEFAULT_MAX_LINES = 40;
/** For decisions: what was shown (--max-lines) must not decide what counts. */
const ALL_LINES = 100_000;
const TAIL_LINES = 25;
const sha1 = (s: string | Buffer) => createHash("sha1").update(s).digest("hex");

interface GitOpts { cwd?: string; env?: NodeJS.ProcessEnv; allowFail?: boolean }
function git(args: string[], opts: GitOpts = {}): string {
  const r = spawnSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, cwd: opts.cwd, env: opts.env });
  if (r.status !== 0 && !opts.allowFail) throw new Error(`git ${args.join(" ")} failed: ${(r.stderr || "").trim()}`);
  return r.stdout ?? "";
}

export function repoRoot(cwd?: string): string {
  return git(["rev-parse", "--show-toplevel"], cwd ? { cwd } : {}).trim();
}

const indexPaths = new Map<string, string>();
/** Where the repo's index is. It doesn't move while a command runs, so git is asked once. */
function indexPath(root: string): string {
  let p = indexPaths.get(root);
  if (!p) indexPaths.set(root, p = path.resolve(root, git(["rev-parse", "--git-path", "index"], { cwd: root }).trim()));
  return p;
}

export interface Snapshot { tree: string; files: Map<string, string> }

/**
 * The working tree (tracked + untracked, minus ignored) as git sees it, via a temporary index:
 * the real index is never touched. Returns the tree id and every file's blob id.
 */
export function snapshot(root: string): Snapshot {
  const tmpIndex = path.join(tmpdir(), `quietloop-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.index`);
  const realIndex = indexPath(root);
  try {
    if (existsSync(realIndex)) {
      copyFileSync(realIndex, tmpIndex); // speeds up add -A: git reuses the stat data of unchanged files
      // A fresh copy would carry a new timestamp, which switches off git's "racy clean" check: a same-size
      // edit made in the same second as the last index write would then look unchanged. Date the copy
      // 2 s before the real index, so git re-reads every file touched around that time.
      const t = new Date(statSync(realIndex).mtimeMs - 2000);
      utimesSync(tmpIndex, t, t);
    }
    const env = { ...process.env, GIT_INDEX_FILE: tmpIndex };
    git(["add", "-A"], { cwd: root, env });
    const tree = git(["write-tree"], { cwd: root, env }).trim();
    const files = new Map<string, string>();
    for (const entry of git(["ls-files", "-s", "-z"], { cwd: root, env }).split("\0")) {
      const tab = entry.indexOf("\t");
      if (tab < 0) continue;
      files.set(entry.slice(tab + 1), entry.slice(0, tab).split(" ")[1]);
    }
    return { tree, files };
  } finally {
    rmSync(tmpIndex, { force: true });
  }
}

export function treeHash(root: string): string {
  return snapshot(root).tree;
}

const TSC_LINE = /^(.+?)\((\d+),(\d+)\): (error TS\d+: .*)$/;
const COLON_LINE = /^(.+?\.(?:[cm]?[jt]sx?|py)):(\d+):(\d+): (.*)$/;

/** Groups "file(l,c): msg" / "file:l:c: msg" lines under one file header to save repeated paths. */
function groupByFile(lines: string[]): { lines: string[]; files: number } {
  const out: string[] = [];
  let current: string | null = null;
  let files = 0;
  for (const line of lines) {
    const m = TSC_LINE.exec(line) ?? COLON_LINE.exec(line);
    if (!m) { current = null; out.push(line); continue; }
    if (m[1] !== current) { current = m[1]; files++; out.push(m[1]); }
    out.push(`  ${m[2]}:${m[3]} ${m[4]}`);
  }
  return { lines: out, files };
}

export interface Extracted { lines: string[]; total: number; fromTail: boolean; files: number; cut?: boolean; /** Lines left out because of the cap. */ hidden?: number }

// The first stack frame in the user's own code (not node_modules or node internals): the most useful line under an assertion.
const USER_FRAME = /^\s+at\s.*:\d+:\d+\)?\s*$/;
const isUserFrame = (l: string) => USER_FRAME.test(l) && !/node_modules|node:internal|\(<anonymous>\)/.test(l);
const WITH_FRAME = /AssertionError|Error:|expected .* to /i;
// A line that names a location or a failing test is its own problem and is never collapsed into "similar" lines.
const NAMES_LOCATION = /[\\/]|\.(?:[cm]?[jt]sx?|py)\b|\(\d+,\d+\)|^\s*\d+:\d+\s|\bFAIL(?:ED)?\b|[×✗✖]|^\s*not ok \d|^\s*Failed\s|^\[ERROR\]\s{2,}\S|\berror (?:CS|VB|FS|MSB|NU|CA)\d+/;
const collapsible = (l: string) => !NAMES_LOCATION.test(l);
const similarKey = (l: string) => l.replace(/\d+/g, "#");

export function extractErrors(log: string, maxLines = DEFAULT_MAX_LINES): Extracted {
  const clean = cleanText(log);
  const note = clean.hidden ? [hiddenNote(clean.hidden)] : [];
  const lines = clean.text.split("\n");
  const picked: Array<{ l: string; frame?: string }> = [];
  const index = new Map<string, number>();
  const repeats = new Map<string, number>();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || NODE_TEST_NOISE.test(line) || NOISE.some((n) => n.test(line))) continue;
    const isHeader = ERROR_PATTERNS[2].test(line);
    if (isHeader) {
      // keep an eslint file header only if the next line is an eslint error
      if (!/^\s*\d+:\d+\s+error/.test(lines[i + 1] ?? "")) continue;
    } else if (!ERROR_PATTERNS.some((p, idx) => idx !== 2 && p.test(line)) && !NODE_TEST.some((p) => p.test(line))) continue;
    const key = line.trim();
    if (index.has(key)) { repeats.set(key, (repeats.get(key) ?? 1) + 1); continue; }
    index.set(key, picked.length);
    const entry: { l: string; frame?: string } = { l: line.length > 300 ? line.slice(0, 300) + " …" : line };
    if (WITH_FRAME.test(line)) {
      const frame = lines.slice(i + 1, i + 9).find(isUserFrame);
      if (frame) entry.frame = frame.length > 200 ? frame.slice(0, 200) + " …" : frame;
    }
    picked.push(entry);
  }
  if (picked.length === 0) {
    const tail = lines.filter((l) => l.trim()).slice(-TAIL_LINES);
    return { lines: [...note, ...tail], total: tail.length, fromTail: true, files: 0 };
  }
  // Exact repeats are shown once with a count (the count is information; silently dropping them hid how often it happened).
  for (const [key, n] of repeats) picked[index.get(key)!].l += ` (×${n})`;
  // Generic lines that differ only by numbers (timings, counters, values): show two, count the rest. Never lines that
  // name a location or a failing test: those are separate problems and each one is shown (up to the cap).
  const templates = new Map<string, number>();
  for (const e of picked) if (collapsible(e.l)) templates.set(similarKey(e.l), (templates.get(similarKey(e.l)) ?? 0) + 1);
  const shownOf = new Map<string, number>();
  const compact: string[] = [];
  for (const e of picked) {
    const t = collapsible(e.l) ? similarKey(e.l) : null;
    const total = t ? templates.get(t)! : 0;
    if (!t || total < 4) { compact.push(e.l, ...(e.frame ? [e.frame] : [])); continue; }
    const n = (shownOf.get(t) ?? 0) + 1;
    shownOf.set(t, n);
    if (n <= 2) compact.push(n === 2 ? `${e.l} (+${total - 2} similar line(s) not shown)` : e.l, ...(e.frame ? [e.frame] : []));
  }
  const grouped = groupByFile(compact);
  const hidden = Math.max(0, grouped.lines.length - maxLines);
  return { lines: [...note, ...grouped.lines.slice(0, maxLines)], total: picked.length, fromTail: false, files: grouped.files, cut: hidden > 0, hidden };
}

/** Failures an adapter read from the tool's report, grouped by file like extractErrors. */
export function formatFailures(parsed: Parsed, maxLines = DEFAULT_MAX_LINES): Extracted & { label: string } {
  let hidden = 0;
  // A lone CR in a report is part of the message (a CRLF assertion), not a redraw: show it.
  const clean = (s: string): string => { const c = cleanText(s.replace(/\r(?!\n)/g, "\\r")); hidden += c.hidden; return c.text; };
  const problems = parsed.problems.map(clean);
  const failures = parsed.failures.map((f) => ({ ...f, file: f.file === undefined ? undefined : clean(f.file), title: clean(f.title), message: f.message === undefined ? undefined : clean(f.message) }));
  const out: string[] = problems.map((p) => `! ${p}`);
  const byFile = new Map<string, Failure[]>();
  for (const f of failures) byFile.set(f.file ?? "", [...(byFile.get(f.file ?? "") ?? []), f]);
  for (const [file, list] of byFile) {
    if (file) out.push(file);
    for (const f of list) {
      const text = `${file ? "  " : ""}${f.line ? `${f.line} ` : ""}${f.title}${f.message ? `: ${f.message}` : ""}`;
      out.push(text.length > 300 ? text.slice(0, 300) + " …" : text);
    }
  }
  const t = parsed.tests;
  const files = [...byFile.keys()].filter(Boolean).length;
  const what = t ? `${failures.length} failed test(s) of ${t.total}` : `${failures.length} error(s)`;
  const label = `${failures.length ? `${what}${files ? ` in ${files} file(s)` : ""}` : ""}${failures.length && problems.length ? "; " : ""}${problems.join("; ")}`;
  return { lines: [...(hidden ? [hiddenNote(hidden)] : []), ...out.slice(0, maxLines)], total: out.length, fromTail: false, files, cut: out.length > maxLines, hidden: Math.max(0, out.length - maxLines), label };
}

export function stateDir(root: string): string {
  const dir = path.join(root, ".claude", "state");
  mkdirSync(path.join(dir, "logs"), { recursive: true });
  return dir;
}

export function loadState(root: string): State {
  const f = path.join(stateDir(root), "gates.json");
  try {
    const s = JSON.parse(readFileSync(f, "utf8"));
    return { passed: {}, failed: {}, last: {}, ...s };
  } catch { return { passed: {}, failed: {}, last: {}, reviewed: null }; }
}

/** Whether quietloop has run here before. Unlike loadState, creates nothing. */
export const hasState = (root: string): boolean => existsSync(path.join(root, ".claude", "state", "gates.json"));

export function saveState(root: string, state: State): void {
  writeFileSync(path.join(stateDir(root), "gates.json"), JSON.stringify(state, null, 2));
}

function fileHash(root: string, rel: string): string {
  const p = path.join(root, rel);
  return existsSync(p) ? sha1(readFileSync(p)) : "missing";
}

// Programs whose version is worth putting in the key, and the arguments that print it. Only these are ever started
// to ask for a version: asking an arbitrary program (./deploy.sh --version) could run something unintended.
const TOOLCHAIN: Record<string, string[]> = {
  dotnet: ["--version"], python: ["--version"], python3: ["--version"], pytest: ["--version"], ruff: ["--version"], mypy: ["--version"],
  pyright: ["--version"], uv: ["--version"], poetry: ["--version"], tox: ["--version"], pip: ["--version"],
  go: ["version"], cargo: ["--version"], rustc: ["--version"], java: ["-version"], mvn: ["--version"], gradle: ["--version"],
  ruby: ["--version"], bundle: ["--version"], php: ["--version"], composer: ["--version"], deno: ["--version"], bun: ["--version"],
  node: ["--version"], npm: ["--version"], pnpm: ["--version"], yarn: ["--version"], tsc: ["--version"],
};
const toolchainCache = new Map<string, string>();
const programName = (program: string): string => path.basename(program).replace(/\.(exe|cmd|bat)$/i, "").toLowerCase();
/** "dotnet 7.0.203", or "unavailable" when it can't be found or run (which is itself part of the key). */
export function toolchainVersion(root: string, cwd: string, program: string): string | null {
  const name = programName(program);
  const args = TOOLCHAIN[name];
  if (!args) return null;
  const id = `${cwd}|${name}`;
  if (!toolchainCache.has(id)) {
    let v = "unavailable";
    try {
      const argv = resolveProgram([program, ...args], root, cwd);
      const r = spawnSync(argv[0], argv.slice(1), { cwd, encoding: "utf8", timeout: 10_000, windowsHide: true });
      const text = [r.stdout ?? "", r.stderr ?? ""].join("\n").trim().split(/\r?\n/).find((l) => l.trim());
      if (r.status === 0 && text) v = text.trim().slice(0, 120);
    } catch { /* stays "unavailable" */ }
    toolchainCache.set(id, v);
  }
  return toolchainCache.get(id)!;
}
/** The program a job starts, when we know it from the config (an argv job, or the junit adapter's run). */
function jobProgram(job: Job): string | null {
  const e = job.exec;
  if (e.kind === "argv") return e.argv[0] ?? null;
  if (e.kind === "adapter" && e.adapter === "junit" && Array.isArray(e.with.run)) return String((e.with.run as unknown[])[0] ?? "") || null;
  return null;
}

const keyCommandCache = new Map<string, string>();
function keyCommandOutput(root: string, cmd: string | string[]): string {
  const id = typeof cmd === "string" ? cmd : JSON.stringify(cmd);
  if (!keyCommandCache.has(id)) {
    let r: { status: number | null; stdout: string | null };
    if (typeof cmd === "string") r = spawnSync(cmd, { cwd: root, shell: true, encoding: "utf8" });
    else {
      try { const argv = resolveProgram(cmd, root, root); r = spawnSync(argv[0], argv.slice(1), { cwd: root, encoding: "utf8", windowsHide: true }); } catch (e) { r = { status: null, stdout: (e as Error).message }; }
    }
    keyCommandCache.set(id, `${r.status}:${(r.stdout ?? "").trim()}`);
  }
  return keyCommandCache.get(id)!;
}

export interface KeyParts {
  command: string;
  runtime: string;
  /** Where the job ran (os-arch). The cache is local, but a checkout shared between Windows and WSL, a container or a restored state folder is not. */
  platform: string;
  /** Version of the toolchain program the job runs (dotnet, python, pytest, go, ...), when it is a known one. */
  toolchain?: { program: string; version: string };
  inputs: { globs: string[]; files: number; hash: string };
  env: Array<{ file: string; hash: string }>;
  keyCommands: Array<{ command: string | string[]; output: string }>;
  /** Present only when the config lists envVars: a hash of each value ("unset" when missing), never the value. */
  envVars?: Array<{ name: string; hash: string }>;
  /** Lockfiles, project files and version pins that apply to the job's folder, whatever its `inputs` say. */
  manifests?: { files: number; hash: string };
  tool?: string;
  cwd?: string;
}

// Files that pin dependencies or the toolchain, in any ecosystem.
const MANIFEST = new RegExp(
  "(^|/)(package(-lock)?\\.json|npm-shrinkwrap\\.json|pnpm-lock\\.yaml|yarn\\.lock|bun\\.lockb?|"
  + "pyproject\\.toml|requirements[^/]*\\.txt|uv\\.lock|poetry\\.lock|Pipfile(\\.lock)?|setup\\.(py|cfg)|"
  + "[^/]+\\.(cs|fs|vb)proj|[^/]+\\.sln|Directory\\.(Build|Packages)\\.(props|targets)|packages\\.lock\\.json|nuget\\.config|global\\.json|"
  + "go\\.(mod|sum)|Cargo\\.(toml|lock)|Gemfile(\\.lock)?|composer\\.(json|lock)|"
  + "\\.nvmrc|\\.node-version|\\.python-version|\\.tool-versions|rust-toolchain(\\.toml)?)$",
  "i",
);
/** A manifest counts for a job when it is in the job's folder (or below it), or in a folder above it. A root job sees every manifest. */
export function isManifestFor(file: string, cwd: string | undefined): boolean {
  if (!MANIFEST.test(file)) return false;
  const base = (cwd ?? "").replace(/\\/g, "/").replace(/^\.\/|\/$/g, "");
  if (!base) return true;
  if (file.startsWith(`${base}/`)) return true;
  const dir = file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "";
  return dir === "" || base === dir || base.startsWith(`${dir}/`);
}

/** Every ingredient of a job's cache key, so a skip can always be explained (`quietloop why`). */
export function keyParts(root: string, project: Project, job: Job, snap: Snapshot, command: string, tool: string | null): KeyParts {
  const match = matcher(job.inputs);
  const inputs = [...snap.files].filter(([p]) => match(p)).sort(([a], [b]) => (a < b ? -1 : 1));
  const envFiles = [...project.env, ...job.env];
  const manifests = [...snap.files].filter(([p]) => isManifestFor(p, job.cwd)).sort(([a], [b]) => (a < b ? -1 : 1));
  return {
    command,
    runtime: `node ${process.version}`,
    platform: `${process.platform}-${process.arch}`,
    ...toolchainPart(root, job),
    inputs: { globs: job.inputs ?? ["**"], files: inputs.length, hash: sha1(inputs.map(([p, h]) => `${p} ${h}`).join("\n")).slice(0, 12) },
    // Dependency and toolchain pins count even when the job's own `inputs` leave them out.
    ...(manifests.length ? { manifests: { files: manifests.length, hash: sha1(manifests.map(([p, h]) => `${p} ${h}`).join("\n")).slice(0, 12) } } : {}),
    env: envFiles.map((f) => ({ file: f, hash: fileHash(root, f).slice(0, 12) })),
    keyCommands: project.keyCommands.map((c) => ({ command: c, output: keyCommandOutput(root, c) })),
    ...(project.envVars.length ? { envVars: project.envVars.map((name) => ({ name, hash: process.env[name] === undefined ? "unset" : sha1(process.env[name]!).slice(0, 12) })) } : {}),
    // Absent for jobs without them, so keys made by earlier versions stay valid.
    ...(tool ? { tool } : {}),
    ...(job.cwd ? { cwd: job.cwd } : {}),
  };
}

function toolchainPart(root: string, job: Job): { toolchain?: { program: string; version: string } } {
  const program = jobProgram(job);
  if (!program) return {};
  const version = toolchainVersion(root, job.cwd ? path.join(root, job.cwd) : root, program);
  return version === null ? {} : { toolchain: { program: programName(program), version } };
}

export const keyOf = (parts: unknown): string => sha1(JSON.stringify(parts)).slice(0, 16);

const jobCwd = (root: string, job: Job) => (job.cwd ? path.join(root, job.cwd) : root);

/** What a job runs, described the same on every machine, and its tool version (both go into the key). */
export function describeJob(root: string, job: Job, changed = false): { command: string; tool: string | null; adapter: Adapter<Record<string, unknown>> | null; options: Record<string, unknown> | null } {
  const e = job.exec;
  if (e.kind === "shell") return { command: e.command, tool: null, adapter: null, options: null };
  if (e.kind === "argv") return { command: JSON.stringify(e.argv), tool: null, adapter: null, options: null };
  const adapter = getAdapter(e.adapter)!;
  const options = adapterOptions(e.adapter, e.with);
  const v = adapter.version(root, jobCwd(root, job), options);
  return { command: `${e.adapter}: ${adapter.describe(options, changed)}`, tool: v ? `${adapter.name}@${v}` : null, adapter, options };
}

/** The full (not --changed) cache key of a job on this snapshot. */
export function jobKey(root: string, project: Project, job: Job, snap: Snapshot): { key: string; command: string; tool: string | null } {
  const d = describeJob(root, job);
  return { key: keyOf(keyParts(root, project, job, snap, d.command, d.tool)), command: d.command, tool: d.tool };
}

export interface Changes { files: string[]; /** Deleted, or the old name of a renamed file. */ gone: string[] }

/** What differs between a commit or tree and the snapshot (untracked files included); null when `from` can't be read. */
// -z: raw names, NUL-separated (without it git C-quotes non-ASCII names, which then never matched a file).
function changesSince(root: string, from: string, snap: Snapshot): Changes | null {
  const r = spawnSync("git", ["diff", "--name-only", "--no-renames", "-z", from, snap.tree, "--"], { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) return null;
  const names = r.stdout.split("\0").filter(Boolean);
  return { files: names.filter((f) => snap.files.has(f)), gone: names.filter((f) => !snap.files.has(f)) };
}

/** Everything the branch changed, committed or not, and what changed since `start` (the finish hook's turn start). */
function branchChanges(root: string, snap: Snapshot, start: string | undefined): Changes & { uncommittedOnly: boolean } {
  const base = findBase(root);
  const found = [...new Set([base.commit, start ?? base.commit])].map((c) => changesSince(root, c, snap));
  // No commit to compare with yet: every file is new.
  if (found.every((c) => !c)) return { files: [...snap.files.keys()], gone: [], uncommittedOnly: false };
  const all = (k: keyof Changes): string[] => [...new Set(found.flatMap((c) => c?.[k] ?? []))];
  return { files: all("files"), gone: all("gone"), uncommittedOnly: base.commit === "HEAD" && (start ?? "HEAD") === "HEAD" };
}

/** The most characters of file names put in one command: cmd.exe takes 8,191 in all, a Windows process 32,767. */
const MAX_NAMES = { shell: process.platform === "win32" ? 7_000 : 100_000, argv: process.platform === "win32" ? 28_000 : 100_000 };

/**
 * Quote a file name for the shell that runs gate commands (`shell: true`: /bin/sh, or cmd.exe on Windows),
 * so it reaches the command as one plain argument. Returns null when that can't be done safely.
 * POSIX: single quotes, where nothing expands. cmd.exe: double quotes stop & | < > ^, but %VAR% and !VAR! still
 * expand inside them and a " can't be escaped, so names with % ! " are refused. Control characters: refused everywhere.
 */
export function quoteFileFor(f: string, platform: NodeJS.Platform = process.platform): string | null {
  if (/[\x00-\x1f\x7f]/.test(f)) return null;
  if (platform === "win32") return /[%!"]/.test(f) ? null : `"${f}"`;
  return `'${f.replace(/'/g, "'\\''")}'`;
}

export interface CheckOptions { force: boolean; changed: boolean; json: boolean; maxLines: number; targets: string[]; /** A mandatory job that only passed flakily fails the run. */ failOnFlaky?: boolean; /** Run a failed check on the base commit however long it took. */ baseline?: boolean; signal?: AbortSignal; /** What the tamper guard compares with; default findBase(). */ guardBase?: string; /** How to name guardBase in output. */ guardBaseName?: string }

export function parseArgs(args: string[], fallback = "quick"): CheckOptions {
  const opts: CheckOptions = { force: false, changed: false, json: false, maxLines: DEFAULT_MAX_LINES, targets: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--force") opts.force = true;
    else if (a === "--changed") opts.changed = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--fail-on-flaky") opts.failOnFlaky = true;
    else if (a === "--baseline") opts.baseline = true;
    else if (a === "--max-lines") {
      const n = Number(args[++i]);
      if (!Number.isInteger(n) || n < 1 || n > 1000) throw new Error("--max-lines must be a whole number from 1 to 1000");
      opts.maxLines = n;
    } else if (a.startsWith("--")) throw new Error(`Unknown option ${a}`);
    else opts.targets.push(a);
  }
  if (!opts.targets.length) opts.targets = [fallback];
  return opts;
}

/**
 * Workflow and job names → steps (a step's jobs run in parallel). "quick" and "full" are the default names:
 * when the config defines neither a workflow nor a job by that name, they mean every job.
 */
export function planSteps(project: Project, targets: string[]): string[][] {
  const steps: string[][] = [];
  for (const t of targets) {
    if ((t === "quick" || t === "full") && !Object.hasOwn(project.workflows, t) && !Object.hasOwn(project.jobs, t)) steps.push(...everyJob(project));
    else if (Object.hasOwn(project.workflows, t)) steps.push(...project.workflows[t].steps.map((s) => [...s]));
    else if (Object.hasOwn(project.groups, t)) steps.push([...project.groups[t]]);
    else if (Object.hasOwn(project.jobs, t)) steps.push([t]);
    else throw new Error(`Unknown job or workflow: ${t}. Jobs: ${jobNames(project).join(", ")}; workflows: ${Object.keys(project.workflows).join(", ") || "(none)"}`);
  }
  return steps;
}

interface JobPlan {
  job: Job;
  slot: string;
  key?: string;
  fullKey: string;
  noChanges?: boolean;
  /** Only uncommitted changes could be looked at, so earlier commits may hold changes nothing has checked. */
  uncommittedOnly?: boolean;
  /** Why a --changed run runs the whole job after all. */
  whole?: string;
  /** The job's setup besides files, for state.fullPass. */
  setup: string;
  files?: number;
  run: { shell: string } | { argv: string[] } | { adapter: Adapter<Record<string, unknown>>; options: Record<string, unknown>; files?: string[] };
  command: string;
  tool: string | null;
}

function planJob(root: string, project: Project, job: Job, snap: Snapshot, changed: (() => ReturnType<typeof branchChanges>) | null, state: State): JobPlan {
  const name = job.name;
  const full = describeJob(root, job);
  const fullParts = keyParts(root, project, job, snap, full.command, full.tool);
  const fullKey = keyOf(fullParts);
  const setup = keyOf({ ...fullParts, inputs: undefined });
  const e = job.exec;
  const fullRun: JobPlan["run"] = e.kind === "shell" ? { shell: e.command } : e.kind === "argv" ? { argv: e.argv } : { adapter: full.adapter!, options: full.options! };
  const asFull: JobPlan = { job, slot: name, key: fullKey, fullKey, setup, run: fullRun, command: full.command, tool: full.tool };
  if (!changed || !job.changed) return asFull;
  const c = job.changed;
  const match = matcher(c.match ?? full.adapter?.defaultMatch ?? job.inputs);
  // The code it last passed on in full says exactly what is unchecked; without that, all the branch changed is.
  const last = state.fullPass?.[name];
  const since = last?.setup === setup ? changesSince(root, last.tree, snap) : null;
  const all: Changes & { uncommittedOnly?: boolean } = since ?? changed();
  const files = all.files.filter(match);
  const gone = all.gone.filter(match).length;
  // A file that is gone can't be passed to a command, and what used it may be broken now.
  if (gone) return { ...asFull, whole: `${gone} file(s) deleted or renamed: ran the full job` };
  // Nothing to run on is a skip, but not over a full run that failed on this very code.
  if (!files.length && state.failed[name] === fullKey) return { ...asFull, whole: "failed on this code before: ran the full job" };
  if (!files.length) return { ...asFull, slot: `${name}@changed`, key: undefined, noChanges: true, uncommittedOnly: all.uncommittedOnly };
  if (files.reduce((n, f) => n + f.length + 3, 0) > MAX_NAMES[c.kind === "shell" ? "shell" : "argv"]) return { ...asFull, whole: "too many changed files for one command: ran the full job" };
  const changedKey = (command: string) => keyOf({ ...fullParts, command, mode: "changed" });
  if (c.kind === "shell") {
    const quoted = files.map((f) => quoteFileFor(f));
    const unsafe = quoted.filter((q) => q === null).length;
    // Never put a name the shell could read as code into the command: check everything instead.
    if (unsafe) return { ...asFull, whole: `${unsafe} changed file name(s) can't be passed to the shell safely: ran the full gate` };
    const cmd = c.command.replace("{files}", quoted.join(" "));
    return { job, slot: `${name}@changed`, key: changedKey(cmd), fullKey, setup, run: { shell: cmd }, files: files.length, command: cmd, tool: full.tool };
  }
  if (c.kind === "argv") {
    // No shell: each file is one argument. "./" keeps a name like "-x" from passing as an option.
    const argv = c.argv.flatMap((a) => (a === "{files}" ? files.map((f) => `./${f}`) : [a]));
    return { job, slot: `${name}@changed`, key: changedKey(JSON.stringify(argv)), fullKey, setup, run: { argv }, files: files.length, command: JSON.stringify(argv), tool: full.tool };
  }
  const d = describeJob(root, job, true);
  return { job, slot: `${name}@changed`, key: changedKey(`${d.command} ${JSON.stringify(files)}`), fullKey, setup, run: { adapter: full.adapter!, options: full.options!, files }, files: files.length, command: d.command, tool: full.tool };
}

interface ExecOutcome { result: ProcessResult | null; parsed: Parsed | null; ok: boolean; error?: string }

async function execJob(root: string, plan: JobPlan, signal: AbortSignal, logName: string): Promise<ExecOutcome> {
  const job = plan.job;
  const cwd = jobCwd(root, job);
  const logPath = path.join(stateDir(root), "logs", `${logName.replace(/[^\w.@-]/g, "_")}.log`);
  const base = { cwd, timeoutMs: job.timeoutMs, signal, logPath };
  const r = plan.run;
  const cannot = (message: string): ExecOutcome => { writeFileSync(logPath, `quietloop: ${message}\n`); return { result: null, parsed: null, ok: false, error: message }; };
  if ("shell" in r) {
    const result = await runProcess({ ...base, shell: r.shell });
    return { result, parsed: null, ok: result.ok };
  }
  if ("argv" in r) {
    let argv: string[];
    try { argv = resolveProgram(r.argv, root, cwd); } catch (e) {
      if (e instanceof ExecError) return cannot(e.message);
      throw e;
    }
    const result = await runProcess({ ...base, argv });
    return { result, parsed: null, ok: result.ok };
  }
  const ctx: AdapterContext = { root, cwd, job: job.name, reportDir: path.join(stateDir(root), "reports", job.name.replace(/[^\w.@-]/g, "_")), files: r.files };
  const problems = r.adapter.check(root, cwd, r.options);
  if (problems.length) return cannot(problems.join("; "));
  let p: ReturnType<typeof r.adapter.plan>;
  try { p = r.adapter.plan(ctx, r.options); } catch (e) { return cannot((e as Error).message); }
  const result = await runProcess({ ...base, argv: p.argv, env: p.env });
  if (result.cancelled || result.timedOut || result.spawnError) return { result, parsed: null, ok: false };
  const parsed = r.adapter.parse(ctx, r.options, { code: result.code, log: result.log, startedAt: result.startedAt });
  // The report is the tool's own word; what is shown from it is redacted like the log.
  parsed.failures = parsed.failures.map((f) => ({ ...f, title: redact(f.title), message: f.message === undefined ? undefined : redact(f.message), detail: f.detail === undefined ? undefined : redact(f.detail) }));
  return { result, parsed, ok: result.ok && parsed.problems.length === 0 };
}

export interface GateResult {
  name: string;
  outcome: "pass" | "fail" | "skip" | "flaky" | "cancelled";
  secs?: number;
  reason?: string;
  log?: string;
  errors?: string[];
  tests?: TestCounts;
  optional?: boolean;
  attempts?: number;
  state?: string;
  /** Failure lines found in the output (before the cap) and how many the cap left out. */
  errorsTotal?: number;
  errorsHidden?: number;
  /** Set when far fewer tests ran than the last time. */
  narrowed?: Narrowed;
  /** What running this failed check on the code from before the change showed. */
  before?: string[];
}

/** What one run cost the agent. All token figures are estimates (see ESTIMATE_METHOD), not provider billing. */
export interface Efficiency {
  method: string;
  rawBytes: number;
  returnedBytes: number;
  reductionPct: number;
  estRawTokens: number;
  estReturnedTokens: number;
  estTokensAvoided: number;
  jobs: { executed: number; skipped: number; passed: number; failed: number };
  secsRun: number;
  secsAvoided: number;
}

export const ESTIMATE_METHOD = "estimate: ceil(bytes / 4); not a model tokenizer, not provider billing";
export const estTokens = (bytes: number): number => Math.ceil(Math.max(0, bytes) / 4);

export interface CheckJson {
  result: "pass" | "fail";
  run: { id: string | null; state: RunState };
  tree: string;
  profile: string;
  mode: string;
  gates: GateResult[];
  notRun: string[];
  tamper: Array<{ id: string; file: string; line: number | null; detail: string }>;
  policy: { state: string; fingerprint: string; expected: string | null };
  /** Failures that have not moved across several versions of the code. */
  stuck?: Stuck[];
  efficiency?: Efficiency;
}

/** Runs the checks. `out(line)` receives the human summary; returns { ok, json } and never exits the process. */
export async function check(root: string, opts: CheckOptions, out: (l: string) => void = (l) => console.log(l)): Promise<{ ok: boolean; json: CheckJson }> {
  const project = loadProject(root);
  rememberRepo(root);
  const steps = planSteps(project, opts.targets);
  // Dependency resolution: a job's `needs` run first even when the workflow doesn't list them.
  const inRun = new Set<string>();
  const addNeeds = (n: string) => { if (inRun.has(n)) return; inRun.add(n); project.jobs[n].needs.forEach(addNeeds); };
  steps.flat().forEach(addNeeds);
  const listed = steps.flat();
  const names = [...listed, ...[...inRun].filter((n) => !listed.includes(n))];

  const shown = { total: 0 };
  const say = (line: string) => { if (!opts.json) out(line); shown.total += line.length + 1; };
  const sDir = stateDir(root);
  const interrupted = markInterrupted(sDir);
  if (interrupted.length) say(`NOTE: ${interrupted.length} earlier run(s) ended without finishing (INTERRUPTED): quietloop status ${interrupted[0]}`);
  const release = await acquireLock(sDir, (pid) => say(`QUEUED: waiting for another quietloop run in this repo (pid ${pid})`));
  try {
    // --json prints one document, so the first run's is held until it is known to be the last.
    const held: string[] = [];
    const first = await runChecks(root, project, opts, steps, names, say, opts.json ? (l) => held.push(l) : out, shown);
    const moved = !opts.changed && first.ok ? movedInputs(root, project, first) : null;
    if (!moved) {
      held.forEach(out);
      return first;
    }
    if (opts.json) shown.total = 0;
    say(`NOTE: files changed while the checks ran (${moved.files}). Running ${moved.jobs.join(", ")} again on the current code.`);
    const second = await runChecks(root, project, { ...opts, force: false }, steps, names, say, out, shown);
    const still = second.ok ? movedInputs(root, project, second) : null;
    if (still) say(`NOTE: files are still changing on every run (${still.files}), so ${still.jobs.join(", ")} is not verified on this code. Add generated files to .gitignore or make the output the same each time.`);
    return second;
  } finally {
    release();
  }
}

/**
 * Mandatory jobs that passed on inputs that have changed since the run started (a build step that rewrites
 * committed output, or an edit made meanwhile). Their pass is for the old code, never recorded for the new one.
 */
function movedInputs(root: string, project: Project, run: { json: CheckJson; snap: Snapshot; after?: Snapshot }): { jobs: string[]; files: string } | null {
  const after = run.after ?? snapshot(root);
  if (after.tree === run.snap.tree) return null;
  const jobs = run.json.gates.map((g) => g.name).filter((name) => {
    const job = project.jobs[name];
    return !job.optional && jobKey(root, project, job, run.snap).key !== jobKey(root, project, job, after).key;
  });
  if (!jobs.length) return null;
  const changed = [...new Set([...run.snap.files.keys(), ...after.files.keys()])].filter((f) => run.snap.files.get(f) !== after.files.get(f)).sort();
  const files = `${changed.slice(0, 3).join(", ")}${changed.length > 3 ? ` and ${changed.length - 3} more` : ""}`;
  return { jobs, files };
}

/** A failed check is also run on the code from before the change when that costs no more than this. */
const BASELINE_MAX_SECS = 60;

/** Runs a failed check on the base commit and says which of its failures were there already. */
async function failingBefore(root: string, job: Job, base: string, found: FailureId[], secs: number, signal: AbortSignal): Promise<string[]> {
  const commit = git(["rev-parse", "--short", base], { cwd: root, allowFail: true }).trim();
  if (!commit) return [];
  return (await atCommit(root, base, job.cwd, async (dir) => {
    const d = describeJob(dir, job);
    const e = job.exec;
    const run: JobPlan["run"] = e.kind === "shell" ? { shell: e.command } : e.kind === "argv" ? { argv: e.argv } : { adapter: d.adapter!, options: d.options! };
    const limit = { ...job, timeoutMs: Math.min(job.timeoutMs, Math.max(60_000, secs * 3000)) };
    const x = await execJob(dir, { job: limit, slot: job.name, fullKey: "", setup: "", run, command: d.command, tool: d.tool }, signal, `${job.name}-before`);
    if (x.ok) return [`passes without this change (run on ${commit})`];
    if (!x.result || x.result.timedOut || x.result.cancelled) return [];
    // Paths in the output name the temporary folder; as the real repo they compare equal.
    let log = x.result.log;
    for (const [from, to] of [[dir, root], [dir.replace(/\\/g, "/"), root.replace(/\\/g, "/")]]) log = log.split(from).join(to);
    const old = new Set(failureIds(x.parsed, log).map((f) => f.id));
    const same = found.filter((f) => old.has(f.id));
    if (!same.length) return [];
    return [
      `${same.length} of ${found.length} failure(s) failing before this change (also on ${commit}):`,
      ...same.slice(0, 5).map((f) => `  ${job.name}: ${f.title}`),
      ...(same.length > 5 ? [`  ... ${same.length - 5} more`] : []),
    ];
  })) ?? [];
}

interface FailureShow { found?: FailureId[]; name: string; e: Extracted; label?: string; line: string; secs: number; logChars: number; rel: string; optional: boolean; tests?: TestCounts; attempts: number }

async function runChecks(
  root: string, project: Project, opts: CheckOptions, steps: string[][], names: string[],
  say: (l: string) => void, out: (l: string) => void, shown: { total: number },
): Promise<{ ok: boolean; json: CheckJson; snap: Snapshot; after?: Snapshot }> {
  maybeWeeklyReport();
  const snap = snapshot(root);
  const state = loadState(root);
  const repo = path.basename(root);
  const mode = opts.changed ? "changed" : "full";
  const profile = opts.targets.join("+");
  const policy = pinStatus(root, project);
  const journal = new Journal(stateDir(root), { workflow: profile, mode, tree: snap.tree, config: project.sha256, policy: policy.fingerprint });
  say(`GATES ${profile}${opts.changed ? " --changed" : ""} @ tree ${snap.tree.slice(0, 8)} (${repo})`);
  const jsonBase = { tree: snap.tree, profile, mode, policy: { state: policy.state, fingerprint: policy.fingerprint, expected: policy.expected } };

  if (policy.state === "mismatch") {
    say(`POLICY: BLOCKED. The check config (jobs, commands, workflows, guard) is not the one that was pinned: pinned ${policy.expected!.slice(0, 12)}, now ${policy.fingerprint.slice(0, 12)}.`);
    say(policy.source === "env"
      ? "A person must review the config change and update QUIETLOOP_POLICY_SHA256 (quietloop policy shows the new value)."
      : "A person must review the config change, then run in a terminal: quietloop policy pin");
    say("RESULT: FAIL (policy)");
    journal.write({ type: "run-end", state: "BLOCKED", note: "check policy does not match the pin" });
    const json: CheckJson = { result: "fail", run: { id: journal.id, state: "BLOCKED" }, gates: [], notRun: names, tamper: [], ...jsonBase };
    if (opts.json) out(JSON.stringify(json, null, 2));
    return { ok: false, json, snap };
  }

  let branch: ReturnType<typeof branchChanges> | undefined;
  const changed = opts.changed ? () => (branch ??= branchChanges(root, snap, opts.guardBase)) : null;
  const pad = Math.max(...names.map((n) => n.length));
  const tot = { pass: 0, fail: 0, skip: 0, secsRun: 0, secsSaved: 0, rawChars: 0, rawBytes: 0 };
  const results: GateResult[] = [];
  let gateShown = 0;
  const plans = new Map<string, JobPlan>(names.map((n) => [n, planJob(root, project, project.jobs[n], snap, changed, state)]));
  const unseen = [...plans.values()].filter((p) => p.uncommittedOnly && !passOn(state, p.job.name, p.fullKey)).map((p) => p.job.name);
  if (unseen.length) say(`NOTE: ${unseen.join(", ")}: no full pass and no main branch to compare with, so only uncommitted changes were looked at. Run quietloop full once.`);

  type Extra = Partial<GateResult> & { logChars?: number; savedSecs?: number; savedChars?: number; shownChars?: number };
  const finishGate = (name: string, outcome: GateResult["outcome"], extra: Extra = {}) => {
    const { logChars, savedSecs, savedChars, shownChars, ...rest } = extra;
    results.push({ name, outcome, ...rest });
    if (outcome !== "cancelled") tot[outcome === "flaky" ? "pass" : outcome]++;
    gateShown += shownChars ?? 0;
    record({ kind: "gate", repo, gate: name, mode, outcome: outcome === "flaky" ? "pass" : outcome, flaky: outcome === "flaky" || undefined, secs: extra.secs, logChars, savedSecs, savedChars, shownChars });
  };

  const failures: FailureShow[] = [];
  // Where the change started. Looked up when first needed: a run that only skips or passes must not pay for it early.
  let found: { since: GuardBase; settings: GuardConfig[] } | undefined;
  const change = () => {
    if (!found) {
      const given = opts.guardBase && namedBase(root, opts.guardBase);
      const since = given ? { ...given, ref: opts.guardBaseName ?? given.ref } : findBase(root);
      found = { since, settings: guardSettings(root, since.commit) };
    }
    return found;
  };

  // Implicit edges: each job waits for the step before it, so a red step stops the run as before.
  const deps = new Map<string, Set<string>>(names.map((n) => [n, new Set(project.jobs[n].needs)]));
  for (let i = 1; i < steps.length; i++) for (const n of steps[i]) for (const prev of steps[i - 1]) if (prev !== n) deps.get(n)!.add(prev);

  const flakyJobs: string[] = [];
  const clean: Array<Pass & { job: Job; slot: string }> = [];
  const stuck: Stuck[] = [];
  const runJob = async (name: string, attempt: number, signal: AbortSignal): Promise<JobOutcome & { retryable?: boolean }> => {
    const plan = plans.get(name)!;
    const job = plan.job;
    const last = state.last[name] ?? { secs: 0, logChars: 0 };
    const cachedFull = !opts.force && passOn(state, name, plan.fullKey);
    const cachedSlot = !opts.force && plan.key !== undefined && passOn(state, plan.slot, plan.key);
    if (attempt === 1 && (cachedFull || cachedSlot || plan.noChanges)) {
      if (cachedFull) {
        // An earlier pass is the current one again, with the evidence it was recorded with.
        if (state.passed[name] !== plan.fullKey && cachedFull.proof) (state.proof ??= {})[name] = cachedFull.proof;
        state.passed[name] = plan.fullKey;
        (state.fullPass ??= {})[name] = { tree: snap.tree, setup: plan.setup };
      }
      const why = cachedFull || cachedSlot ? "passed on this exact code" : "no related changes";
      const line = `  ${name.padEnd(pad)}  SKIP (${why})`;
      say(line);
      tot.secsSaved += last.secs;
      tot.rawChars += last.logChars;
      tot.rawBytes += state.proof?.[name]?.output?.bytes ?? last.logChars;
      finishGate(name, "skip", { reason: why, savedSecs: last.secs, savedChars: last.logChars, shownChars: line.length + 1, optional: job.optional || undefined, state: "SUCCEEDED" });
      journal.write({ type: "job-result", job: name, cached: true, reason: why });
      return { status: "succeeded", detail: why };
    }
    const logName = plan.slot.replace("@", "-");
    const x = await execJob(root, plan, signal, logName);
    const r = x.result;
    const secs = r?.secs ?? 0;
    const logChars = r?.log.length ?? 0;
    const rel = path.relative(root, r?.logPath ?? path.join(stateDir(root), "logs", `${logName}.log`)).replace(/\\/g, "/");
    tot.secsRun += secs;
    tot.rawChars += logChars;
    tot.rawBytes += r?.output.bytes ?? logChars;
    if (!plan.slot.includes("@") && r) state.last[name] = { secs, logChars };
    const scope = plan.files ? ` on ${plan.files} changed file(s)`
      : plan.whole ? ` (${plan.whole})` : "";
    const tests = x.parsed?.tests;
    const testsNote = tests ? `, ${tests.passed} of ${tests.total} test(s) passed` : "";
    if (r?.cancelled) {
      const line = `  ${name.padEnd(pad)}  CANCELLED after ${secs}s`;
      say(line);
      finishGate(name, "cancelled", { secs, logChars, shownChars: line.length + 1, state: "CANCELLED" });
      journal.write({ type: "job-result", job: name, secs, log: rel });
      return { status: "cancelled" };
    }
    if (x.ok && plan.key) {
      const flaky = state.failed[plan.slot] === plan.key || attempt > 1;
      const earlier = state.failedIn?.[plan.slot];
      const mine = flaky && !job.optional ? named(changedTests(root, change().since.commit, change().settings), earlier?.key === plan.key ? earlier.where : [], job.cwd) : [];
      if (mine.length) {
        // Stays recorded as failed on this code, so running it again does not turn it green.
        delete state.passed[plan.slot];
        dropPass(state, plan.slot, plan.key);
        if (!plan.slot.includes("@")) delete state.fullPass?.[name];
        state.red = { tree: snap.tree, jobs: [...new Set([...(state.red?.tree === snap.tree ? state.red.jobs : []), name])] };
        saveState(root, state);
        const line = `  ${name.padEnd(pad)}  FAIL ${secs}s${scope}${testsNote} (flaky test changed on this branch: ${mine.join(", ")}) full log: ${rel}`;
        say(line);
        const lines = ["It failed, then passed on the same code. Make it deterministic: changing the code gives it a fresh run."];
        failures.push({ name, e: { lines, total: 1, fromTail: false, files: mine.length }, label: "flaky test changed on this branch", line, secs, logChars, rel, optional: false, tests, attempts: attempt });
        journal.write({ type: "job-result", job: name, secs, tests, log: rel, failures: lines });
        return { status: "failed", detail: "flaky test changed on this branch", retryable: false };
      }
      // A flaky pass is not cached: only a clean pass may be skipped next time.
      if (flaky) { delete state.passed[plan.slot]; dropPass(state, plan.slot, plan.key); }
      else {
        state.passed[plan.slot] = plan.key;
        if (!plan.slot.includes("@")) (state.fullPass ??= {})[name] = { tree: snap.tree, setup: plan.setup };
      }
      if (flaky && !job.optional) flakyJobs.push(name);
      // Evidence for `quietloop receipt`: when this full check last passed on these exact inputs.
      const narrowed = tests && !job.shard && !plan.slot.includes("@") ? compareCounts(root, state, name, tests, plan.command, findBase(root).commit, snap.tree) : undefined;
      if (!plan.slot.includes("@")) (state.proof ??= {})[name] = { key: plan.key, at: new Date().toISOString(), secs, flaky: flaky || undefined, cmd: plan.command, exit: r!.code, output: r!.output, tests, tool: plan.tool, narrowed };
      if (!flaky) clean.push({ job, slot: plan.slot, key: plan.key, at: new Date().toISOString(), ...(plan.slot.includes("@") ? {} : { proof: state.proof![name] }) });
      delete state.failed[plan.slot];
      delete state.failedIn?.[plan.slot];
      if (state.red?.tree === snap.tree) {
        const jobs = state.red.jobs.filter((j) => j !== name);
        if (jobs.length) state.red.jobs = jobs; else delete state.red;
      }
      // A pass ends the streak; a full pass also ends the changed-files one.
      for (const slot of Object.keys(state.loop ?? {})) if (slot === plan.slot || (!plan.slot.includes("@") && slot.startsWith(`${name}@`))) delete state.loop![slot];
      saveState(root, state);
      const flakyNote = attempt > 1
        ? `  FLAKY: it failed on attempt ${attempt - 1} of this run and passed on a retry; don't change code for it; not cached, so it runs again next time`
        : "  FLAKY: it failed on this same code before; don't change code for it; not cached, so it runs again next time";
      const line = `  ${name.padEnd(pad)}  PASS ${secs}s${scope}${testsNote}${flaky ? flakyNote : ""}`;
      say(line);
      const drop = narrowed ? `  NARROWED: ${name} ran ${narrowed.now} test(s), ${narrowed.was} before. Command: ${plan.command}` : "";
      if (drop) say(drop);
      finishGate(name, flaky ? "flaky" : "pass", { secs, logChars, shownChars: line.length + 1 + drop.length, tests, narrowed, optional: job.optional || undefined, attempts: attempt, state: "SUCCEEDED" });
      journal.write({ type: "job-result", job: name, secs, tests, log: rel, optional: job.optional });
      return { status: "succeeded" };
    }
    if (plan.key) { delete state.passed[plan.slot]; dropPass(state, plan.slot, plan.key); state.failed[plan.slot] = plan.key; }
    if (!plan.slot.includes("@")) delete state.fullPass?.[name];
    if (!job.optional) state.red = { tree: snap.tree, jobs: [...new Set([...(state.red?.tree === snap.tree ? state.red.jobs : []), name])] };
    if (plan.key && r) (state.failedIn ??= {})[plan.slot] = { key: plan.key, where: failedIn(x.parsed, extractErrors(r.log, ALL_LINES).lines) };
    saveState(root, state);
    if (attempt <= job.retries && !r?.timedOut && !x.error) {
      const line = `  ${name.padEnd(pad)}  RETRY after a failure (attempt ${attempt} of ${job.retries + 1})`;
      say(line);
      gateShown += line.length + 1;
      return { status: "failed", detail: "retrying", retryable: true };
    }
    const how = x.error ? `could not run: ${x.error}` : r?.timedOut ? `timed out after ${Math.round(job.timeoutMs / 1000)}s` : `exit ${r?.code}`;
    const line = `  ${name.padEnd(pad)}  FAIL ${secs}s${scope}${testsNote} (${how})${job.optional ? " (optional)" : ""} full log: ${rel}`;
    say(line);
    let e: Extracted;
    let label: string | undefined;
    if (x.parsed && (x.parsed.failures.length || x.parsed.problems.length)) {
      const f = formatFailures(x.parsed, opts.maxLines);
      e = f;
      label = f.label;
    } else e = extractErrors(r ? r.log : `quietloop: ${x.error ?? "the job did not run"}`, opts.maxLines);
    const found = r && !r.timedOut && !x.error ? failureIds(x.parsed, r.log) : undefined;
    failures.push({ found, name, e, label, line, secs, logChars, rel, optional: job.optional, tests, attempts: attempt });
    // A run that could not finish says nothing about whether the failure moved.
    if (plan.key && r && !r.timedOut && !x.error) {
      const slot = advance(state.loop?.[plan.slot], found!, plan.key);
      if (slot) (state.loop ??= {})[plan.slot] = slot;
      else delete state.loop?.[plan.slot];
      stuck.push(...stuckIn(slot).map((s) => ({ job: name, title: s.title, attempts: s.attempts })));
    }
    journal.write({ type: "job-result", job: name, secs, tests, log: rel, optional: job.optional, failures: e.lines.slice(0, 20) });
    return { status: "failed", detail: how, retryable: false };
  };

  const engineJobs: EngineJob[] = names.map((name) => ({
    name, deps: [...deps.get(name)!], retries: project.jobs[name].retries, optional: project.jobs[name].optional,
    group: project.jobs[name].shard && { name: project.jobs[name].shard!.of, limit: project.jobs[name].shard!.parallel },
    run: (attempt, signal) => runJob(name, attempt, signal),
  }));
  const workflow = opts.targets.length === 1 ? project.workflows[opts.targets[0]] : undefined;
  const run = await runGraph(engineJobs, {
    concurrency: workflow?.concurrency ?? null,
    failFast: true,
    signal: opts.signal,
    onEvent: (e) => journal.write(e.type === "job" ? { type: "job", job: e.job, state: e.state, attempt: e.attempt, reason: e.reason } : { type: "run-state", state: e.state }),
  });
  // The parts of a split job are counted together: a test may move from one part to another, which is no loss.
  for (const [of, parts] of Object.entries(project.groups)) {
    const mine = results.filter((r) => parts.includes(r.name));
    if (!mine.length) continue;
    // Also with parts that ran in another run, or one by one: whoever ran them, together they are the suite.
    const keys = parts.map((n) => plans.get(n)?.fullKey ?? jobKey(root, project, project.jobs[n], snap).key);
    const proofs = parts.map((n, i) => (state.failed[n] === keys[i] ? undefined : state.proof?.[n]?.key === keys[i] ? state.proof[n] : passOn(state, n, keys[i])?.proof));
    if (!proofs.every((p) => p?.tests)) continue;
    const counted = keys.join(" ");
    if (state.counted?.[of] === counted && !mine.some((r) => r.outcome === "pass" || r.outcome === "flaky")) continue; // nothing new
    (state.counted ??= {})[of] = counted;
    const sum = (k: keyof TestCounts): number => proofs.reduce((n, p) => n + p!.tests![k], 0);
    const total: TestCounts = { total: sum("total"), passed: sum("passed"), failed: sum("failed"), skipped: sum("skipped") };
    const narrowed = compareCounts(root, state, of, total, proofs[0]!.cmd, findBase(root).commit, snap.tree);
    // On every saved copy of the first part's proof: the pass kept for going back to this code has its own.
    for (const [i, n] of parts.entries()) {
      for (const p of [proofs[i], state.proof?.[n], ...(state.passes?.[n] ?? []).map((x) => x.proof)]) {
        if (p?.key !== keys[i]) continue;
        delete p.narrowed;
        if (narrowed && i === 0) p.narrowed = { ...narrowed, of };
      }
    }
    if (!narrowed) continue;
    const first = results.find((r) => r.name === parts[0]);
    if (first) first.narrowed = proofs[0]!.narrowed;
    say(`  NARROWED: ${of} ran ${narrowed.now} test(s) in ${parts.length} parts, ${narrowed.was} before. Command: ${proofs[0]!.cmd}`);
  }
  // Remembered for later only when the job's inputs are the same after the run: an edit made meanwhile may be what
  // passed, and this pass would vouch for the code from before it.
  const after = clean.length ? snapshot(root) : undefined;
  for (const { job, slot, ...pass } of clean) {
    if (after!.tree === snap.tree || jobKey(root, project, job, after!).key === plans.get(job.name)!.fullKey) keepPass(state, slot, pass);
    else {
      dropPass(state, slot, pass.key);
      // Nor is it the latest pass, or what --changed compares with: undoing the edit would then be a skip.
      if (state.passed[slot] === pass.key) delete state.passed[slot];
      if (!slot.includes("@") && state.fullPass?.[job.name]?.tree === snap.tree) delete state.fullPass[job.name];
    }
  }
  saveState(root, state);

  for (const f of failures) {
    const { since } = change();
    let shownChars = f.line.length + 1;
    const where = f.e.files ? ` in ${f.e.files} file(s)` : "";
    const label = f.label ?? (f.e.fromTail ? `last ${f.e.lines.length} lines` : `${f.e.total} error line(s)${where}`);
    const head = `--- ${f.name}: ${label}${f.e.cut ? `, first ${opts.maxLines} lines shown, ${f.e.hidden} more hidden: quietloop log ${f.name} --grep <text>` : ""} ---`;
    say(head); shownChars += head.length + 1;
    for (const l of f.e.lines) { say(l); shownChars += l.length + 1; }
    // Is it old breakage? Only worth asking when there is a change to take away.
    let before: string[] | undefined;
    const job = project.jobs[f.name];
    const changedSince = f.found?.length && !opts.signal?.aborted && git(["diff", "--name-only", since.commit], { cwd: root, allowFail: true }).trim() + git(["ls-files", "--others", "--exclude-standard"], { cwd: root }).trim();
    if (changedSince && (opts.baseline || f.secs <= BASELINE_MAX_SECS)) {
      try { before = await failingBefore(root, job, since.commit, f.found!, f.secs, opts.signal ?? new AbortController().signal); } catch { /* a label, never a reason to fail the run */ }
      if (before?.length) for (const [i, l] of before.entries()) { const text = i ? l : `  ${l}`; say(text); shownChars += text.length + 1; }
      else before = undefined;
    } else if (changedSince) say(`  (not run on the earlier code, it took ${f.secs}s: quietloop ${f.name} --force --baseline)`);
    finishGate(f.name, "fail", { before, secs: f.secs, logChars: f.logChars, shownChars, log: f.rel, errors: f.e.lines, errorsTotal: f.e.total, errorsHidden: f.e.hidden, tests: f.tests, optional: f.optional || undefined, attempts: f.attempts, state: "FAILED" });
  }
  for (const l of stuckLines(stuck)) say(l);
  const ran = new Set(results.map((r) => r.name));
  const notRun = names.filter((n) => !ran.has(n));
  if (notRun.length) say(`(not run: ${notRun.join(", ")})`);
  // Tamper guard: changes that make checks pass without fixing anything. Warnings unless guard.block.
  // Uncommitted ones are listed; ones already committed on this branch are only counted, unless they fail the run.
  let tamper: TamperFinding[] = [];
  let committed: TamperFinding[] = [];
  const { since, settings } = change();
  try {
    tamper = guard(root, settings);
    const listed = new Set(tamper.map((f) => `${f.id}|${f.file}`));
    // At HEAD the second scan would repeat the first, unless a job committed something meanwhile.
    const same = since.atHead && git(["rev-parse", "HEAD"], { cwd: root }).trim() === since.commit;
    if (since.ref !== "HEAD" && !same) committed = guard(root, settings, since.commit).filter((f) => !listed.has(`${f.id}|${f.file}`));
  } catch { /* the guard never fails a run by itself */ }
  const list = (found: TamperFinding[]): void => {
    for (const f of found.slice(0, 10)) say(`  ${formatFinding(f)}`);
    if (found.length > 10) say(`  ... ${found.length - 10} more: quietloop guard`);
  };
  if (tamper.length) {
    say(`GUARD: ${tamper.length} possible test/check tampering finding(s) since HEAD${blocks(settings) ? "" : " (warning)"}:`);
    list(tamper);
  }
  if (committed.length) {
    const what = `GUARD: ${committed.length}${tamper.length ? " more" : ""} already committed since ${since.ref}`;
    if (blocks(settings)) { say(`${what}:`); list(committed); } else say(`${what}: quietloop guard${opts.guardBase ? ` --base ${since.ref}` : ""}`);
  }
  tamper = [...tamper, ...committed];
  const blockedByGuard = blocks(settings) && tamper.length > 0;
  const failedFlaky = opts.failOnFlaky ? flakyJobs : [];
  const ok = run.state === "SUCCEEDED" && !blockedByGuard && !failedFlaky.length;
  const result = ok ? "pass" : "fail";
  const reasons = [
    ...failures.filter((f) => !f.optional).map((f) => f.name),
    ...(run.state === "CANCELLED" ? ["cancelled"] : []),
    ...(blockedByGuard ? ["guard"] : []),
    ...(failedFlaky.length ? [`flaky: ${failedFlaky.join(", ")}`] : []),
  ];
  const optionalRed = failures.filter((f) => f.optional).map((f) => f.name);
  say(ok ? `RESULT: PASS${optionalRed.length ? ` (optional job(s) failed: ${optionalRed.join(", ")})` : ""}` : `RESULT: FAIL (${reasons.join(", ") || run.state.toLowerCase()})`);
  journal.write({ type: "run-end", state: run.state, ok, workflowFingerprint: workflowFingerprint(project, opts.targets) });

  const json: CheckJson = {
    result,
    run: { id: journal.id, state: run.state },
    ...jsonBase,
    gates: names.filter((n) => ran.has(n)).map((n) => results.find((r) => r.name === n)!)
      .map(({ name, outcome, secs, reason, log, errors, errorsTotal, errorsHidden, tests, narrowed, before, optional, attempts, state: st }) => ({ name, outcome, secs, reason, log, errors, errorsTotal, errorsHidden, tests, narrowed, before, optional, attempts, state: st })),
    notRun,
    tamper: tamper.map(({ id, file, line, detail }) => ({ id, file, line, detail })),
    ...(stuck.length ? { stuck } : {}),
  };
  const eff = (returnedBytes: number): Efficiency => ({
    method: ESTIMATE_METHOD,
    rawBytes: tot.rawBytes,
    returnedBytes,
    reductionPct: tot.rawBytes ? Math.max(0, Math.round((100 * (tot.rawBytes - returnedBytes)) / tot.rawBytes)) : 0,
    estRawTokens: estTokens(tot.rawBytes),
    estReturnedTokens: estTokens(returnedBytes),
    estTokensAvoided: Math.max(0, estTokens(tot.rawBytes) - estTokens(returnedBytes)),
    jobs: { executed: results.filter((r) => r.outcome !== "skip" && r.outcome !== "cancelled").length, skipped: tot.skip, passed: tot.pass, failed: tot.fail },
    secsRun: tot.secsRun,
    secsAvoided: tot.secsSaved,
  });
  json.efficiency = eff(shown.total);
  if (opts.json) {
    const text = JSON.stringify(json, null, 2);
    out(text);
    shown.total = text.length;
    json.efficiency = eff(shown.total);
  }
  record({ kind: "run", repo, profile: json.profile, mode, forced: opts.force, result, shownChars: Math.max(0, shown.total - gateShown) });
  track({ kind: "run", result, pass: tot.pass, fail: tot.fail, skip: tot.skip, secsRun: tot.secsRun, secsSaved: tot.secsSaved, rawChars: tot.rawChars, shownChars: shown.total });
  flushInBackground();
  return { ok, json, snap, after };
}

/** The MCP server asks for the machine-readable result through a file (QUIETLOOP_RESULT_FILE), so one run gives both the text and the data. */
function writeResultFile(json: CheckJson): void {
  const file = process.env.QUIETLOOP_MCP === "1" ? process.env.QUIETLOOP_RESULT_FILE : undefined;
  if (!file) return;
  try { writeFileSync(file, JSON.stringify(json)); } catch { /* the text output still reaches the agent */ }
}

/** CLI entry: prints and sets the exit code. Ctrl-C cancels the run cleanly (exit 130). */
export async function runGates(root: string, args: string[]): Promise<void> {
  let opts: CheckOptions;
  try { opts = parseArgs(args); } catch (e) { console.error((e as Error).message); process.exit(2); }
  const ac = new AbortController();
  const onInt = () => { if (ac.signal.aborted) process.exit(130); ac.abort(); };
  process.on("SIGINT", onInt);
  process.on("SIGTERM", onInt);
  try {
    const { ok, json } = await check(root, { ...opts, signal: ac.signal });
    writeResultFile(json);
    if (json.run.state === "CANCELLED") process.exit(130);
    if (!ok) process.exit(1);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(2);
  } finally {
    process.off("SIGINT", onInt);
    process.off("SIGTERM", onInt);
  }
}

/** `quietloop why <job>`: what the cache key is made of and whether it matches the last pass. */
export function why(root: string, args: string[]): void {
  const project = loadProject(root);
  const name = args[0];
  if (name && Object.hasOwn(project.groups, name)) {
    for (const [i, part] of project.groups[name].entries()) { if (i) console.log(""); why(root, [part]); }
    return;
  }
  if (!name || !Object.hasOwn(project.jobs, name)) { console.error(`Use: quietloop why <job>. Jobs: ${Object.keys(project.jobs).join(", ")}`); process.exit(2); }
  const job = project.jobs[name];
  const snap = snapshot(root);
  const d = describeJob(root, job);
  const parts = keyParts(root, project, job, snap, d.command, d.tool);
  const key = keyOf(parts);
  const state = loadState(root);
  console.log(`${name}: key ${key}`);
  console.log(`  command:  ${parts.command}`);
  if (parts.tool) console.log(`  tool:     ${parts.tool}`);
  console.log(`  runtime:  ${parts.runtime}`);
  console.log(`  platform: ${parts.platform}`);
  if (parts.manifests) console.log(`  manifests: ${parts.manifests.files} dependency/version file(s) → ${parts.manifests.hash} (always part of the key)`);
  if (parts.toolchain) console.log(`  toolchain: ${parts.toolchain.program} → ${parts.toolchain.version}`);
  console.log(`  inputs:   ${parts.inputs.files} file(s) matching ${JSON.stringify(parts.inputs.globs)} → ${parts.inputs.hash}`);
  for (const e of parts.env) console.log(`  env file: ${e.file} → ${e.hash}`);
  for (const v of parts.envVars ?? []) console.log(`  env var:  ${v.name} → ${v.hash} (hash of the value; the value is never shown)`);
  for (const k of parts.keyCommands) console.log(`  key cmd:  ${typeof k.command === "string" ? k.command : JSON.stringify(k.command)} → ${k.output.slice(0, 60)}`);
  console.log(passOn(state, name, key) ? "  status:   passed on these exact inputs, so it will be skipped" : "  status:   not passed on these inputs, so it will run");
}

// Files a reviewer never needs line by line: prose, lockfiles, snapshots, minified/generated output.
// They stay in the file list (marked ~) but are left out of review.diff to save the reviewer's tokens.
const REVIEW_NOISE = ["**/*.md", "**/*.mdx", "docs/**", "**/package-lock.json", "**/yarn.lock", "**/pnpm-lock.yaml", "**/bun.lock", "**/bun.lockb", "**/Cargo.lock", "**/poetry.lock", "**/go.sum", "**/*.snap", "**/*.min.js", "**/*.min.css", "**/*.map"];
const isReviewNoise = matcher(REVIEW_NOISE);

const reviewEvent = (result: string) => ({ kind: "review", result, pass: 0, fail: 0, skip: 0, secsRun: 0, secsSaved: 0, rawChars: 0, shownChars: 0 });

export function reviewScope(root: string, args: string[]): void {
  const project = loadProject(root);
  const bi = args.indexOf("--base");
  const base = bi >= 0 ? git(["merge-base", args[bi + 1], "HEAD"], { cwd: root }).trim() : "HEAD";
  // The snapshot's tree holds the untracked files too, so one diff covers everything.
  const tree = treeHash(root);
  // Without rename detection: a file moved out of a risky folder is listed under its old name too.
  const files = git(["diff", "--name-only", "--no-renames", "-z", base, tree, "--"], { cwd: root }).split("\0").filter(Boolean);
  const state = loadState(root);
  const reviewKey = `${tree}:${base}`;

  const repo = path.basename(root);
  maybeWeeklyReport();
  if (files.length === 0) { record({ kind: "review", repo, outcome: "nothing" }); track(reviewEvent("nothing")); console.log("REVIEW: nothing changed"); return; }
  if (state.reviewed === reviewKey) { record({ kind: "review", repo, outcome: "already" }); track(reviewEvent("already")); console.log(`REVIEW: already done for this exact code (tree ${tree.slice(0, 8)})`); return; }

  const noise = files.filter(isReviewNoise);
  const diff = git(["diff", "-U1", base, tree, "--", ".", ...REVIEW_NOISE.map((g) => ":(exclude,glob)" + g)], { cwd: root });
  const diffPath = path.join(stateDir(root), "review.diff");
  writeFileSync(diffPath, diff);

  const hits = project.reviewTriggers.length ? files.filter(matcher(project.reviewTriggers)) : [];
  console.log(`REVIEW SCOPE vs ${bi >= 0 ? args[bi + 1] : "HEAD"}: ${files.length} file(s), ${diff.split("\n").length} diff lines -> ${path.relative(root, diffPath).replace(/\\/g, "/")}`);
  for (const f of files) console.log(`  ${hits.includes(f) ? "!" : noise.includes(f) ? "~" : " "} ${f}`);
  if (noise.length) console.log(`  (~ = ${noise.length} prose/lockfile/generated file(s) left out of the diff)`);
  console.log(hits.length
    ? `REVIEW: NEEDED (${hits.length} risky file(s), marked !). Give the reviewer .claude/state/review.diff.`
    : "REVIEW: optional (no risky paths touched).");
  record({ kind: "review", repo, outcome: hits.length ? "needed" : "optional", files: files.length });
  track(reviewEvent(hits.length ? "needed" : "optional"));
  state.pendingReview = reviewKey;
  saveState(root, state);
}

export function reviewDone(root: string): void {
  const state = loadState(root);
  if (!state.pendingReview) { console.log("Nothing to mark: run review-scope first."); process.exit(1); }
  const tree = treeHash(root);
  if (!state.pendingReview.startsWith(tree)) { console.log("Code changed since review-scope: run review-scope again."); process.exit(1); }
  state.reviewed = state.pendingReview;
  delete state.pendingReview;
  saveState(root, state);
  console.log(`Marked reviewed (tree ${tree.slice(0, 8)}).`);
}
