// quietloop 0.23.0: built from src/ by scripts/build.mjs. Do not edit; edit src/ and run npm run build.
import { createRequire as __qlCreateRequire } from "node:module";
const require = __qlCreateRequire(import.meta.url);

// src/narrowed.ts
import { spawnSync } from "node:child_process";
var NARROWED_BELOW = 0.8;
var git = (root, args) => spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
function contains(root, commit, from, tree) {
  const names = (a, b) => {
    const r = git(root, ["diff", "--name-only", "--no-renames", "-z", a, b, "--"]);
    return r.status === 0 ? r.stdout.split("\0").filter(Boolean) : null;
  };
  let changed = null;
  for (const f of from) changed ??= names(f, tree);
  const missing = names(commit, tree);
  if (!changed?.length || !missing) return false;
  const not = new Set(missing);
  return !changed.some((f) => not.has(f));
}
function compareCounts(root, state, job, tests, command, base, tree) {
  const ran = tests.total - tests.skipped;
  const resolved = git(root, ["rev-parse", "-q", "--verify", base]);
  const commit = resolved.status === 0 ? resolved.stdout.trim() : base;
  const counts = state.counts ??= {};
  let seen = counts[job];
  const low = seen?.low;
  if (low && low.base !== commit && contains(root, commit, [seen.tree, low.base], low.tree)) seen = { ran: low.ran, command: low.command, tree: low.tree };
  if (!seen || ran >= seen.ran) {
    counts[job] = { ran, command, tree };
    return void 0;
  }
  counts[job] = { ran: seen.ran, command: seen.command, tree: seen.tree, low: { ran, command, base: commit, tree } };
  return ran < seen.ran * NARROWED_BELOW ? { was: seen.ran, now: ran, wasCommand: seen.command } : void 0;
}

export {
  NARROWED_BELOW,
  compareCounts
};
