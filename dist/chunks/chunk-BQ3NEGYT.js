// quietloop 0.24.0: built from src/ by scripts/build.mjs. Do not edit; edit src/ and run npm run build.
import { createRequire as __qlCreateRequire } from "node:module";
const require = __qlCreateRequire(import.meta.url);

// src/passes.ts
var MAX_PASSES = 10;
var MAX_AGE_MS = 14 * 864e5;
function passOn(state, slot, key, now = Date.now()) {
  const earlier = state.passes?.[slot]?.find((p) => p.key === key);
  if (state.passed?.[slot] === key) return earlier ?? { key };
  return earlier && now - Date.parse(earlier.at) < MAX_AGE_MS ? earlier : void 0;
}
function keepPass(state, slot, pass) {
  const others = (state.passes?.[slot] ?? []).filter((p) => p.key !== pass.key);
  (state.passes ??= {})[slot] = [pass, ...others].slice(0, MAX_PASSES);
}
function dropPass(state, slot, key) {
  const list = state.passes?.[slot];
  if (list) state.passes[slot] = list.filter((p) => p.key !== key);
}

export {
  MAX_PASSES,
  passOn,
  keepPass,
  dropPass
};
