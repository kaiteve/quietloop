// `quietloop setup`: init, agent rules and hooks in one command, after showing what it will change.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "quietloop.mjs");
const HOME = mkdtempSync(path.join(tmpdir(), "ql-setup-home-"));
const ENV = { ...process.env, QUIETLOOP_HOME: HOME, DO_NOT_TRACK: "1", CI: "", QUIETLOOP_MCP: "", QUIETLOOP_POLICY_SHA256: "" };

// A fresh repository: one npm script, no quietloop config, no agent rules.
function fresh() {
  const dir = mkdtempSync(path.join(tmpdir(), "ql-setup-"));
  const sh = (...a) => spawnSync("git", a, { cwd: dir });
  sh("init", "-q"); sh("config", "user.email", "t@example.com"); sh("config", "user.name", "t");
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "demo", version: "1.0.0", scripts: { test: "node -e \"process.exit(0)\"" } }));
  sh("add", "-A"); sh("commit", "-qm", "init");
  return dir;
}
const using = (fn) => () => { const dir = fresh(); try { fn(dir, path.join(dir, "settings.json")); } finally { rmSync(dir, { recursive: true, force: true }); } };
const setup = (dir, settings, ...extra) => spawnSync(process.execPath, [BIN, "setup", "--settings", settings, ...extra], { cwd: dir, encoding: "utf8", env: ENV, input: "" });

test("--dry-run shows what it would change and changes nothing", using((dir, settings) => {
  const r = setup(dir, settings, "--dry-run");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /config/i);
  assert.match(r.stdout, /AGENTS\.md/);
  assert.match(r.stdout, /hooks/i);
  assert.equal(existsSync(path.join(dir, ".claude", "gates.json")), false);
  assert.equal(existsSync(path.join(dir, "AGENTS.md")), false);
  assert.equal(existsSync(settings), false);
}));

test("without --yes and without a terminal it applies nothing and says how to", using((dir, settings) => {
  const r = setup(dir, settings);
  assert.equal(r.status, 2);
  assert.match(r.stdout + r.stderr, /--yes/);
  assert.equal(existsSync(path.join(dir, ".claude", "gates.json")), false);
  assert.equal(existsSync(settings), false);
}));

test("--yes sets up a fresh repo and reaches a first pass, then shows the cache working", using((dir, settings) => {
  const r = setup(dir, settings, "--yes");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(existsSync(path.join(dir, ".claude", "gates.json")) || existsSync(path.join(dir, "quietloop.yml")));
  assert.match(readFileSync(path.join(dir, "AGENTS.md"), "utf8"), /quietloop/);
  assert.match(readFileSync(settings, "utf8"), /hook stop/);
  assert.match(r.stdout, /first run:\s+PASS/i);
  assert.match(r.stdout, /second run:.*skipped/i);
  assert.match(r.stdout, /RESULT: .*set up/i);
}));

test("running it again has nothing to change", using((dir, settings) => {
  setup(dir, settings, "--yes");
  const r = setup(dir, settings, "--yes");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /nothing to change/i);
}));

test("--no-run sets up without running the checks", using((dir, settings) => {
  const r = setup(dir, settings, "--yes", "--no-run");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /first run/i);
  assert.ok(existsSync(settings));
}));

test("a repo it cannot detect checks for is reported, not half set up", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ql-setup-empty-"));
  try {
    spawnSync("git", ["init", "-q"], { cwd: dir });
    const settings = path.join(dir, "settings.json");
    const r = setup(dir, settings, "--yes");
    assert.equal(r.status, 2);
    assert.match(r.stdout + r.stderr, /package\.json|pyproject/);
    assert.equal(existsSync(settings), false, "hooks must not be installed when the repo cannot be set up");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a failing first run is shown with its failures and exits 1", using((dir, settings) => {
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "demo", version: "1.0.0", scripts: { test: "node -e \"console.log('boom: expected 1 to equal 2');process.exit(1)\"" } }));
  const r = setup(dir, settings, "--yes");
  assert.equal(r.status, 1);
  assert.match(r.stdout, /first run:\s+FAIL/i);
  assert.match(r.stdout, /boom/);
}));

const project = (dir) => path.join(dir, ".claude", "settings.json");
const MARKET = { source: { source: "github", repo: "litsense-labs/quietloop" } };

test("--plugin leaves the hooks to the plugin and offers the marketplace, which --team adds", using((dir, settings) => {
  const shown = setup(dir, settings, "--plugin", "--dry-run");
  assert.doesNotMatch(shown.stdout, /hooks/i);
  assert.match(shown.stdout, /optional.*--team/i);
  assert.equal(existsSync(project(dir)), false);

  setup(dir, settings, "--plugin", "--yes", "--no-run");
  assert.equal(existsSync(settings), false, "no hooks");
  assert.equal(existsSync(project(dir)), false, "--yes alone does not change the shared settings");

  writeFileSync(project(dir), JSON.stringify({ model: "x", extraKnownMarketplaces: { other: MARKET } }));
  const r = setup(dir, settings, "--plugin", "--team", "--yes", "--no-run");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(JSON.parse(readFileSync(project(dir), "utf8")), { model: "x", extraKnownMarketplaces: { other: MARKET, quietloop: MARKET } });
  assert.doesNotMatch(setup(dir, settings, "--plugin", "--dry-run").stdout, /--team/, "already there");
}));

test("the marketplace is not offered without the plugin", using((dir, settings) => {
  assert.doesNotMatch(setup(dir, settings, "--dry-run").stdout, /--team/);
}));

test("--team with unreadable project settings changes nothing at all", using((dir, settings) => {
  mkdirSync(path.join(dir, ".claude"));
  for (const text of ["{ broken", "[]", "{\"extraKnownMarketplaces\": []}"]) {
    writeFileSync(project(dir), text);
    const r = setup(dir, settings, "--plugin", "--team", "--yes", "--no-run");
    assert.equal(r.status, 2, text);
    assert.match(r.stderr, /settings\.json/);
    assert.equal(readFileSync(project(dir), "utf8"), text);
    assert.equal(existsSync(path.join(dir, "AGENTS.md")), false);
  }
}));

test("npm's placeholder test script is not taken for a check", using((dir, settings) => {
  const scripts = { test: "echo \"Error: no test specified\" && exit 1" };
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "demo", scripts }));
  assert.equal(setup(dir, settings, "--yes").status, 2);
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "demo", scripts: { ...scripts, lint: "node -e 0", "test:unit": "node -e 0" } }));
  const r = setup(dir, settings, "--yes");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(JSON.parse(readFileSync(path.join(dir, ".claude", "gates.json"), "utf8")).gates.test.cmd, "npm run test:unit");
}));
