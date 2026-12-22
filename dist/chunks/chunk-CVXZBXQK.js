// quietloop 0.24.0: built from src/ by scripts/build.mjs. Do not edit; edit src/ and run npm run build.
import { createRequire as __qlCreateRequire } from "node:module";
const require = __qlCreateRequire(import.meta.url);
import {
  olderGlobal
} from "./chunk-ZQZBX5MP.js";
import {
  defaultSettingsPath,
  installedHookCommands,
  parseHookCommand,
  pluginEnabled
} from "./chunk-KUM3T64Y.js";
import {
  VERSION
} from "./chunk-UWR2MYCX.js";
import {
  configExists,
  configFile,
  loadProject
} from "./chunk-RHXU3MRD.js";

// src/doctor.ts
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
var REQUIRED_NODE = 22;
var EXPECTED = [["UserPromptSubmit", "turn-start"], ["Stop", "stop"], ["PreToolUse", "pre-command"]];
function nodeCheck() {
  const major = Number(process.versions.node.split(".")[0]);
  return major >= REQUIRED_NODE ? { name: "node", status: "ok", detail: `v${process.versions.node}` } : { name: "node", status: "fail", detail: `v${process.versions.node} is older than ${REQUIRED_NODE}`, fix: `install Node ${REQUIRED_NODE} or newer (https://nodejs.org), then run quietloop hooks install again` };
}
function gitCheck() {
  const r = spawnSync("git", ["--version"], { encoding: "utf8" });
  return r.status === 0 ? { name: "git", status: "ok", detail: r.stdout.trim() } : { name: "git", status: "fail", detail: "git was not found on the PATH", fix: "install git (https://git-scm.com); quietloop needs it to see what changed" };
}
function configCheck(root) {
  if (!root) return { name: "repo", status: "warn", detail: "not inside a git repository, so the repo checks were skipped", fix: "run quietloop doctor from the repository root" };
  if (!configExists(root)) return { name: "config", status: "warn", detail: "no quietloop config in this repository", fix: "quietloop init" };
  try {
    const p = loadProject(root);
    return { name: "config", status: "ok", detail: `${p.file} \xB7 ${Object.keys(p.jobs).length} job(s)` };
  } catch (e) {
    const first = e.message.split("\n").map((l) => l.trim()).find(Boolean) ?? "unreadable";
    return { name: "config", status: "fail", detail: `${configFile(root) ?? "config"} is not valid: ${first}`, fix: "quietloop validate shows every problem; fix them, or quietloop init --force writes a new config" };
  }
}
function hooksCheck(file) {
  const FIX = "quietloop hooks install";
  let found;
  try {
    found = installedHookCommands(file);
  } catch (e) {
    return { name: "hooks", status: "fail", detail: e.message, fix: `repair ${file} (it must be valid JSON), then ${FIX}` };
  }
  if (pluginEnabled(file)) {
    return Object.keys(found).length ? { name: "hooks", status: "warn", detail: `the quietloop plugin is enabled, but older hooks in ${file} are used instead of the plugin's`, fix: "quietloop hooks uninstall" } : { name: "hooks", status: "ok", detail: "provided by the quietloop plugin" };
  }
  if (!Object.keys(found).length) return { name: "hooks", status: "warn", detail: `not installed in ${file}`, fix: FIX };
  const missing = EXPECTED.filter(([ev, sub]) => !(found[ev] ?? []).some((c) => c.endsWith(` hook ${sub}`))).map(([, sub]) => sub);
  const problems = [];
  const warnings = [];
  for (const c of Object.values(found).flat()) {
    const h = parseHookCommand(c);
    if (!h) {
      problems.push(`a hook command is not one quietloop wrote: ${c}`);
      continue;
    }
    const { node, bin } = h;
    if (!existsSync(bin)) problems.push(`points at a quietloop that is gone: ${bin}`);
    if (/[\\/]/.test(node)) {
      if (!existsSync(node)) problems.push(`points at a node that is gone: ${node}`);
    } else warnings.push(`'${node}' is taken from the PATH, so it fails in a shell without node on the PATH`);
  }
  const all = [...new Set(problems)];
  if (all.length) return { name: "hooks", status: "fail", detail: all[0] + (all.length > 1 ? ` (+${all.length - 1} more)` : ""), fix: FIX };
  if (missing.length) return { name: "hooks", status: "warn", detail: `missing: ${missing.join(", ")}`, fix: FIX };
  if (warnings.length) return { name: "hooks", status: "warn", detail: warnings[0], fix: FIX };
  return { name: "hooks", status: "ok", detail: `installed in ${file}` };
}
function leftoverChecks(settings) {
  if (!pluginEnabled(settings)) return [];
  const out = [];
  const skill = path.join(path.dirname(settings), "skills", "quietloop");
  if (existsSync(path.join(skill, "SKILL.md"))) out.push({ name: "skill", status: "warn", detail: "an older copy of the skill is installed beside the plugin's", fix: `delete the folder ${skill}` });
  const old = olderGlobal();
  if (old) out.push({ name: "command", status: "warn", detail: `the quietloop on your PATH is ${old}, older than ${VERSION}`, fix: "npm install -g quietloop (or npm uninstall -g quietloop to use the plugin's)" });
  return out;
}
function doctor(root, settings = defaultSettingsPath()) {
  return [nodeCheck(), gitCheck(), configCheck(root), hooksCheck(settings), ...leftoverChecks(settings)];
}
function doctorCommand(root, args) {
  const i = args.indexOf("--settings");
  const checks = doctor(root, i >= 0 && args[i + 1] ? args[i + 1] : void 0);
  const failed = checks.filter((c) => c.status === "fail").length;
  const warned = checks.filter((c) => c.status === "warn").length;
  if (args.includes("--json")) {
    console.log(JSON.stringify({ version: VERSION, ok: failed === 0, checks }, null, 2));
    return failed ? 1 : 0;
  }
  console.log(`quietloop doctor (quietloop ${VERSION})`);
  for (const c of checks) {
    console.log(`  ${(c.status === "ok" ? "ok" : c.status === "warn" ? "WARN" : "FAIL").padEnd(4)}  ${c.name.padEnd(7)} ${c.detail}`);
    if (c.fix) console.log(`        fix: ${c.fix}`);
  }
  console.log(failed ? `RESULT: ${failed} problem(s) to fix${warned ? `, ${warned} warning(s)` : ""}` : warned ? `RESULT: OK, ${warned} warning(s)` : "RESULT: OK");
  return failed ? 1 : 0;
}

export {
  hooksCheck,
  doctor,
  doctorCommand
};
