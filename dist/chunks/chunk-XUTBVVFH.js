// quietloop 0.24.0: built from src/ by scripts/build.mjs. Do not edit; edit src/ and run npm run build.
import { createRequire as __qlCreateRequire } from "node:module";
const require = __qlCreateRequire(import.meta.url);
import {
  home
} from "./chunk-OOJFQNHP.js";

// src/known-repos.ts
import { lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
var MAX = 200;
var file = () => path.join(home(), "repos.json");
function known() {
  try {
    const v = JSON.parse(readFileSync(file(), "utf8"));
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}
function rememberRepo(root) {
  try {
    const full = path.resolve(root);
    const all = known();
    if (!all.includes(full)) writeFileSync(file(), JSON.stringify([...all, full].slice(-MAX)));
  } catch {
  }
}
var onNetwork = (p) => /^[\\/]{2}/.test(p);
var plainFolder = (p) => lstatSync(p).isDirectory();
var exists = (p) => lstatSync(p, { throwIfNoEntry: false }) !== void 0;
function placeIn(target, session) {
  if (onNetwork(target)) return null;
  const roots = known().map((r) => ({ at: r, root: r }));
  if (session) {
    roots.push({ at: path.resolve(session.root), root: session.root });
    const at = path.resolve(session.cwd, ...session.prefix.split("/").filter(Boolean).map(() => ".."));
    try {
      if (realpathSync.native(at) === realpathSync.native(session.root)) roots.push({ at, root: session.root });
    } catch {
    }
  }
  const inside = roots.map((r) => ({ ...r, rel: path.relative(r.at, target) })).filter((r) => !onNetwork(r.at) && !path.isAbsolute(r.rel) && r.rel.split(path.sep)[0] !== "..").sort((a, b) => a.rel.length - b.rel.length)[0];
  if (!inside) return null;
  try {
    let at = inside.at;
    if (!plainFolder(at)) return null;
    for (const part of inside.rel.split(path.sep).filter(Boolean)) {
      at = path.join(at, part);
      if (!plainFolder(at) || exists(path.join(at, ".git"))) return null;
    }
  } catch {
    return null;
  }
  return { root: inside.root, prefix: inside.rel.split(path.sep).join("/") };
}

export {
  rememberRepo,
  placeIn
};
