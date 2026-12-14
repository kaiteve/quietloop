// CI log text → distinct failures. Pure functions, no AI: clean the log, keep the failed steps, find failure
// entries with their line numbers, and merge equal ones across jobs. See docs/design/ci-digest.md.
import { createHash } from "node:crypto";
import { cleanText } from "./display.js";
import { redact, secretValues } from "./exec.js";
import { ERROR_PATTERNS, NOISE } from "./patterns.js";

export interface Step { name: string; start: number; lines: string[]; failed: boolean }
export interface Found { line: number; title: string; message: string[]; fromTail: boolean }
export interface JobLog { id: string; name: string; lines: string[] }
export interface Entry {
  signature: string;
  count: number;
  title: string;
  titles: string[];
  message: string[];
  step: string;
  fromTail: boolean;
  jobs: Array<{ id: string; name: string; line: number }>;
}

const TAIL = 25;
const SCAN_CHARS = 2000;
const SHOW_CHARS = 300;
const PEM = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g;
// `gh run view --log` puts "job<TAB>step<TAB>" in front of the timestamp.
const PREFIX = /^﻿?(?:[^\t\n]*\t[^\t\n]*\t﻿?(?=\d{4}-))?(?:\d{4}-\d\d-\d\dT[\d:.]+Z )?/;
const EXIT = /^##\[error\]Process completed with exit code/;
// Passing results and summaries: their test names may well contain FAIL or Error.
const PASS = /^\s*(?:ok \d+\b|[✔✓]|# (?:Subtest|tests|suites|pass|fail|cancelled|skipped|todo|duration_ms)\b)/;
const TAP = /^\s*not ok \d+(?: - (.*))?$/;
// A test name on its own line, with the error below it (Jest "● name", node "✖ name", Vitest "FAIL file > name").
const HEADER = /^(\s*)(●|✖|FAIL(?=\s.* > ))\s+(.*\S)\s*$/;
// Lines that only say something failed. Kept when nothing better is in the step.
const SUMMARY = /^(?:\s*✖ failing tests:|\s*✖ \d+ problems?\b|RESULT: FAIL\b|\s*\S+\s+FAIL\s+\d+(?:\.\d+)?s\b)/;
const DURATION = /\s*\(\d+(?:\.\d+)?\s?m?s\)$/;
const NPM = /^npm (?:error|ERR!) ?(.*)$/;
const FRAME = /^\s+at\s/;

/** Same number of lines as the job log, without BOM, timestamps, terminal codes or secrets. */
export function prepare(raw: string): string[] {
  const bare = raw.split("\n").map((l) => l.replace(PREFIX, "")).join("\n");
  const safe = cleanText(bare).text.replace(PEM, (m) => m.split("\n").map(() => "[REDACTED]").join("\n"));
  return redact(safe, secretValues()).split("\n");
}

/** Splits at "##[group]Run ...". The echoed command block is blanked: it is what ran, not what happened. */
export function splitSteps(lines: string[]): Step[] {
  const steps: Step[] = [];
  let step: Step = { name: "", start: 1, lines: [], failed: false };
  let echo = false;
  const next = (name: string, start: number) => {
    if (step.lines.length) steps.push(step);
    step = { name, start, lines: [], failed: false };
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("##[group]Run ")) { next(line.slice("##[group]".length, SHOW_CHARS), i + 1); echo = true; }
    step.lines.push(echo ? "" : line);
    if (echo && line.startsWith("##[endgroup]")) echo = false;
    if (line.startsWith("##[error]")) step.failed = true;
    if (EXIT.test(line)) { next("", i + 2); echo = false; }
  }
  if (step.lines.length) steps.push(step);
  return steps;
}

const cut = (s: string) => (s.length > SHOW_CHARS ? `${s.slice(0, SHOW_CHARS)} …` : s);

/** The YAML block under a TAP "not ok": its error text, and where the block ends. */
function tapBlock(lines: string[], i: number): { message: string[]; parent: boolean; end: number } {
  const none = { message: [], parent: false, end: i };
  if (!/^\s*---\s*$/.test(lines[i + 1] ?? "")) return none;
  const message: string[] = [];
  let parent = false;
  let indent = -1;
  let k = i + 2;
  for (; k < lines.length && k < i + 300 && !/^\s*\.\.\.\s*$/.test(lines[k]); k++) {
    const l = lines[k].slice(0, SCAN_CHARS);
    const at = l.length - l.trimStart().length;
    if (indent >= 0 && l.trim() && at <= indent) indent = -1;
    if (indent >= 0) { if (l.trim() && message.length < 6) message.push(cut(l.trim())); continue; }
    const m = /^\s*error:\s*(.*)$/.exec(l);
    if (m) { if (/^[|>]/.test(m[1])) indent = at; else if (m[1]) message.push(cut(m[1].replace(/^'|'$/g, ""))); }
    if (/failureType:\s*'?subtestsFailed/.test(l)) parent = true;
  }
  return { message, parent, end: k };
}

/** The error under a test name: an indented block that may hold blank lines (Vitest instead ends at the first one). */
function headerBlock(lines: string[], i: number, indent: number, flush: boolean): { message: string[]; end: number } {
  const message: string[] = [];
  let end = i;
  for (let k = i + 1; k < lines.length && k < i + 60 && message.length < 6; k++) {
    const l = lines[k].slice(0, SCAN_CHARS);
    if (!l.trim()) { if (flush && message.length) break; continue; }
    if (FRAME.test(l) || PASS.test(l) || HEADER.test(l) || (!flush && l.length - l.trimStart().length <= indent)) break;
    message.push(cut(l.trim()));
    end = k;
  }
  return { message, end };
}

/** ESLint prints the file once above its "line:col error" rows; a row alone does not say where it is. */
function eslintFile(lines: string[], i: number): string {
  for (let k = i - 1; k >= 0 && k >= i - 500 && lines[k].trim(); k--) {
    const l = lines[k].slice(0, SCAN_CHARS).trim();
    if (ERROR_PATTERNS[2].test(l)) return `${l.replace(/\\/g, "/").replace(/^.*\/(?:work|a)\/[^/]+\/[^/]+\//, "")}:`;
  }
  return "";
}

export function findFailures(step: Step): Found[] {
  const found: Found[] = [];
  const { lines } = step;
  const weak = new Set<number>();
  const add = (i: number, title: string, message: string[] = []) => found.push({ line: step.start + i, title: cut(title.trim()), message, fromTail: false });
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].length > SCAN_CHARS ? lines[i].slice(0, SCAN_CHARS) : lines[i];
    if (!line.trim() || PASS.test(line) || NOISE.some((n) => n.test(line))) continue;
    if (line.startsWith("##[")) {
      if (line.startsWith("##[error]") && !EXIT.test(line)) add(i, line.slice("##[error]".length));
      continue;
    }
    const tap = TAP.exec(line);
    if (tap) {
      if (/# (?:SKIP|TODO)\b/i.test(line)) continue;
      const block = tapBlock(lines, i);
      if (!block.parent) add(i, tap[1] ?? line, block.message);
      i = block.end;
      continue;
    }
    if (SUMMARY.test(line)) { weak.add(found.length); add(i, line); continue; }
    const header = HEADER.exec(line);
    if (header) {
      if (header[3] === "Console") continue; // Jest's captured console output
      const block = headerBlock(lines, i, header[1].length, header[2] === "FAIL");
      add(i, header[3].replace(DURATION, ""), block.message);
      i = block.end;
      continue;
    }
    if (NPM.test(line)) {
      const body: string[] = [];
      let k = i;
      for (let m: RegExpExecArray | null; k < lines.length && (m = NPM.exec(lines[k])); k++) {
        if (m[1].trim() && !/complete log of this run/i.test(m[1]) && body.length < 6) body.push(cut(m[1].trim()));
      }
      add(i, "npm error", body);
      i = k - 1;
      continue;
    }
    // Pattern 2 is eslint's file header line, which names a file rather than a failure.
    if (ERROR_PATTERNS.some((p, idx) => idx !== 2 && p.test(line))) add(i, ERROR_PATTERNS[1].test(line) ? `${eslintFile(lines, i)}${line.trim()}` : line);
  }
  // A test named twice (once in the running list, once with its error) is one failure.
  const detailed = new Set(found.filter((f) => f.message.length).map((f) => f.title));
  const real = found.filter((f, n) => !weak.has(n) && (f.message.length || !detailed.has(f.title)));
  return real.length ? real : found;
}

function tailOf(step: Step): Found | null {
  const rows = step.lines.flatMap((l, i) => (l.trim() && !l.startsWith("##[") ? [{ l: cut(l), line: step.start + i }] : [])).slice(-TAIL);
  return rows.length ? { line: rows[0].line, title: "no known failure pattern; last lines of the step", message: rows.map((r) => r.l), fromTail: true } : null;
}

/** Equal for the same failure on another runner or a later attempt; different when a value changes. */
export function signatureOf(title: string, message: string[]): string {
  const text = (message.length ? message.join("\n") : title)
    .replace(/^\s*(?:AssertionError|Error)(?: \[\w+\])?:\s*/, "")
    .replace(/\\/g, "/")
    .replace(/(?:file:\/\/)?\/(?:home|Users)\/runner\/work\/[^/\s]+\/[^/\s]+\//g, "")
    .replace(/(?:file:\/\/\/)?[A-Za-z]:\/a\/[^/\s]+\/[^/\s]+\//g, "")
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z?/g, "<date>")
    .replace(/\b\d+(?:\.\d+)?\s?(?:ms|s)\b/g, "<time>")
    .replace(/\b0x[0-9a-f]+\b/gi, "<addr>")
    .replace(/[ \t]+/g, " ")
    .trim();
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}

/** A one-line mention ("AssertionError: x") joins the detailed failure that starts with it, if only one does. */
function mergeBare(entries: Map<string, Entry>): void {
  for (const bare of [...entries.values()].filter((e) => !e.message.length)) {
    const full = [...entries.values()].filter((e) => e !== bare && e.message.length && signatureOf("", [e.message[0]]) === bare.signature);
    if (full.length !== 1) continue;
    full[0].count += bare.count;
    for (const j of bare.jobs) if (!full[0].jobs.some((x) => x.id === j.id)) full[0].jobs.push(j);
    entries.delete(bare.signature);
  }
}

export function digestJobs(jobs: JobLog[]): Entry[] {
  const entries = new Map<string, Entry>();
  for (const job of jobs) {
    const steps = splitSteps(job.lines);
    const failed = steps.filter((s) => s.failed);
    let hits = (failed.length ? failed : steps).flatMap((s) => {
      const found = findFailures(s);
      const tail = !found.length && failed.length ? tailOf(s) : null;
      return (tail ? [tail] : found).map((f) => ({ f, step: s.name }));
    });
    if (!hits.length) {
      const whole = tailOf({ name: "", start: 1, lines: job.lines, failed: false });
      hits = whole ? [{ f: whole, step: "" }] : [];
    }
    for (const { f, step } of hits) {
      const signature = signatureOf(f.title, f.message);
      let e = entries.get(signature);
      if (!e) entries.set(signature, (e = { signature, count: 0, title: f.title, titles: [], message: f.message, step, fromTail: f.fromTail, jobs: [] }));
      else if (!e.message.length && f.message.length) Object.assign(e, { title: f.title, titles: [], message: f.message, step });
      e.count++;
      if (!e.titles.includes(f.title)) e.titles.push(f.title);
      if (!e.jobs.some((j) => j.id === job.id)) e.jobs.push({ id: job.id, name: job.name, line: f.line });
    }
  }
  mergeBare(entries);
  return [...entries.values()].sort((a, b) => b.jobs.length - a.jobs.length || b.count - a.count);
}
