// quietloop as a Claude Code plugin. An older quietloop in the user's settings can't know about the plugin, so the
// plugin's hooks are the ones that step aside: a turn is checked once.
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { defaultSettingsPath, installedHookCommands, parseHookCommand, usesQuietloop } from "./hook.js";
import { packageRoot, VERSION } from "./meta.js";
import { home } from "./stats.js";

const EVENTS: Record<string, string> = { "turn-start": "UserPromptSubmit", stop: "Stop", "pre-command": "PreToolUse" };
const real = (p: string): string => { try { return realpathSync(p); } catch { return path.resolve(p); } };

/** Did Claude Code start this process from the plugin (and not from a hook in a settings file)? */
export const runsAsPlugin = (): boolean => !!process.env.CLAUDE_PLUGIN_ROOT && real(process.env.CLAUDE_PLUGIN_ROOT) === real(packageRoot());

/** True when a working quietloop hook in the user's settings already handles this event. Project settings don't count:
 *  an agent can edit those, and could silence the plugin that way. */
export function stepsAside(sub: string): boolean {
  if (!runsAsPlugin()) return false;
  try {
    return (installedHookCommands()[EVENTS[sub]] ?? []).some((c) => {
      const h = parseHookCommand(c);
      return h?.sub === sub && existsSync(h.bin) && (!/[\\/]/.test(h.node) || existsSync(h.node));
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
    for (const pkg of [path.join(dir, "node_modules", "quietloop", "package.json"), path.join(path.dirname(real(link)), "..", "package.json")]) {
      try {
        const p = JSON.parse(readFileSync(pkg, "utf8")) as { name?: string; version?: string };
        if (p.name === "quietloop" && p.version) return older(p.version, VERSION) ? p.version : null;
      } catch { /* not there */ }
    }
    return null;
  }
  return null;
}

/** What the user should clean up, told once per session. Kept outside the repo: the older hook writes the repo's state
 *  at the same moment. */
export function pluginNotice(cwd: string | undefined, sessionId = "default"): string | null {
  if (!runsAsPlugin() || !usesQuietloop(cwd)) return null;
  const notes: string[] = [];
  if (Object.keys(EVENTS).some(stepsAside)) notes.push(`older quietloop hooks in ${defaultSettingsPath()} are used instead of the plugin's. Run \`quietloop hooks uninstall\` to let the plugin take over.`);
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
