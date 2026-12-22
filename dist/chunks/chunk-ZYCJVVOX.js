// quietloop 0.14.0: built from src/ by scripts/build.mjs. Do not edit; edit src/ and run npm run build.
import { createRequire as __qlCreateRequire } from "node:module";
const require = __qlCreateRequire(import.meta.url);

// src/narrowed.ts
import { spawnSync } from "node:child_process";
var NARROWED_BELOW = 0.8;
var git = (root, args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
function compareCounts(root, state, job, tests, command, base) {
  const ran = tests.total - tests.skipped;
  const seen = state.counts?.[job];
  const resolved = git(root, ["rev-parse", "-q", "--verify", base]);
  const commit = resolved.status === 0 ? resolved.stdout.trim() : base;
  const merged = Boolean(seen?.droppedAt) && seen.droppedAt !== commit && git(root, ["merge-base", "--is-ancestor", "HEAD", commit]).status === 0;
  if (seen && !merged && ran < seen.ran * NARROWED_BELOW) {
    seen.droppedAt = commit;
    return { was: seen.ran, now: ran, wasCommand: seen.command };
  }
  const keep = seen && !merged && seen.base === commit && seen.ran > ran;
  (state.counts ??= {})[job] = keep ? { ran: seen.ran, command: seen.command, base: commit } : { ran, command, base: commit };
  return void 0;
}

export {
  NARROWED_BELOW,
  compareCounts
};
