// quietloop 0.24.0: built from src/ by scripts/build.mjs. Do not edit; edit src/ and run npm run build.
import { createRequire as __qlCreateRequire } from "node:module";
const require = __qlCreateRequire(import.meta.url);
import {
  ERROR_PATTERNS,
  NOISE
} from "./chunk-FEVYQNFY.js";
import {
  cleanText
} from "./chunk-HZX7HK4J.js";
import {
  redact,
  secretValues
} from "./chunk-OAWGDWU3.js";

// src/digest-extract.ts
import { createHash } from "node:crypto";
var TAIL = 25;
var SCAN_CHARS = 2e3;
var SHOW_CHARS = 300;
var PEM = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g;
var PREFIX = /^﻿?(?:[^\t\n]*\t[^\t\n]*\t﻿?(?=\d{4}-))?(?:\d{4}-\d\d-\d\dT[\d:.]+Z )?/;
var EXIT = /^##\[error\]Process completed with exit code/;
var PASS = /^\s*(?:ok \d+\b|[✔✓]|# (?:Subtest|tests|suites|pass|fail|cancelled|skipped|todo|duration_ms)\b)/;
var TAP = /^\s*not ok \d+(?: - (.*))?$/;
var HEADER = /^(\s*)(●|✖|FAIL(?=\s.* > ))\s+(.*\S)\s*$/;
var SUMMARY = /^(?:\s*✖ failing tests:|\s*✖ \d+ problems?\b|RESULT: FAIL\b|\s*\S+\s+FAIL\s+\d+(?:\.\d+)?s\b)/;
var DURATION = /\s*\(\d+(?:\.\d+)?\s?m?s\)$/;
var NPM = /^npm (?:error|ERR!) ?(.*)$/;
var FRAME = /^\s+at\s/;
function prepare(raw) {
  const bare = raw.split("\n").map((l) => l.replace(PREFIX, "")).join("\n");
  const safe = cleanText(bare).text.replace(PEM, (m) => m.split("\n").map(() => "[REDACTED]").join("\n"));
  return redact(safe, secretValues()).split("\n");
}
function splitSteps(lines) {
  const steps = [];
  let step = { name: "", start: 1, lines: [], failed: false };
  let echo = false;
  const next = (name, start) => {
    if (step.lines.length) steps.push(step);
    step = { name, start, lines: [], failed: false };
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("##[group]Run ")) {
      next(line.slice("##[group]".length, SHOW_CHARS), i + 1);
      echo = true;
    }
    step.lines.push(echo ? "" : line);
    if (echo && line.startsWith("##[endgroup]")) echo = false;
    if (line.startsWith("##[error]")) step.failed = true;
    if (EXIT.test(line)) {
      next("", i + 2);
      echo = false;
    }
  }
  if (step.lines.length) steps.push(step);
  return steps;
}
var cut = (s) => s.length > SHOW_CHARS ? `${s.slice(0, SHOW_CHARS)} \u2026` : s;
function tapBlock(lines, i) {
  const none = { message: [], parent: false, end: i };
  if (!/^\s*---\s*$/.test(lines[i + 1] ?? "")) return none;
  const message = [];
  let parent = false;
  let indent = -1;
  let k = i + 2;
  for (; k < lines.length && k < i + 300 && !/^\s*\.\.\.\s*$/.test(lines[k]); k++) {
    const l = lines[k].slice(0, SCAN_CHARS);
    const at = l.length - l.trimStart().length;
    if (indent >= 0 && l.trim() && at <= indent) indent = -1;
    if (indent >= 0) {
      if (l.trim() && message.length < 6) message.push(cut(l.trim()));
      continue;
    }
    const m = /^\s*error:\s*(.*)$/.exec(l);
    if (m) {
      if (/^[|>]/.test(m[1])) indent = at;
      else if (m[1]) message.push(cut(m[1].replace(/^'|'$/g, "")));
    }
    if (/failureType:\s*'?subtestsFailed/.test(l)) parent = true;
  }
  return { message, parent, end: k };
}
function headerBlock(lines, i, indent, flush) {
  const message = [];
  let end = i;
  for (let k = i + 1; k < lines.length && k < i + 60 && message.length < 6; k++) {
    const l = lines[k].slice(0, SCAN_CHARS);
    if (!l.trim()) {
      if (flush && message.length) break;
      continue;
    }
    if (FRAME.test(l) || PASS.test(l) || HEADER.test(l) || !flush && l.length - l.trimStart().length <= indent) break;
    message.push(cut(l.trim()));
    end = k;
  }
  return { message, end };
}
function eslintFile(lines, i) {
  for (let k = i - 1; k >= 0 && k >= i - 500 && lines[k].trim(); k--) {
    const l = lines[k].slice(0, SCAN_CHARS).trim();
    if (ERROR_PATTERNS[2].test(l)) return `${l.replace(/\\/g, "/").replace(/^.*\/(?:work|a)\/[^/]+\/[^/]+\//, "")}:`;
  }
  return "";
}
function findFailures(step) {
  const found = [];
  const { lines } = step;
  const weak = /* @__PURE__ */ new Set();
  const add = (i, title, message = []) => found.push({ line: step.start + i, title: cut(title.trim()), message, fromTail: false });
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
    if (SUMMARY.test(line)) {
      weak.add(found.length);
      add(i, line);
      continue;
    }
    const header = HEADER.exec(line);
    if (header) {
      if (header[3] === "Console") continue;
      const block = headerBlock(lines, i, header[1].length, header[2] === "FAIL");
      add(i, header[3].replace(DURATION, ""), block.message);
      i = block.end;
      continue;
    }
    if (NPM.test(line)) {
      const body = [];
      let k = i;
      for (let m; k < lines.length && (m = NPM.exec(lines[k])); k++) {
        if (m[1].trim() && !/complete log of this run/i.test(m[1]) && body.length < 6) body.push(cut(m[1].trim()));
      }
      add(i, "npm error", body);
      i = k - 1;
      continue;
    }
    if (ERROR_PATTERNS.some((p, idx) => idx !== 2 && p.test(line))) add(i, ERROR_PATTERNS[1].test(line) ? `${eslintFile(lines, i)}${line.trim()}` : line);
  }
  const detailed = new Set(found.filter((f) => f.message.length).map((f) => f.title));
  const real = found.filter((f, n) => !weak.has(n) && (f.message.length || !detailed.has(f.title)));
  return real.length ? real : found;
}
function tailOf(step) {
  const rows = step.lines.flatMap((l, i) => l.trim() && !l.startsWith("##[") ? [{ l: cut(l), line: step.start + i }] : []).slice(-TAIL);
  return rows.length ? { line: rows[0].line, title: "no known failure pattern; last lines of the step", message: rows.map((r) => r.l), fromTail: true } : null;
}
function signatureOf(title, message) {
  const text = (message.length ? message.join("\n") : title).replace(/^\s*(?:AssertionError|Error)(?: \[\w+\])?:\s*/, "").replace(/\\/g, "/").replace(/(?:file:\/\/)?\/(?:home|Users)\/runner\/work\/[^/\s]+\/[^/\s]+\//g, "").replace(/(?:file:\/\/\/)?[A-Za-z]:\/a\/[^/\s]+\/[^/\s]+\//g, "").replace(/\d{4}-\d\d-\d\dT[\d:.]+Z?/g, "<date>").replace(/\b\d+(?:\.\d+)?\s?(?:ms|s)\b/g, "<time>").replace(/\b0x[0-9a-f]+\b/gi, "<addr>").replace(/[ \t]+/g, " ").trim();
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}
function mergeBare(entries) {
  for (const bare of [...entries.values()].filter((e) => !e.message.length)) {
    const full = [...entries.values()].filter((e) => e !== bare && e.message.length && signatureOf("", [e.message[0]]) === bare.signature);
    if (full.length !== 1) continue;
    full[0].count += bare.count;
    for (const j of bare.jobs) if (!full[0].jobs.some((x) => x.id === j.id)) full[0].jobs.push(j);
    entries.delete(bare.signature);
  }
}
function digestJobs(jobs) {
  const entries = /* @__PURE__ */ new Map();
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
      if (!e) entries.set(signature, e = { signature, count: 0, title: f.title, titles: [], message: f.message, step, fromTail: f.fromTail, jobs: [] });
      else if (!e.message.length && f.message.length) Object.assign(e, { title: f.title, titles: [], message: f.message, step });
      e.count++;
      if (!e.titles.includes(f.title)) e.titles.push(f.title);
      if (!e.jobs.some((j) => j.id === job.id)) e.jobs.push({ id: job.id, name: job.name, line: f.line });
    }
  }
  mergeBare(entries);
  return [...entries.values()].sort((a, b) => b.jobs.length - a.jobs.length || b.count - a.count);
}

export {
  prepare,
  splitSteps,
  findFailures,
  signatureOf,
  digestJobs
};
