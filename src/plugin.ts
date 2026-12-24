// quietloop as a Claude Code plugin. An older quietloop in the user's settings can't know about the plugin, so the
// plugin's hooks are the ones that step aside: a turn is checked once.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { sha256 } from "./config.js";
import { defaultSettingsPath, installedHookCommands, parseHookCommand, rootFor, usesQuietloop } from "./hook.js";
import { hasState } from "./gate.js";
import { detectConfig } from "./init.js";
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

const listIn = (file: string): string[] => {
  try { const v: unknown = JSON.parse(readFileSync(file, "utf8")); return Array.isArray(v) ? v.map(String) : []; } catch { return []; }
};

/** A file per repo that got the hint: sessions that start at the same moment would overwrite each other's list. */
const hintMark = (dir: string): string => path.join(home(), "setup-hints", sha256(dir).slice(0, 24));

/** True for the one process that gets to mark it. Throws when it can't be written: what can't be remembered is not shown. */
function claim(dir: string): boolean {
  const file = hintMark(dir);
  mkdirSync(path.dirname(file), { recursive: true });
  try { writeFileSync(file, "", { flag: "wx" }); return true; } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw e;
  }
}

/** The plugin does nothing in a repo without a config, so a new user sees nothing. Says once per repo (its worktrees
 *  count as the same one) how to start, when there are checks to run. Only `~/.quietloop` remembers it, never the repo. */
function setupHint(cwd: string | undefined): string | null {
  const root = rootFor(cwd);
  if (!root || hasState(root)) return null; // with state but no config: a person removed it
  if (existsSync(hintMark(root))) return null;
  let checks: string[];
  try { checks = Object.keys(detectConfig(root)?.gates ?? {}); } catch { return null; } // for example a broken package.json
  if (!checks.length) return null;
  const common = spawnSync("git", ["rev-parse", "--git-common-dir"], { cwd: root, encoding: "utf8" });
  const repo = common.status === 0 ? real(path.resolve(root, common.stdout.trim())) : root;
  const first = claim(repo);
  if (repo !== root) claim(root); // the next message here then needs no git
  if (!first) return null;
  return `quietloop: this repo has checks (${checks.join(", ")}), but quietloop is not set up here yet, so it does nothing. Type /quietloop:setup to see what it would change. This is shown once per repo.`;
}

/** What the user should clean up, told once per session. Kept outside the repo: the older hook writes the repo's state
 *  at the same moment. */
export function pluginNotice(cwd: string | undefined, sessionId = "default"): string | null {
  if (!runsAsPlugin()) return null;
  if (!usesQuietloop(cwd)) return setupHint(cwd);
  const notes: string[] = [];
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
