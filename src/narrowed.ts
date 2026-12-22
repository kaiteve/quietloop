// A passing run that covered far fewer tests than before (`pytest -k`, a narrowed script) looks green. The count
// is compared with the last full pass, and the drop is put on the receipt. It never fails a run.
import { spawnSync } from "node:child_process";
import type { Narrowed, State, TestCounts } from "./types.js";

/** Below this share of the earlier count, the drop is flagged. */
export const NARROWED_BELOW = 0.8;

function headOf(root: string, ref: string): string {
  const r = spawnSync("git", ["rev-parse", "-q", "--verify", ref], { cwd: root, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : ref;
}

/**
 * Records the tests a full pass ran. A flagged drop keeps the earlier count for as long as the same commit is the
 * base, so running again does not clear it; once a person has merged the change, the smaller suite is the normal one.
 */
export function compareCounts(root: string, state: State, job: string, tests: TestCounts, command: string, base: string): Narrowed | undefined {
  const ran = tests.total - tests.skipped;
  const seen = state.counts?.[job];
  const commit = headOf(root, base);
  if (seen && ran < seen.ran * NARROWED_BELOW && (!seen.droppedAt || seen.droppedAt === commit)) {
    seen.droppedAt = commit;
    return { was: seen.ran, now: ran, wasCommand: seen.command };
  }
  (state.counts ??= {})[job] = { ran, command };
  return undefined;
}
