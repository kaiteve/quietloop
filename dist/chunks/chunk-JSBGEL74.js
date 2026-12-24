// quietloop 0.24.0: built from src/ by scripts/build.mjs. Do not edit; edit src/ and run npm run build.
import { createRequire as __qlCreateRequire } from "node:module";
const require = __qlCreateRequire(import.meta.url);
import {
  loadState,
  saveState,
  snapshot
} from "./chunk-QR6T3HZ7.js";

// src/blocked.ts
var MAX_REASON = 500;
var cleanReason = (s) => s.replace(/\s+/g, " ").trim().slice(0, MAX_REASON);
function blockedCommand(root, args) {
  const i = args.indexOf("--reason");
  const reason = i >= 0 ? cleanReason(args[i + 1] ?? "") : "";
  if (!reason) {
    console.error('Use: quietloop blocked --reason "what you tried and what stops you"');
    return 2;
  }
  const state = loadState(root);
  const tree = snapshot(root).tree;
  if (state.red?.tree !== tree || !state.red.jobs.length) {
    console.error("quietloop blocked: nothing is failing on this code, so there is nothing to be blocked by. Run the checks (`quietloop`); if they are green, finish normally. If you changed code since the last run, run them again first.");
    return 2;
  }
  state.blocked = { reason, tree, jobs: state.red.jobs, at: (/* @__PURE__ */ new Date()).toISOString() };
  saveState(root, state);
  console.log(`BLOCKED: ${reason}`);
  console.log(`  still failing on this code: ${state.red.jobs.join(", ")}`);
  console.log("  The checks stay red and this is not a pass. The person is told when you stop; do not describe the work as done.");
  return 1;
}

export {
  cleanReason,
  blockedCommand
};
