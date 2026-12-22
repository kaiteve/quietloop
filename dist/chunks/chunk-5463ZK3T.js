// quietloop 0.24.0: built from src/ by scripts/build.mjs. Do not edit; edit src/ and run npm run build.
import { createRequire as __qlCreateRequire } from "node:module";
const require = __qlCreateRequire(import.meta.url);
import {
  defaultSettingsPath,
  installedHookCommands,
  parseHookCommand,
  rootFor,
  usesQuietloop
} from "./chunk-KUM3T64Y.js";
import {
  home
} from "./chunk-FBEUBOOK.js";
import {
  VERSION,
  packageRoot
} from "./chunk-UWR2MYCX.js";

// src/plugin.ts
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
var EVENTS = { "turn-start": "UserPromptSubmit", stop: "Stop", "pre-command": "PreToolUse" };
var real = (p) => {
  try {
    return realpathSync(p);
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
var isInside = (file, dir) => [path.resolve(file), path.join(real(path.dirname(file)), path.basename(file)), real(file)].some((f) => [path.resolve(dir), real(dir)].some((d) => {
  const rel = path.relative(d, f);
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}));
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
function pluginNotice(cwd, sessionId = "default") {
  if (!runsAsPlugin() || !usesQuietloop(cwd)) return null;
  const notes = [];
  if (Object.keys(EVENTS).some((sub) => stepsAside(sub, cwd))) notes.push(`older quietloop hooks in ${defaultSettingsPath()} are used instead of the plugin's. Run \`quietloop hooks uninstall\` to let the plugin take over.`);
  const old = olderGlobal();
  if (old) notes.push(`the \`quietloop\` command on your PATH is ${old}, older than the plugin (${VERSION}). Run \`npm install -g quietloop\` to update it, or \`npm uninstall -g quietloop\` to use the plugin's.`);
  if (!notes.length) return null;
  const file = path.join(home(), "plugin-notices.json");
  let told = [];
  try {
    const v = JSON.parse(readFileSync(file, "utf8"));
    if (Array.isArray(v)) told = v.map(String);
  } catch {
  }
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
