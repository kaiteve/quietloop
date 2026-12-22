// quietloop 0.14.0: built from src/ by scripts/build.mjs. Do not edit; edit src/ and run npm run build.
import { createRequire as __qlCreateRequire } from "node:module";
const require = __qlCreateRequire(import.meta.url);

// src/narrowed.ts
import { spawnSync } from "node:child_process";
var NARROWED_BELOW = 0.8;
function headOf(root, ref) {
  const r = spawnSync("git", ["rev-parse", "-q", "--verify", ref], { cwd: root, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : ref;
}
function compareCounts(root, state, job, tests, command, base) {
  const ran = tests.total - tests.skipped;
  const seen = state.counts?.[job];
  const commit = headOf(root, base);
  if (seen && ran < seen.ran * NARROWED_BELOW && (!seen.droppedAt || seen.droppedAt === commit)) {
    seen.droppedAt = commit;
    return { was: seen.ran, now: ran, wasCommand: seen.command };
  }
  (state.counts ??= {})[job] = { ran, command };
  return void 0;
}

export {
  NARROWED_BELOW,
  compareCounts
};
