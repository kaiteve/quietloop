// Repeated-failure guard: which failures have not moved although the code did. It only counts and reports;
// what to try next is the agent's business. See docs/design/loop-guard.md.
import type { Parsed } from "./adapters/types.js";
import { findFailures, prepare, signatureOf, splitSteps } from "./digest-extract.js";

export const STUCK_AFTER = 3;
const MAX_TRACKED = 50;
const SHOWN = 5;

export interface Seen { attempts: number; key: string; title: string }
export type LoopSlot = Record<string, Seen>;
export interface Stuck { job: string; title: string; attempts: number }
export interface FailureId { id: string; title: string }

// Editing moves line numbers, so they are not part of what makes a failure the same one.
const unplaced = (s: string): string => s
  .replace(/\(\d+,\d+\)/g, "(#)")
  .replace(/^\s*\d+:\d+(?=\s)/, "#")
  .replace(/:\d+:\d+\b/g, ":#")
  .replace(/(\.(?:[cm]?[jt]sx?|py|cs|go|rs)):\d+\b/g, "$1:#");

function identify(file: string, title: string, message: string[]): FailureId {
  const name = [file, title].filter(Boolean).join(": ");
  const id = signatureOf("", [unplaced(name), ...message.map(unplaced)]);
  // Vitest repeats its message with the error's class in front, then labels its diff: neither adds anything.
  const plain = (l: string) => l.replace(/^\w*Error:\s*/, "");
  const shown = message.filter((l, i) => !/^[-+] (?:Expected|Received)$/.test(l) && (i === 0 || plain(l) !== plain(message[0])));
  const detail = shown.slice(0, 3).join(" | ");
  return { id, title: (detail ? `${name}: ${detail}` : name).slice(0, 200) };
}

/**
 * The lines of a failure that say what went wrong: pytest's "E" lines, otherwise everything above the first stack
 * frame (where Jest puts the expected and received values). Source excerpts and locations change with any edit.
 */
function said(text: string): string[] {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const values = lines.filter((l) => /^E\s/.test(l));
  if (values.length) return values.slice(0, 12);
  const frame = lines.findIndex((l) => /^(?:at\s|❯\s)/.test(l));
  return (frame < 0 ? lines : lines.slice(0, frame)).slice(0, 12);
}

/** The failures of one failed job, from the tool's own report when there is one, otherwise from its log. */
export function failureIds(parsed: Parsed | null | undefined, log: string): FailureId[] {
  const found = parsed?.failures.length
    ? parsed.failures.map((f) => identify(f.file ?? "", f.title, said(f.detail ?? f.message ?? "")))
    : splitSteps(prepare(log)).flatMap(findFailures).map((f) => identify("", f.title, f.message));
  return [...new Map(found.map((f) => [f.id, f])).values()].slice(0, MAX_TRACKED);
}

/** The history after a failing run on `key`. A failure not found this time is forgotten. */
export function advance(prev: LoopSlot | undefined, found: FailureId[], key: string): LoopSlot | undefined {
  if (!found.length) return undefined;
  return Object.fromEntries(found.map(({ id, title }) => {
    const seen = prev?.[id];
    return [id, { attempts: seen ? seen.attempts + (seen.key === key ? 0 : 1) : 1, key, title }];
  }));
}

export function stuckIn(slot: LoopSlot | undefined): Seen[] {
  return Object.values(slot ?? {}).filter((s) => s.attempts >= STUCK_AFTER);
}

export function stuckLines(stuck: Stuck[]): string[] {
  if (!stuck.length) return [];
  return [
    `STUCK: ${stuck.length} ${stuck.length === 1 ? "failure" : "failures"} unchanged on ${STUCK_AFTER} or more different versions of the code.`,
    ...stuck.slice(0, SHOWN).map((s) => `  ${s.job} (${s.attempts}x): ${s.title}`),
    ...(stuck.length > SHOWN ? [`  ... ${stuck.length - SHOWN} more`] : []),
    `  Report ${stuck.length === 1 ? "it" : "them"} as still failing, not as done.`,
  ];
}
