// The pre-command hook: a raw check command that a configured job already covers is stopped before it runs,
// with the quietloop command to use instead. When in doubt the command is let through.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "quietloop.mjs");
const ENV = { ...process.env, QUIETLOOP_HOME: mkdtempSync(path.join(tmpdir(), "ql-redirect-home-")) };
const git = (cwd, ...a) => spawnSync("git", a, { cwd, encoding: "utf8" });

const YML = (extra = "") => `version: 1
jobs:
  unit:
    adapter: vitest
  types:
    adapter: tsc
  style:
    run: ["npx", "eslint", "."]
  py:
    adapter: junit
    with:
      run: ["python", "-m", "pytest", "-q", "--junitxml=out.xml"]
      report: out.xml
  web-lint:
    adapter: npm-script
    with: { script: lint }
    cwd: web
${extra}`;

function repo(config = YML(), file = "quietloop.yml") {
  const dir = mkdtempSync(path.join(tmpdir(), "ql-redirect-"));
  git(dir, "init", "-q");
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "t");
  mkdirSync(path.join(dir, "web"), { recursive: true });
  mkdirSync(path.join(dir, ".claude"), { recursive: true });
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ scripts: { test: "vitest run", "type-check": "tsc --noEmit", lint: "eslint . --max-warnings 0" } }));
  writeFileSync(path.join(dir, "web/package.json"), JSON.stringify({ scripts: { lint: "biome check" } }));
  if (config !== null) writeFileSync(path.join(dir, file), config);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "base");
  return dir;
}

/** Runs the hook as Claude Code does; returns the deny reason, or null when the command is let through. */
function ask(dir, command, { tool = "Bash", cwd = dir } = {}) {
  const r = spawnSync(process.execPath, [BIN, "hook", "pre-command"], {
    cwd: dir, encoding: "utf8", env: ENV, input: JSON.stringify({ session_id: "s1", cwd, tool_name: tool, tool_input: { command } }),
  });
  assert.equal(r.status, 0, r.stderr);
  if (!r.stdout) return null;
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.hookEventName, "PreToolUse");
  assert.equal(out.permissionDecision, "deny");
  return out.permissionDecisionReason;
}

const withRepo = (fn, config, file) => () => {
  const dir = repo(config, file);
  try { fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
};

test("a raw check that a job covers is stopped and names that job", withRepo((dir) => {
  const cases = {
    "npm test": "unit",
    "npm run test": "unit",
    "npx vitest run": "unit",
    "npx tsc --noEmit": "types",
    "npm run type-check": "types",
    "npx eslint .": "style",
    "pytest": "py",
    "pytest -q": "py",
    "npm test 2>&1 | tail -20": "unit",
    "CI=1 timeout 600 npm test": "unit",
    "git add -A && npm test": "unit",
    "npm run type-check && npm test": "types unit",
  };
  for (const [command, jobs] of Object.entries(cases)) {
    const reason = ask(dir, command);
    assert.ok(reason, command);
    assert.ok(reason.includes(`quietloop run ${jobs}\``), `${command}: ${reason}`);
    assert.match(reason, /QUIETLOOP_RAW=1/);
  }
  assert.ok(ask(dir, "npm test", { tool: "PowerShell" }));
  assert.ok(ask(dir, "npm run lint", { cwd: path.join(dir, "web") }).includes("quietloop run web-lint`"));
}));

test("anything else runs: not covered, a different operation, or not a check", withRepo((dir) => {
  for (const command of [
    "quietloop run unit",
    "npm run build", // no job builds
    "npm run lint", // at the root, no job runs this script
    "npm run test:integration",
    "npm test -- --watch",
    "npx vitest run src/a.test.ts",
    "npx eslint --fix .",
    "npx tsc --noEmit -p tsconfig.other.json",
    "ruff format",
    "pytest -k slow",
    "QUIETLOOP_RAW=1 npm test",
    "cd web && npm test",
    'echo "npm test"',
    "git status",
  ]) assert.equal(ask(dir, command), null, command);
  assert.equal(ask(dir, "npm test", { tool: "Read" }), null);
}));

test("legacy gates.json shell gates are covered too", withRepo((dir) => {
  assert.ok(ask(dir, "npm run lint").includes("quietloop run lint`"));
}, JSON.stringify({ gates: { lint: "npm run lint" }, profiles: { quick: ["lint"] } }), ".claude/gates.json"));

test("no config, a broken config or a repo without git: the command runs", () => {
  for (const config of [null, "version: 1\njobs: [", ]) {
    const dir = repo(config);
    try { assert.equal(ask(dir, "npm test"), null); } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  const plain = mkdtempSync(path.join(tmpdir(), "ql-redirect-plain-"));
  try { assert.equal(ask(plain, "npm test"), null); } finally { rmSync(plain, { recursive: true, force: true }); }
});

test("hook.redirect or hook.enabled false switches it off, once committed", () => {
  for (const off of ["hook: { redirect: false }\n", "hook: { enabled: false }\n"]) {
    const committed = repo(YML(off));
    const uncommitted = repo();
    try {
      assert.equal(ask(committed, "npm test"), null, off);
      writeFileSync(path.join(uncommitted, "quietloop.yml"), YML(off)); // edited during the work: still on
      assert.ok(ask(uncommitted, "npm test"), off);
    } finally { rmSync(committed, { recursive: true, force: true }); rmSync(uncommitted, { recursive: true, force: true }); }
  }
});

test("hooks install adds the pre-command hook once and uninstall removes it, keeping other hooks", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ql-redirect-settings-"));
  const file = path.join(dir, "settings.json");
  const theirs = { matcher: "Bash", hooks: [{ type: "command", command: "other-tool" }] };
  writeFileSync(file, JSON.stringify({ hooks: { PreToolUse: [theirs] } }));
  const hooks = (sub) => spawnSync(process.execPath, [BIN, "hooks", sub, "--settings", file], { encoding: "utf8", env: ENV });
  const read = () => JSON.parse(readFileSync(file, "utf8")).hooks;
  try {
    hooks("install");
    hooks("install");
    const pre = read().PreToolUse;
    assert.equal(pre.length, 2);
    assert.deepEqual(pre[0], theirs);
    assert.equal(pre[1].matcher, "Bash|PowerShell");
    assert.match(pre[1].hooks[0].command, /quietloop\.mjs" hook pre-command$/);
    hooks("uninstall");
    assert.deepEqual(read(), { PreToolUse: [theirs] });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
