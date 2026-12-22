// A throwaway repo for a test, and the built quietloop run inside it.
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "bin", "quietloop.mjs");
const HOME = mkdtempSync(path.join(tmpdir(), "ql-home-"));
const ENV = { ...process.env, QUIETLOOP_HOME: HOME, DO_NOT_TRACK: "1", CI: "", GITHUB_ACTIONS: "", GITHUB_OUTPUT: "", GITHUB_STEP_SUMMARY: "", GITHUB_BASE_REF: "", GITHUB_EVENT_NAME: "", RUNNER_TEMP: "", QUIETLOOP_MCP: "", QUIETLOOP_POLICY_SHA256: "" };

export const write = (dir, file, text) => { mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); writeFileSync(path.join(dir, file), text); };
export const git = (dir, ...a) => spawnSync("git", a, { cwd: dir, encoding: "utf8" });
export const commit = (dir, msg) => { git(dir, "add", "-A"); git(dir, "commit", "-qm", msg); };
export const ql = (dir, ...args) => spawnSync(process.execPath, [BIN, ...args], { cwd: dir, encoding: "utf8", env: ENV });

/** A test body working in a new repo on `main` holding `files`, removed afterwards. */
export const using = (files, fn) => () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ql-repo-"));
  try {
    git(dir, "init", "-q", "-b", "main"); git(dir, "config", "user.email", "t@example.com"); git(dir, "config", "user.name", "t");
    write(dir, ".gitignore", ".claude/state/\nreport.xml\n");
    for (const [f, text] of Object.entries(files)) write(dir, f, text);
    commit(dir, "init");
    fn(dir);
  } finally { rmSync(dir, { recursive: true, force: true }); }
};
