// A passing run that covered far fewer tests than before (`pytest -k`, a narrowed script) looks green. The count
// is compared with the last full pass, and the drop is put on the receipt. It never fails a run.
import { spawnSync } from "node:child_process";
import type { Narrowed, State, TestCounts } from "./types.js";

/** Below this share of the earlier count, the drop is flagged. */
export const NARROWED_BELOW = 0.8;

const git = (root: string, args: string[]) => spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

/**
 * Whether `commit` holds every file change between `from` and `tree`. No change at all is not a yes: then something
 * outside the code (an environment variable) made the run smaller, and no merge can have approved that.
 */
function contains(root: string, commit: string, from: string[], tree: string): boolean {
  const names = (a: string, b: string): string[] | null => {
    const r = git(root, ["diff", "--name-only", "--no-renames", "-z", a, b, "--"]);
    return r.status === 0 ? r.stdout.split("\0").filter(Boolean) : null;
  };
  let changed: string[] | null = null;
  for (const f of from) changed ??= names(f, tree); // git may have cleaned up an old tree
  const missing = names(commit, tree);
  if (!changed?.length || !missing) return false;
  const not = new Set(missing);
  return !changed.some((f) => not.has(f));
}

/**
 * Records the tests a full pass ran and returns a sharp drop. The highest count stays the measure, so shrinking in
 * small steps is seen. A lower count replaces it only once the change that caused it is merged: the base has moved
 * and contains that change. Even then only that count is accepted, not whatever the current run has.
 * Known limit: a run made smaller from outside the code is accepted once other file changes were merged since.
 */
export function compareCounts(root: string, state: State, job: string, tests: TestCounts, command: string, base: string, tree: string): Narrowed | undefined {
  const ran = tests.total - tests.skipped;
  const resolved = git(root, ["rev-parse", "-q", "--verify", base]);
  const commit = resolved.status === 0 ? resolved.stdout.trim() : base;
  const counts = (state.counts ??= {});
  let seen = counts[job];
  const low = seen?.low;
  if (low && low.base !== commit && contains(root, commit, [seen!.tree, low.base], low.tree)) seen = { ran: low.ran, command: low.command, tree: low.tree };
  if (!seen || ran >= seen.ran) {
    counts[job] = { ran, command, tree };
    return undefined;
  }
  counts[job] = { ran: seen.ran, command: seen.command, tree: seen.tree, low: { ran, command, base: commit, tree } };
  return ran < seen.ran * NARROWED_BELOW ? { was: seen.ran, now: ran, wasCommand: seen.command } : undefined;
}
