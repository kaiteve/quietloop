// quietloop as a Claude Code plugin. An older quietloop in the user's settings can't know about the plugin, so the
// plugin's hooks are the ones that step aside: a turn is checked once.
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { defaultSettingsPath, installedHookCommands, parseHookCommand, rootFor, usesQuietloop } from "./hook.js";
import { packageRoot, VERSION } from "./meta.js";
import { home } from "./stats.js";

const EVENTS: Record<string, string> = { "turn-start": "UserPromptSubmit", stop: "Stop", "pre-command": "PreToolUse" };
const real = (p: string): string => { try { return realpathSync.native(p); } catch { return path.resolve(p); } };

/** Did Claude Code start this process from the plugin (and not from a hook in a settings file)? */
export const runsAsPlugin = (): boolean => !!process.env.CLAUDE_PLUGIN_ROOT && real(process.env.CLAUDE_PLUGIN_ROOT) === real(packageRoot());

/** The version of the quietloop package a bin/quietloop.mjs belongs to, or null when it is something else. */
function packageOf(bin: string): string | null {
  try {
    const p = JSON.parse(readFileSync(path.join(path.dirname(real(bin)), "..", "package.json"), "utf8")) as { name?: string; version?: string };
    return p.name === "quietloop" && p.version ? p.version : null;
  } catch { return null; }
}

/** Is a folder on the way to this file, as written or with links followed, the given one? Folders are compared, not
 *  their names: one folder can have several (a link in the repo, /var on macOS, short names on Windows). */
const isInside = (file: string, dir: string): boolean => {
  const target = real(dir);
  return [path.resolve(file), real(file)].some((f) => {
    for (let p = f; ; p = path.dirname(p)) {
      if (real(p) === target) return true;
      if (path.dirname(p) === p) return false;
    }
  });
};

/** True when a working quietloop hook in the user's settings already handles this event. Settings inside the repo don't
 *  count, also when CLAUDE_CONFIG_DIR points there: an agent can edit those, and could silence the plugin that way.
 *  (Someone who can edit the user's own settings can switch the plugin off, so nothing is gained there.) */
export function stepsAside(sub: string, cwd?: string): boolean {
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
  } catch { return false; } // unreadable settings: check rather than not
}

const older = (a: string, b: string): boolean => {
  const [x, y] = [a, b].map((v) => v.split("-")[0].split(".").map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
  return false;
};

/** The version of the first `quietloop` on the PATH, when it is an npm install older than this one. A plugin's own
 *  command comes after the user's PATH, so that older one is what `quietloop` runs. */
export function olderGlobal(): string | null {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
    const link = ["quietloop", "quietloop.cmd"].map((f) => path.join(dir, f)).find((f) => existsSync(f));
    if (!link) continue;
    // Windows: a script beside node_modules. Elsewhere: a link to <package>/bin/quietloop.mjs.
    const version = packageOf(path.join(dir, "node_modules", "quietloop", "bin", "quietloop.mjs")) ?? packageOf(link);
    return version && older(version, VERSION) ? version : null;
  }
  return null;
}

/** What the user should clean up, told once per session. Kept outside the repo: the older hook writes the repo's state
 *  at the same moment. */
export function pluginNotice(cwd: string | undefined, sessionId = "default"): string | null {
  if (!runsAsPlugin() || !usesQuietloop(cwd)) return null;
  const notes: string[] = [];
  if (Object.keys(EVENTS).some((sub) => stepsAside(sub, cwd))) notes.push(`older quietloop hooks in ${defaultSettingsPath()} are used instead of the plugin's. Run \`quietloop hooks uninstall\` to let the plugin take over.`);
  const old = olderGlobal();
  if (old) notes.push(`the \`quietloop\` command on your PATH is ${old}, older than the plugin (${VERSION}). Run \`npm install -g quietloop\` to update it, or \`npm uninstall -g quietloop\` to use the plugin's.`);
  if (!notes.length) return null;
  const file = path.join(home(), "plugin-notices.json");
  let told: string[] = [];
  try { const v: unknown = JSON.parse(readFileSync(file, "utf8")); if (Array.isArray(v)) told = v.map(String); } catch { /* first time */ }
  if (told.includes(sessionId)) return null;
  writeFileSync(file, JSON.stringify([...told, sessionId].slice(-50)));
  return `quietloop: ${notes.join("\nquietloop: ")}`;
}
