// The repos quietloop has been used in, kept in ~/.quietloop. The hook before shell commands runs before anyone has
// allowed the command, so it may not simply open a folder the command names (`cd <folder> && npm test`): a git config,
// a link or a network path there could run a program or sign in to another computer. It follows `cd` only into the
// session's own repo and these, decided from the path alone, and never starts git in the named folder.
import { lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { home } from "./stats.js";

const MAX = 200;
const file = (): string => path.join(home(), "repos.json");

function known(): string[] {
  try { const v: unknown = JSON.parse(readFileSync(file(), "utf8")); return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; } catch { return []; }
}

/** Called when quietloop runs in a repo: someone chose to use it there. */
export function rememberRepo(root: string): void {
  try {
    const full = path.resolve(root);
    const all = known();
    if (!all.includes(full)) writeFileSync(file(), JSON.stringify([...all, full].slice(-MAX)));
  } catch { /* a home folder that can't be written: `cd` is then not followed */ }
}

const onNetwork = (p: string): boolean => /^[\\/]{2}/.test(p);
/** A real folder, not a link or a junction to one. */
const plainFolder = (p: string): boolean => lstatSync(p).isDirectory();
const exists = (p: string): boolean => lstatSync(p, { throwIfNoEntry: false }) !== undefined;

/**
 * The repo that holds `target` and the folder within it, when that repo is the session's or a known one. Null for
 * every other folder, for one reached through a link, and for one in another repo inside it.
 */
export function placeIn(target: string, session: { root: string; prefix: string; cwd: string } | null): { root: string; prefix: string } | null {
  if (onNetwork(target)) return null;
  const roots = known().map((r) => ({ at: r, root: r }));
  if (session) {
    roots.push({ at: path.resolve(session.root), root: session.root });
    // The session's folder can be spelled differently from git's answer (a linked or shortened temp folder).
    const at = path.resolve(session.cwd, ...session.prefix.split("/").filter(Boolean).map(() => ".."));
    try { if (realpathSync.native(at) === realpathSync.native(session.root)) roots.push({ at, root: session.root }); } catch { /* git's spelling only */ }
  }
  const inside = roots.map((r) => ({ ...r, rel: path.relative(r.at, target) }))
    .filter((r) => !onNetwork(r.at) && !path.isAbsolute(r.rel) && r.rel.split(path.sep)[0] !== "..")
    .sort((a, b) => a.rel.length - b.rel.length)[0];
  if (!inside) return null;
  try {
    let at = inside.at;
    if (!plainFolder(at)) return null;
    for (const part of inside.rel.split(path.sep).filter(Boolean)) {
      at = path.join(at, part);
      if (!plainFolder(at) || exists(path.join(at, ".git"))) return null;
    }
  } catch { return null; }
  return { root: inside.root, prefix: inside.rel.split(path.sep).join("/") };
}
