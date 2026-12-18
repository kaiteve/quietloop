// The hook commands must work in a shell that has no `node` on PATH (a GUI-launched editor, a minimal shell).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "quietloop.mjs");
const HOME = mkdtempSync(path.join(tmpdir(), "ql-hnp-home-"));
const BASE = { ...process.env, QUIETLOOP_HOME: HOME, DO_NOT_TRACK: "1", CI: "" };

function install() {
  const dir = mkdtempSync(path.join(tmpdir(), "ql-hnp-"));
  const file = path.join(dir, "settings.json");
  assert.equal(spawnSync(process.execPath, [BIN, "hooks", "install", "--settings", file], { env: BASE }).status, 0);
  return { dir, settings: JSON.parse(readFileSync(file, "utf8")) };
}
const commands = (s) => Object.values(s.hooks).flat().flatMap((g) => g.hooks.map((h) => h.command));

test("hook commands start with the absolute path of the node that installed them", () => {
  const { dir, settings } = install();
  try {
    const all = commands(settings);
    assert.equal(all.length, 3);
    const node = process.execPath.replace(/\\/g, "/");
    for (const c of all) assert.ok(c.startsWith(`"${node}" "`), `not an absolute node path: ${c}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a hook command runs in a shell that has no node on PATH", () => {
  const { dir, settings } = install();
  try {
    const env = Object.fromEntries(Object.entries(BASE).filter(([k]) => k.toLowerCase() !== "path"));
    env.PATH = dir; // a folder with nothing in it
    const turnStart = commands(settings).find((c) => c.endsWith("hook turn-start"));
    const r = spawnSync(turnStart, { shell: true, cwd: dir, env, input: "{}", encoding: "utf8" });
    assert.equal(r.status, 0, `${r.stderr}${r.stdout}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
