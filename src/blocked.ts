// `quietloop blocked --reason "..."`: the honest "I'm stuck" exit for an agent. It needs a real failing run on this exact
// code and never exits 0, so nothing downstream can read it as a pass. The Stop hook then hands back to the person
// instead of sending the agent round again.
import { loadState, saveState, snapshot } from "./gate.js";

const MAX_REASON = 500;

/** Words of the reason, on one line and bounded: it is shown to a person and printed on the receipt. */
export const cleanReason = (s: string): string => s.replace(/\s+/g, " ").trim().slice(0, MAX_REASON);

/** The exit code: 1 when the block is recorded, 2 when it is refused. Never 0. */
export function blockedCommand(root: string, args: string[]): number {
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
  state.blocked = { reason, tree, jobs: state.red.jobs, at: new Date().toISOString() };
  saveState(root, state);
  console.log(`BLOCKED: ${reason}`);
  console.log(`  still failing on this code: ${state.red.jobs.join(", ")}`);
  console.log("  The checks stay red and this is not a pass. The person is told when you stop; do not describe the work as done.");
  return 1;
}
