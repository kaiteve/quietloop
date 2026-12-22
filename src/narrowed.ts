// A passing run that covered far fewer tests than before (`pytest -k`, a narrowed script) looks green. The count
// is compared with the last full pass, and the drop is put on the receipt. It never fails a run.
import { spawnSync } from "node:child_process";
import type { Narrowed, State, TestCounts } from "./types.js";

/** Below this share of the earlier count, the drop is flagged. */
export const NARROWED_BELOW = 0.8;

const git = (root: string, args: string[]) => spawnSync("git", args, { cwd: root, encoding: "utf8" });

/**
 * Records the tests a full pass ran. While the base stays the same the highest count counts, so shrinking in small
 * steps is seen. A flagged drop is accepted only once a person has merged it: the base has moved and contains HEAD.
 */
export function compareCounts(root: string, state: State, job: string, tests: TestCounts, command: string, base: string): Narrowed | undefined {
  const ran = tests.total - tests.skipped;
  const seen = state.counts?.[job];
  const resolved = git(root, ["rev-parse", "-q", "--verify", base]);
  const commit = resolved.status === 0 ? resolved.stdout.trim() : base;
  const merged = Boolean(seen?.droppedAt) && seen!.droppedAt !== commit && git(root, ["merge-base", "--is-ancestor", "HEAD", commit]).status === 0;
  if (seen && !merged && ran < seen.ran * NARROWED_BELOW) {
    seen.droppedAt = commit;
    return { was: seen.ran, now: ran, wasCommand: seen.command };
  }
  const keep = seen && !merged && seen.base === commit && seen.ran > ran;
  (state.counts ??= {})[job] = keep ? { ran: seen.ran, command: seen.command, base: commit } : { ran, command, base: commit };
  return undefined;
}
