// quietloop 0.14.0: built from src/ by scripts/build.mjs. Do not edit; edit src/ and run npm run build.
import { createRequire as __qlCreateRequire } from "node:module";
const require = __qlCreateRequire(import.meta.url);
import {
  findFailures,
  prepare,
  signatureOf,
  splitSteps
} from "./chunk-QPJXBJHR.js";

// src/loop.ts
var STUCK_AFTER = 3;
var MAX_TRACKED = 50;
var SHOWN = 5;
var unplaced = (s) => s.replace(/\(\d+,\d+\)/g, "(#)").replace(/^\s*\d+:\d+(?=\s)/, "#").replace(/:\d+:\d+\b/g, ":#").replace(/(\.(?:[cm]?[jt]sx?|py|cs|go|rs)):\d+\b/g, "$1:#");
function identify(file, title, message) {
  const name = [file, title].filter(Boolean).join(": ");
  const id = signatureOf("", [unplaced(name), ...message.map(unplaced)]);
  const plain = (l) => l.replace(/^\w*Error:\s*/, "");
  const shown = message.filter((l, i) => !/^[-+] (?:Expected|Received)$/.test(l) && (i === 0 || plain(l) !== plain(message[0])));
  const detail = shown.slice(0, 3).join(" | ");
  return { id, title: (detail ? `${name}: ${detail}` : name).slice(0, 200) };
}
function said(text) {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const values = lines.filter((l) => /^E\s/.test(l));
  if (values.length) return values.slice(0, 12);
  const frame = lines.findIndex((l) => /^(?:at\s|❯\s)/.test(l));
  return (frame < 0 ? lines : lines.slice(0, frame)).slice(0, 12);
}
function failureIds(parsed, log) {
  const found = parsed?.failures.length ? parsed.failures.map((f) => identify(f.file ?? "", f.title, said(f.detail ?? f.message ?? ""))) : splitSteps(prepare(log)).flatMap(findFailures).map((f) => identify("", f.title, f.message));
  return [...new Map(found.map((f) => [f.id, f])).values()].slice(0, MAX_TRACKED);
}
function advance(prev, found, key) {
  if (!found.length) return void 0;
  return Object.fromEntries(found.map(({ id, title }) => {
    const seen = prev?.[id];
    return [id, { attempts: seen ? seen.attempts + (seen.key === key ? 0 : 1) : 1, key, title }];
  }));
}
function stuckIn(slot) {
  return Object.values(slot ?? {}).filter((s) => s.attempts >= STUCK_AFTER);
}
function stuckLines(stuck) {
  if (!stuck.length) return [];
  return [
    `STUCK: ${stuck.length} ${stuck.length === 1 ? "failure" : "failures"} unchanged on ${STUCK_AFTER} or more different versions of the code.`,
    ...stuck.slice(0, SHOWN).map((s) => `  ${s.job} (${s.attempts}x): ${s.title}`),
    ...stuck.length > SHOWN ? [`  ... ${stuck.length - SHOWN} more`] : [],
    `  Report ${stuck.length === 1 ? "it" : "them"} as still failing, not as done.`
  ];
}

export {
  STUCK_AFTER,
  failureIds,
  advance,
  stuckIn,
  stuckLines
};
