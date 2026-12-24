// quietloop 0.24.0: built from src/ by scripts/build.mjs. Do not edit; edit src/ and run npm run build.
import { createRequire as __qlCreateRequire } from "node:module";
const require = __qlCreateRequire(import.meta.url);
import {
  maybeCheck,
  stdinText
} from "./chunk-BIEY6FIS.js";
import {
  coveringJobs,
  leadingCd
} from "./chunk-OMYKHFXF.js";
import {
  check,
  formatFinding,
  guard,
  hasState,
  loadState,
  repoRoot,
  saveState,
  snapshot
} from "./chunk-QR6T3HZ7.js";
import {
  guardSettings
} from "./chunk-5TBWEFWP.js";
import {
  binPath
} from "./chunk-UWR2MYCX.js";
import {
  placeIn,
  rememberRepo
} from "./chunk-XUTBVVFH.js";
import {
  configExists,
  guardConfigAt,
  loadProject,
  rawGuardConfig
} from "./chunk-XML63HOA.js";

// src/hook.ts
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
var MAX_ROUNDS = 3;
var MARK = 'quietloop.mjs" hook';
function readStdin() {
  try {
    return JSON.parse(stdinText() || "{}");
  } catch {
    return {};
  }
}
function commitOf(root, ref) {
  const r = spawnSync("git", ["rev-parse", "-q", "--verify", `${ref}^{commit}`], { cwd: root, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}
var startOf = (root, s) => s.turnHead && commitOf(root, s.turnHead) || "HEAD";
var findings = (root, start) => {
  try {
    return guard(root, guardSettings(root, start), start);
  } catch {
    return [];
  }
};
function rootFor(cwd) {
  try {
    return repoRoot(cwd || process.cwd());
  } catch {
    return null;
  }
}
function session(state, id) {
  state.sessions ??= {};
  const cutoff = Date.now() - 7 * 864e5;
  for (const [k, v] of Object.entries(state.sessions)) if (Date.parse(v.at ?? "") < cutoff) delete state.sessions[k];
  return state.sessions[id || "default"] ??= {};
}
function usesQuietloop(cwd) {
  const root = rootFor(cwd);
  return !!root && configExists(root);
}
function turnStart(input = readStdin()) {
  const root = rootFor(input.cwd);
  if (!root) return;
  const here = configExists(root);
  if (!here && !hasState(root)) return;
  const state = loadState(root);
  const s = session(state, input.session_id);
  if (!here) {
    delete s.turnHead;
    saveState(root, state);
    return;
  }
  rememberRepo(root);
  s.turnTree = snapshot(root).tree;
  s.turnHead = commitOf(root, "HEAD") ?? void 0;
  s.guardKeys = findings(root, startOf(root, s)).map((f) => f.key ?? "");
  s.rounds = 0;
  s.at = (/* @__PURE__ */ new Date()).toISOString();
  saveState(root, state);
}
async function stop(input = readStdin()) {
  const root = rootFor(input.cwd);
  if (!root) return null;
  const gone = !configExists(root);
  if (gone && !hasState(root)) return null;
  let state = loadState(root);
  let s = session(state, input.session_id);
  if (gone && !s.turnHead) return null;
  const start = startOf(root, s);
  const before = guardConfigAt(root, start);
  const hook = rawGuardConfig(root).hook ?? {};
  if (gone && !before) return null;
  if (hook.enabled === false && (!before || before.hook?.enabled === false)) return null;
  const tree = snapshot(root).tree;
  if (s.turnTree && s.turnTree === tree) return null;
  const lines = [];
  const targets = hook.profile ? [hook.profile] : ["quick"];
  const changed = hook.changed ?? true;
  const blocked = state.blocked?.tree === tree ? state.blocked : void 0;
  let ok;
  try {
    loadProject(root);
    if (blocked) ok = false;
    else ({ ok } = await check(root, { targets, changed, force: false, json: false, maxLines: 40, guardBase: start }, (l) => lines.push(l)));
  } catch (e) {
    ok = false;
    lines.push(`quietloop could not run the checks: ${e.message}`);
  }
  state = loadState(root);
  s = session(state, input.session_id);
  s.at = (/* @__PURE__ */ new Date()).toISOString();
  const seen = /* @__PURE__ */ new Set([...s.guardKeys ?? [], ...s.guardAcked ?? []]);
  const fresh = findings(root, start).filter((f) => !seen.has(f.key ?? ""));
  if (fresh.length) {
    s.guardAcked = [...s.guardAcked ?? [], ...fresh.map((f) => f.key ?? "")].slice(-500);
    saveState(root, state);
    const list = fresh.slice(0, 15).map(formatFinding).join("\n");
    const checks = gone ? "The check config was removed, and" : ok ? "Checks are green, but" : "Checks are also red, and";
    const reason = [
      `quietloop tamper guard: ${checks} this turn changed tests or check settings in ways that can make checks pass without fixing anything:`,
      list,
      "",
      "If a change only hides a problem, undo it and fix the real cause. If it is intended (for example a test for removed code), keep it and tell the user plainly in your final message what you changed and why. These findings will not block again.",
      ...ok || gone ? [] : ["", ...lines]
    ].join("\n");
    return { decision: "block", reason };
  }
  if (gone) return null;
  if (blocked) {
    saveState(root, state);
    return { systemMessage: `quietloop: Claude says it is blocked and has stopped with the checks still red (${blocked.jobs.join(", ")}). Its reason: ${blocked.reason}
The work is not done. Please look; \`quietloop status\` has the failing lines.` };
  }
  if (ok) {
    s.rounds = 0;
    s.turnTree = tree;
    saveState(root, state);
    return null;
  }
  s.rounds = (s.rounds ?? 0) + 1;
  saveState(root, state);
  const summary = lines.join("\n");
  if (s.rounds > MAX_ROUNDS) {
    return { systemMessage: `quietloop: checks are still red after ${MAX_ROUNDS} fix rounds, so Claude stopped. Please look:
${summary}` };
  }
  return {
    decision: "block",
    reason: `quietloop auto-check (round ${s.rounds} of ${MAX_ROUNDS}): checks are red after your changes. Fix the cause, then finish again. Don't change tests just to make them pass; if a failure is unrelated to your change, say so and why.

${summary}`
  };
}
function preCommand(input = readStdin()) {
  if (!maybeCheck(input)) return null;
  const tool = input.tool_name;
  let command = String(input.tool_input?.command);
  const cwd = input.cwd || process.cwd();
  const own = rootFor(cwd);
  const shown = own ? spawnSync("git", ["rev-parse", "--show-prefix"], { cwd, encoding: "utf8" }) : null;
  const session2 = own && shown?.status === 0 ? { root: own, prefix: shown.stdout.trim(), cwd } : null;
  const cd = leadingCd(command, tool === "PowerShell");
  const place = cd ? placeIn(path.resolve(cwd, cd.dir), session2) : session2;
  if (!place || !configExists(place.root)) return null;
  const { root, prefix } = place;
  if (cd) command = cd.rest;
  const off = (h) => h?.enabled === false || h?.redirect === false;
  const committed = guardConfigAt(root, "HEAD");
  if (off(rawGuardConfig(root).hook) && (!committed || off(committed.hook))) return null;
  const jobs = coveringJobs(command, loadProject(root), root, prefix);
  if (!jobs.length) return null;
  const raw = tool === "PowerShell" ? "$env:QUIETLOOP_RAW=1; <command>" : "QUIETLOOP_RAW=1 <command>";
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: `quietloop: nothing was run. This repo's checks cover that command, so run \`${cd?.text ?? ""}quietloop run ${jobs.join(" ")}\` instead: it skips what already passed and prints only failures. Run any other part of your command separately. If you need the raw command: ${raw}`
    }
  };
}
var binPath2 = () => binPath().replace(/\\/g, "/");
var nodePath = () => process.execPath.replace(/\\/g, "/");
var claudeDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(homedir(), ".claude");
var defaultSettingsPath = () => path.join(claudeDir(), "settings.json");
var HOOK_RE = /^(?:"([^"]+)"|(\S+)) "([^"]+)" hook (\S+)$/;
function parseHookCommand(command) {
  const m = HOOK_RE.exec(command);
  return m ? { node: m[1] ?? m[2], bin: m[3], sub: m[4] } : null;
}
function pluginEnabled(file = defaultSettingsPath()) {
  try {
    return Object.entries(readSettings(file).enabledPlugins ?? {}).some(([id, on]) => id.startsWith("quietloop@") && on === true);
  } catch {
    return false;
  }
}
function readSettings(file) {
  if (!existsSync(file)) return {};
  const text = readFileSync(file, "utf8");
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${file} is not valid JSON; not changing it.`);
  }
}
function withoutOurs(list) {
  return (list ?? []).map((g) => ({ ...g, hooks: (g.hooks ?? []).filter((h) => !String(h.command ?? "").includes(MARK)) })).filter((g) => g.hooks.length > 0);
}
function installHooks(file = defaultSettingsPath()) {
  const settings = readSettings(file);
  const cmd = (sub) => `"${nodePath()}" "${binPath2()}" hook ${sub}`;
  settings.hooks ??= {};
  settings.hooks.UserPromptSubmit = [...withoutOurs(settings.hooks.UserPromptSubmit), { hooks: [{ type: "command", command: cmd("turn-start"), timeout: 30 }] }];
  settings.hooks.Stop = [...withoutOurs(settings.hooks.Stop), { hooks: [{ type: "command", command: cmd("stop"), timeout: 900 }] }];
  settings.hooks.PreToolUse = [...withoutOurs(settings.hooks.PreToolUse), { matcher: "Bash|PowerShell", hooks: [{ type: "command", command: cmd("pre-command"), timeout: 30 }] }];
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(settings, null, 2) + "\n");
  return file;
}
function uninstallHooks(file = defaultSettingsPath()) {
  if (!existsSync(file)) return file;
  const settings = readSettings(file);
  for (const ev of ["UserPromptSubmit", "Stop", "PreToolUse"]) {
    const hooks = settings.hooks;
    if (!hooks?.[ev]) continue;
    const rest = withoutOurs(hooks[ev]);
    if (rest.length) hooks[ev] = rest;
    else delete hooks[ev];
  }
  if (settings.hooks && !Object.keys(settings.hooks).length) delete settings.hooks;
  writeFileSync(file, JSON.stringify(settings, null, 2) + "\n");
  return file;
}
function installedHookCommands(file = defaultSettingsPath()) {
  const out = {};
  for (const [ev, groups] of Object.entries(readSettings(file).hooks ?? {})) {
    const ours = (groups ?? []).flatMap((g) => (g.hooks ?? []).map((h) => String(h.command ?? ""))).filter((c) => c.includes(MARK));
    if (ours.length) out[ev] = ours;
  }
  return out;
}
function hooksInstalled(file = defaultSettingsPath()) {
  try {
    return JSON.stringify(readSettings(file).hooks ?? {}).includes("hook stop");
  } catch {
    return false;
  }
}

export {
  MAX_ROUNDS,
  readStdin,
  rootFor,
  usesQuietloop,
  turnStart,
  stop,
  preCommand,
  claudeDir,
  defaultSettingsPath,
  parseHookCommand,
  pluginEnabled,
  readSettings,
  installHooks,
  uninstallHooks,
  installedHookCommands,
  hooksInstalled
};
