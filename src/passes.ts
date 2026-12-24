// The clean passes a job is remembered by. A pass is for exact inputs (its cache key), so it still holds when the code
// goes back to them: after a revert, a stash or a switch between branches.
import type { Pass, State } from "./types.js";

/** Enough for a few branches; the state file stays small. */
export const MAX_PASSES = 10;
/** Earlier passes are dropped after this: what the key can't see (a database, a service) drifts with time. */
const MAX_AGE_MS = 14 * 86_400_000;

/** The pass on exactly these inputs: the latest one, or an earlier one that nothing has contradicted since. */
export function passOn(state: State, slot: string, key: string, now = Date.now()): Partial<Pass> | undefined {
  const earlier = state.passes?.[slot]?.find((p) => p.key === key);
  if (state.passed?.[slot] === key) return earlier ?? { key };
  return earlier && now - Date.parse(earlier.at) < MAX_AGE_MS ? earlier : undefined;
}

export function keepPass(state: State, slot: string, pass: Pass): void {
  const others = (state.passes?.[slot] ?? []).filter((p) => p.key !== pass.key);
  (state.passes ??= {})[slot] = [pass, ...others].slice(0, MAX_PASSES);
}

/** After a failure or a flaky pass on these inputs, their earlier pass no longer counts. */
export function dropPass(state: State, slot: string, key: string): void {
  const list = state.passes?.[slot];
  if (list) state.passes![slot] = list.filter((p) => p.key !== key);
}
