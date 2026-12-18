// `quietloop doctor`: checks node, git, the config and the Claude Code hooks; every problem prints its fix.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "quietloop.mjs");
const HOME = mkdtempSync(path.join(tmpdir(), "ql-doctor-home-"));
const ENV = { ...process.env, QUIETLOOP_HOME: HOME, DO_NOT_TRACK: "1", CI: "", QUIETLOOP_MCP: "", QUIETLOOP_POLICY_SHA256: "" };

function repo(config = { gates: { test: "node -e 0" }, profiles: { quick: ["test"], full: ["test"] } }) {
  const dir = mkdtempSync(path.join(tmpdir(), "ql-doctor-"));
  const sh = (...a) => spawnSync("git", a, { cwd: dir });
  sh("init", "-q"); sh("config", "user.email", "t@example.com"); sh("config", "user.name", "t");
  mkdirSync(path.join(dir, ".claude"));
  writeFileSync(path.join(dir, ".gitignore"), ".claude/state/\n");
  if (config) writeFileSync(path.join(dir, ".claude", "gates.json"), typeof config === "string" ? config : JSON.stringify(config));
  sh("add", "-A"); sh("commit", "-qm", "init");
  return dir;
}
const using = (fn, config) => () => { const dir = repo(config); try { fn(dir, path.join(dir, "settings.json")); } finally { rmSync(dir, { recursive: true, force: true }); } };
const doctor = (dir, settings, ...extra) => spawnSync(process.execPath, [BIN, "doctor", "--settings", settings, ...extra], { cwd: dir, encoding: "utf8", env: ENV });
const install = (dir, settings) => spawnSync(process.execPath, [BIN, "hooks", "install", "--settings", settings], { cwd: dir, env: ENV });

test("a healthy setup passes every check", using((dir, settings) => {
  install(dir, settings);
  const r = doctor(dir, settings);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  for (const name of ["node", "git", "config", "hooks"]) assert.match(r.stdout, new RegExp(`ok\\s+${name}\\b`));
  assert.doesNotMatch(r.stdout, /WARN|FAIL/);
}));

test("hooks that are not installed are a warning with the fix", using((dir, settings) => {
  const r = doctor(dir, settings);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /WARN\s+hooks/);
  assert.match(r.stdout, /fix: quietloop hooks install/);
}));

test("an invalid config fails, shows the error and the fix", using((dir, settings) => {
  install(dir, settings);
  const r = doctor(dir, settings);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FAIL\s+config/);
  assert.match(r.stdout, /fix: .*quietloop validate/);
}, "{ this is not json"));

test("a repo with no config is a warning that names quietloop init", using((dir, settings) => {
  rmSync(path.join(dir, ".claude", "gates.json"));
  install(dir, settings);
  const r = doctor(dir, settings);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /WARN\s+config/);
  assert.match(r.stdout, /fix: quietloop init/);
}));

test("a hook that points at a quietloop that is gone fails", using((dir, settings) => {
  install(dir, settings);
  const s = JSON.parse(readFileSync(settings, "utf8"));
  for (const g of s.hooks.Stop) for (const h of g.hooks) h.command = h.command.replace(/quietloop\.mjs/, "gone-quietloop.mjs");
  writeFileSync(settings, JSON.stringify(s));
  const r = doctor(dir, settings);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FAIL\s+hooks/);
  assert.match(r.stdout, /fix: quietloop hooks install/);
}));

test("a hook that relies on node being on the PATH is a warning", using((dir, settings) => {
  install(dir, settings);
  const s = JSON.parse(readFileSync(settings, "utf8"));
  for (const ev of Object.values(s.hooks)) for (const g of ev) for (const h of g.hooks) h.command = h.command.replace(/^"[^"]+" /, "node ");
  writeFileSync(settings, JSON.stringify(s));
  const r = doctor(dir, settings);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /WARN\s+hooks/);
  assert.match(r.stdout, /PATH/);
  assert.match(r.stdout, /fix: quietloop hooks install/);
}));

test("only some of the hooks installed is a warning", using((dir, settings) => {
  install(dir, settings);
  const s = JSON.parse(readFileSync(settings, "utf8"));
  delete s.hooks.PreToolUse;
  writeFileSync(settings, JSON.stringify(s));
  const r = doctor(dir, settings);
  assert.match(r.stdout, /WARN\s+hooks/);
  assert.match(r.stdout, /pre-command/);
}));

test("outside a git repository it still checks node and the hooks", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ql-doctor-norepo-"));
  try {
    const settings = path.join(dir, "settings.json");
    install(dir, settings);
    const r = doctor(dir, settings);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /ok\s+hooks/);
    assert.match(r.stdout, /WARN\s+repo/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("--json lists every check with its status and fix", using((dir, settings) => {
  const r = doctor(dir, settings, "--json");
  const j = JSON.parse(r.stdout);
  assert.equal(j.ok, true);
  const hooks = j.checks.find((c) => c.name === "hooks");
  assert.equal(hooks.status, "warn");
  assert.equal(hooks.fix, "quietloop hooks install");
}));
