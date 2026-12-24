// quietloop 0.24.0: built from src/ by scripts/build.mjs. Do not edit; edit src/ and run npm run build.
import { createRequire as __qlCreateRequire } from "node:module";
const require = __qlCreateRequire(import.meta.url);
import {
  defaultSettingsPath,
  installedHookCommands,
  parseHookCommand,
  rootFor,
  usesQuietloop
} from "./chunk-UBOX432N.js";
import {
  detectConfig
} from "./chunk-LJFRBOYM.js";
import {
  hasState
} from "./chunk-QR6T3HZ7.js";
import {
  VERSION,
  packageRoot
} from "./chunk-UWR2MYCX.js";
import {
  home
} from "./chunk-OOJFQNHP.js";
import {
  sha256
} from "./chunk-XML63HOA.js";

// src/plugin.ts
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
var EVENTS = { "turn-start": "UserPromptSubmit", stop: "Stop", "pre-command": "PreToolUse" };
var real = (p) => {
  try {
    return realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
};
var runsAsPlugin = () => !!process.env.CLAUDE_PLUGIN_ROOT && real(process.env.CLAUDE_PLUGIN_ROOT) === real(packageRoot());
function packageOf(bin) {
  try {
    const p = JSON.parse(readFileSync(path.join(path.dirname(real(bin)), "..", "package.json"), "utf8"));
    return p.name === "quietloop" && p.version ? p.version : null;
  } catch {
    return null;
  }
}
var isInside = (file, dir) => {
  const target = real(dir);
  return [path.resolve(file), real(file)].some((f) => {
    for (let p = f; ; p = path.dirname(p)) {
      if (real(p) === target) return true;
      if (path.dirname(p) === p) return false;
    }
  });
};
function stepsAside(sub, cwd) {
  if (!runsAsPlugin()) return false;
  try {
    const root = rootFor(cwd);
    if (root && isInside(defaultSettingsPath(), root)) return false;
    return (installedHookCommands()[EVENTS[sub]] ?? []).some((c) => {
      const h = parseHookCommand(c);
      if (h?.sub !== sub) return false;
      const files = /[\\/]/.test(h.node) ? [h.bin, h.node] : [h.bin];
      return files.every((f) => existsSync(f) && !(root && isInside(f, root))) && packageOf(h.bin) !== null;
    });
  } catch {
    return false;
  }
}
var older = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split("-")[0].split(".").map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
  return false;
};
function olderGlobal() {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
    const link = ["quietloop", "quietloop.cmd"].map((f) => path.join(dir, f)).find((f) => existsSync(f));
    if (!link) continue;
    const version = packageOf(path.join(dir, "node_modules", "quietloop", "bin", "quietloop.mjs")) ?? packageOf(link);
    return version && older(version, VERSION) ? version : null;
  }
  return null;
}
var listIn = (file) => {
  try {
    const v = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
};
var hintMark = (dir) => path.join(home(), "setup-hints", sha256(dir).slice(0, 24));
function claim(dir) {
  const file = hintMark(dir);
  mkdirSync(path.dirname(file), { recursive: true });
  try {
    writeFileSync(file, "", { flag: "wx" });
    return true;
  } catch (e) {
    if (e.code === "EEXIST") return false;
    throw e;
  }
}
function setupHint(cwd) {
  const root = rootFor(cwd);
  if (!root || hasState(root)) return null;
  if (existsSync(hintMark(root))) return null;
  let checks;
  try {
    checks = Object.keys(detectConfig(root)?.gates ?? {});
  } catch {
    return null;
  }
  if (!checks.length) return null;
  const common = spawnSync("git", ["rev-parse", "--git-common-dir"], { cwd: root, encoding: "utf8" });
  const repo = common.status === 0 ? real(path.resolve(root, common.stdout.trim())) : root;
  const first = claim(repo);
  if (repo !== root) claim(root);
  if (!first) return null;
  return `quietloop: this repo has checks (${checks.join(", ")}), but quietloop is not set up here yet, so it does nothing. Type /quietloop:setup to see what it would change. This is shown once per repo.`;
}
function pluginNotice(cwd, sessionId = "default") {
  if (!runsAsPlugin()) return null;
  if (!usesQuietloop(cwd)) return setupHint(cwd);
  const notes = [];
  if (Object.keys(EVENTS).some((sub) => stepsAside(sub, cwd))) notes.push(`older quietloop hooks in ${defaultSettingsPath()} are used instead of the plugin's. Run \`quietloop hooks uninstall\` to let the plugin take over.`);
  const old = olderGlobal();
  if (old) notes.push(`the \`quietloop\` command on your PATH is ${old}, older than the plugin (${VERSION}). Run \`npm install -g quietloop\` to update it, or \`npm uninstall -g quietloop\` to use the plugin's.`);
  if (!notes.length) return null;
  const file = path.join(home(), "plugin-notices.json");
  const told = listIn(file);
  if (told.includes(sessionId)) return null;
  writeFileSync(file, JSON.stringify([...told, sessionId].slice(-50)));
  return `quietloop: ${notes.join("\nquietloop: ")}`;
}

export {
  runsAsPlugin,
  stepsAside,
  olderGlobal,
  pluginNotice
};
