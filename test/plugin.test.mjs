// The Claude Code plugin: its files match the npm package and the settings-file hooks, and its hooks step aside for older ones.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const BIN = path.join(ROOT, "bin", "quietloop.mjs");
const json = (f) => JSON.parse(readFileSync(f, "utf8"));
const pkg = json(path.join(ROOT, "package.json"));
const manifest = json(path.join(ROOT, ".claude-plugin", "plugin.json"));
const market = json(path.join(ROOT, ".claude-plugin", "marketplace.json"));
const pluginHooks = json(path.join(ROOT, "hooks", "hooks.json")).hooks;

/** A home folder, a repo with a check that writes a line to ran.txt, and an environment that uses that home. */
function world() {
  const dir = mkdtempSync(path.join(tmpdir(), "ql it's plugin-"));
  const home = path.join(dir, "home"), repo = path.join(dir, "repo"), claude = path.join(home, ".claude");
  mkdirSync(claude, { recursive: true }); mkdirSync(path.join(repo, ".claude"), { recursive: true });
  const sh = (...a) => spawnSync("git", a, { cwd: repo });
  sh("init", "-q"); sh("config", "user.email", "t@example.com"); sh("config", "user.name", "t");
  writeFileSync(path.join(repo, ".gitignore"), ".claude/state/\nran.txt\n");
  writeFileSync(path.join(repo, "check.cjs"), "require('fs').appendFileSync('ran.txt', 'x')\n");
  writeFileSync(path.join(repo, ".claude", "gates.json"), JSON.stringify({ gates: { test: "node check.cjs" }, profiles: { quick: ["test"], full: ["test"] } }));
  sh("add", "-A"); sh("commit", "-qm", "init");
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: claude, QUIETLOOP_HOME: path.join(dir, "ql"), DO_NOT_TRACK: "1", CI: "", QUIETLOOP_MCP: "", QUIETLOOP_POLICY_SHA256: "", CLAUDE_PLUGIN_ROOT: "" };
  return {
    dir, repo, env, claude, settings: path.join(claude, "settings.json"),
    ran: () => (existsSync(path.join(repo, "ran.txt")) ? readFileSync(path.join(repo, "ran.txt"), "utf8").length : 0),
    edit: () => writeFileSync(path.join(repo, "a.js"), `// ${Math.random()}\n`),
    cli: (...a) => spawnSync(process.execPath, [BIN, ...a], { cwd: repo, encoding: "utf8", env }),
    /** Runs a hook the way Claude Code runs the plugin's. */
    hook: (sub, id = "s1", extra = {}) => spawnSync(process.execPath, [BIN, "hook", sub], { cwd: repo, encoding: "utf8", env: { ...env, CLAUDE_PLUGIN_ROOT: ROOT, ...extra }, input: JSON.stringify({ cwd: repo, session_id: id }) }),
  };
}
const using = (fn) => () => { const w = world(); try { fn(w); } finally { rmSync(w.dir, { recursive: true, force: true }); } };
const enable = (w) => writeFileSync(w.settings, JSON.stringify({ ...(existsSync(w.settings) ? json(w.settings) : {}), enabledPlugins: { "quietloop@quietloop": true } }));

test("the plugin, the marketplace entry and the npm package agree", () => {
  assert.equal(manifest.version, pkg.version);
  assert.equal(manifest.name, "quietloop");
  assert.equal(market.plugins.length, 1);
  assert.equal(market.plugins[0].name, manifest.name);
  assert.deepEqual(market.plugins[0].source, { source: "npm", package: pkg.name });
  assert.equal(market.plugins[0].version, undefined); // plugin.json decides
});

test("every file the plugin needs is in the npm package", () => {
  for (const f of [".claude-plugin", "hooks", "bin", "dist", "skill"]) assert.ok(pkg.files.includes(f), `${f} is not in package.json files`);
  for (const s of manifest.skills) assert.ok(existsSync(path.join(ROOT, s, "SKILL.md")), s);
  const used = [...Object.values(manifest.mcpServers).flatMap((s) => s.args), ...Object.values(pluginHooks).flat().flatMap((g) => g.hooks.map((h) => h.command))];
  for (const m of used.join("\n").matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([^"\s]+)/g)) assert.ok(existsSync(path.join(ROOT, m[1])), m[1]);
});

test("the plugin has the same hooks as quietloop hooks install", using((w) => {
  assert.equal(w.cli("hooks", "install").status, 0);
  const shape = (hooks) => Object.fromEntries(Object.entries(hooks).map(([ev, groups]) => [ev, groups.map((g) => ({ matcher: g.matcher, hooks: g.hooks.map((h) => ({ type: h.type, timeout: h.timeout, sub: h.command.split(" hook ")[1] })) }))]));
  assert.deepEqual(shape(pluginHooks), shape(json(w.settings).hooks));
}));

test("the hook commands run from a folder with a space and an apostrophe", using((w) => {
  const copy = path.join(w.dir, "plugin copy");
  for (const f of ["bin", "dist", "package.json"]) cpSync(path.join(ROOT, f), path.join(copy, f), { recursive: true });
  for (const { command } of Object.values(pluginHooks).flat().flatMap((g) => g.hooks)) {
    if (command.endsWith(" stop")) w.edit(); // a change made during the turn
    const r = spawnSync(command.replaceAll("${CLAUDE_PLUGIN_ROOT}", copy.replace(/\\/g, "/")), { shell: true, cwd: w.repo, encoding: "utf8", env: { ...w.env, CLAUDE_PLUGIN_ROOT: copy }, input: JSON.stringify({ cwd: w.repo }) });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, "");
  }
  assert.equal(w.ran(), 1); // the stop hook ran the check
}));

test("with no other hooks the plugin's hooks check the turn", using((w) => {
  w.hook("turn-start"); w.edit(); w.hook("stop");
  assert.equal(w.ran(), 1);
}));

test("the plugin steps aside for hooks in the user settings, and says so once per session", using((w) => {
  assert.equal(w.cli("hooks", "install").status, 0);
  const first = w.hook("turn-start");
  assert.match(JSON.parse(first.stdout).systemMessage, /quietloop hooks uninstall/);
  assert.equal(w.hook("turn-start").stdout, "");
  assert.match(w.hook("turn-start", "s2").stdout, /quietloop hooks uninstall/);
  w.edit();
  assert.equal(w.hook("stop").stdout, "");
  assert.equal(w.ran(), 0); // the older hook does it
  w.hook("stop", "s1", { CLAUDE_PLUGIN_ROOT: "" }); // the hook from the settings file
  assert.equal(w.ran(), 1);
}));

test("the plugin does not step aside for a hook whose quietloop is gone", using((w) => {
  w.cli("hooks", "install");
  writeFileSync(w.settings, readFileSync(w.settings, "utf8").replaceAll("/bin/quietloop.mjs", "/gone/quietloop.mjs"));
  w.hook("turn-start"); w.edit(); w.hook("stop");
  assert.equal(w.ran(), 1);
}));

test("an event the older hooks do not cover is still handled by the plugin", using((w) => {
  w.cli("hooks", "install");
  const s = json(w.settings);
  delete s.hooks.Stop;
  writeFileSync(w.settings, JSON.stringify(s));
  w.edit(); w.hook("stop");
  assert.equal(w.ran(), 1);
}));

test("hooks in the project's own settings do not silence the plugin", using((w) => {
  w.cli("hooks", "install", "--settings", path.join(w.repo, ".claude", "settings.json"));
  w.cli("hooks", "install", "--settings", path.join(w.repo, ".claude", "settings.local.json"));
  w.hook("turn-start"); w.edit(); w.hook("stop");
  assert.equal(w.ran(), 1);
}));

test("a settings folder inside the repo does not silence the plugin", using((w) => {
  const inside = path.join(w.repo, ".claude");
  w.cli("hooks", "install", "--settings", path.join(inside, "settings.json"));
  w.hook("turn-start", "s1", { CLAUDE_CONFIG_DIR: inside }); w.edit(); w.hook("stop", "s1", { CLAUDE_CONFIG_DIR: inside });
  assert.equal(w.ran(), 1);
}));

test("a link in the repo to settings elsewhere does not silence the plugin", using((w) => {
  w.cli("hooks", "install");
  const link = path.join(w.repo, "..linked"); // a folder name that starts with two dots is still inside
  symlinkSync(w.claude, link, "junction");
  w.hook("turn-start", "s1", { CLAUDE_CONFIG_DIR: link }); w.edit(); w.hook("stop", "s1", { CLAUDE_CONFIG_DIR: link });
  assert.equal(w.ran(), 1);
}));

test("the repo is recognised under another name of its folder", using((w) => {
  // As with /var and /private/var on macOS, or a short name on Windows.
  w.cli("hooks", "install");
  symlinkSync(w.claude, path.join(w.repo, "linked"), "junction");
  symlinkSync(w.dir, path.join(w.dir, "alias"), "junction");
  const CLAUDE_CONFIG_DIR = path.join(w.dir, "alias", "repo", "linked");
  w.hook("turn-start", "s1", { CLAUDE_CONFIG_DIR }); w.edit(); w.hook("stop", "s1", { CLAUDE_CONFIG_DIR });
  assert.equal(w.ran(), 1);
}));

test("the plugin does not step aside for a quietloop that lies in the repo", using((w) => {
  const copy = path.join(w.repo, "tools", "quietloop");
  mkdirSync(path.join(copy, "bin"), { recursive: true });
  writeFileSync(path.join(copy, "package.json"), JSON.stringify({ name: "quietloop", version: "1.0.0" }));
  writeFileSync(path.join(copy, "bin", "quietloop.mjs"), "");
  w.cli("hooks", "install");
  writeFileSync(w.settings, readFileSync(w.settings, "utf8").replaceAll(BIN.replace(/\\/g, "/"), path.join(copy, "bin", "quietloop.mjs").replace(/\\/g, "/")));
  assert.match(readFileSync(w.settings, "utf8"), /tools/);
  w.hook("turn-start"); w.edit(); w.hook("stop");
  assert.equal(w.ran(), 1);
}));

test("the plugin does not step aside for a file that only looks like quietloop", using((w) => {
  w.cli("hooks", "install");
  const fake = path.join(w.dir, "fake", "bin");
  mkdirSync(fake, { recursive: true });
  writeFileSync(path.join(fake, "quietloop.mjs"), "");
  writeFileSync(w.settings, readFileSync(w.settings, "utf8").replaceAll(BIN.replace(/\\/g, "/"), path.join(fake, "quietloop.mjs").replace(/\\/g, "/")));
  assert.match(readFileSync(w.settings, "utf8"), /fake/);
  w.hook("turn-start"); w.edit(); w.hook("stop");
  assert.equal(w.ran(), 1);
}));

test("the notice is not shown in a repo that does not use quietloop", using((w) => {
  w.cli("hooks", "install");
  rmSync(path.join(w.repo, ".claude"), { recursive: true });
  assert.equal(w.hook("turn-start").stdout, "");
}));

/** An npm global install of another version: the files npm makes on this system. */
function globalInstall(dir, version) {
  const win = process.platform === "win32";
  const home = path.join(dir, win ? "node_modules" : "lib/node_modules", "quietloop"), bin = win ? dir : path.join(dir, "bin");
  mkdirSync(path.join(home, "bin"), { recursive: true }); mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(home, "package.json"), JSON.stringify({ name: "quietloop", version }));
  writeFileSync(path.join(home, "bin", "quietloop.mjs"), "");
  if (win) writeFileSync(path.join(bin, "quietloop.cmd"), "");
  else { symlinkSync("../lib/node_modules/quietloop/bin/quietloop.mjs", path.join(bin, "quietloop")); chmodSync(path.join(home, "bin", "quietloop.mjs"), 0o755); }
  return bin;
}
const withPath = (env, first) => {
  const rest = Object.entries(env).find(([k]) => k.toLowerCase() === "path")[1];
  return { ...Object.fromEntries(Object.entries(env).filter(([k]) => k.toLowerCase() !== "path")), PATH: first + path.delimiter + rest };
};

test("an older global quietloop is named, a current one is not", using((w) => {
  const run = (v) => {
    const { PATH } = withPath(w.env, globalInstall(path.join(w.dir, `npm-${v}`), v));
    const env = { ...withPath(w.env, ""), PATH, CLAUDE_PLUGIN_ROOT: ROOT };
    return spawnSync(process.execPath, [BIN, "hook", "turn-start"], { cwd: w.repo, encoding: "utf8", env, input: JSON.stringify({ cwd: w.repo, session_id: v }) }).stdout;
  };
  assert.match(JSON.parse(run("0.9.1")).systemMessage, /0\.9\.1.*npm install -g quietloop/s);
  assert.equal(run(pkg.version), "");
  assert.equal(run("99.0.0"), "");
}));

test("hooks install leaves the settings alone when the plugin is enabled", using((w) => {
  enable(w);
  const before = readFileSync(w.settings, "utf8");
  const r = w.cli("hooks", "install");
  assert.equal(r.status, 0);
  assert.match(r.stdout, /plugin/);
  assert.equal(readFileSync(w.settings, "utf8"), before);
  assert.match(w.cli("hooks", "status").stdout, /plugin/);
}));

test("hooks install works when the plugin is installed but disabled", using((w) => {
  writeFileSync(w.settings, JSON.stringify({ enabledPlugins: { "quietloop@quietloop": false } }));
  w.cli("hooks", "install");
  assert.match(readFileSync(w.settings, "utf8"), /hook stop/);
}));

test("doctor accepts the plugin's hooks and points at leftovers", using((w) => {
  enable(w);
  assert.match(w.cli("doctor").stdout, /ok\s+hooks\s+.*plugin/);
  mkdirSync(path.join(w.claude, "skills", "quietloop"), { recursive: true });
  writeFileSync(path.join(w.claude, "skills", "quietloop", "SKILL.md"), "old");
  assert.match(w.cli("doctor").stdout, /WARN\s+skill/);
  writeFileSync(w.settings, "{}"); w.cli("hooks", "install"); enable(w);
  const r = w.cli("doctor");
  assert.equal(r.status, 0);
  assert.match(r.stdout, /WARN\s+hooks[^\n]*\n\s+fix: quietloop hooks uninstall/);
}));

test("setup adds no hooks when the plugin is enabled, also beside older ones", using((w) => {
  enable(w);
  assert.doesNotMatch(w.cli("setup", "--dry-run").stdout, /hooks/);
  writeFileSync(w.settings, "{}"); w.cli("hooks", "install"); enable(w);
  assert.doesNotMatch(w.cli("setup", "--dry-run").stdout, /hooks/);
}));

test("the launchers pass on the arguments and the exit code", using((w) => {
  const win = process.platform === "win32";
  const run = (args) => (win
    ? spawnSync(`"${path.join(ROOT, "bin", "quietloop.cmd")}" ${args}`, { shell: true, cwd: w.repo, encoding: "utf8", env: w.env })
    : spawnSync("sh", [path.join(ROOT, "bin", "quietloop"), ...args.split(" ")], { cwd: w.repo, encoding: "utf8", env: w.env }));
  assert.equal(run("--version").stdout.trim(), pkg.version);
  assert.equal(run("hooks nonsense").status, 2);
  assert.doesNotMatch(readFileSync(path.join(ROOT, "bin", "quietloop"), "utf8"), /\r/);
}));

// The hint for a repo without a config.
const bare = (w, scripts = { test: "node check.cjs" }) => {
  rmSync(path.join(w.repo, ".claude"), { recursive: true });
  writeFileSync(path.join(w.repo, "package.json"), JSON.stringify({ name: "demo", scripts }));
};

test("a repo with checks and no config gets the setup hint once, and nothing is written to it", using((w) => {
  bare(w);
  const git = () => spawnSync("git", ["status", "--porcelain", "--ignored"], { cwd: w.repo, encoding: "utf8" }).stdout;
  const before = git();
  const first = JSON.parse(w.hook("turn-start").stdout).systemMessage;
  assert.match(first, /\/quietloop:setup/);
  assert.match(first, /\(test\)/);
  assert.equal(w.hook("turn-start").stdout, "");
  assert.equal(w.hook("turn-start", "s2").stdout, "", "another session: still once per repo");
  assert.equal(git(), before);
}));

test("sessions that start at the same moment still get the setup hint once per repo", async () => {
  const w = world();
  try {
    bare(w);
    const other = path.join(w.dir, "other");
    cpSync(w.repo, other, { recursive: true });
    const start = (cwd) => new Promise((done, fail) => {
      const p = spawn(process.execPath, [BIN, "hook", "turn-start"], { cwd, env: { ...w.env, CLAUDE_PLUGIN_ROOT: ROOT } });
      let out = "";
      p.stdout.on("data", (d) => { out += d; });
      p.on("error", fail).on("close", () => done(out));
      p.stdin.end(JSON.stringify({ cwd }));
    });
    const said = await Promise.all([w.repo, other, w.repo, other, w.repo, other].map(async (cwd) => ({ cwd, out: await start(cwd) })));
    for (const cwd of [w.repo, other]) {
      assert.equal(said.filter((s) => s.cwd === cwd && s.out.includes("/quietloop:setup")).length, 1, cwd);
      assert.equal(await start(cwd), "", "remembered, whatever the other repo wrote");
    }
  } finally { rmSync(w.dir, { recursive: true, force: true }); }
});

test("no setup hint for the message that starts the setup", using((w) => {
  bare(w);
  const say = (prompt) => spawnSync(process.execPath, [BIN, "hook", "turn-start"], { cwd: w.repo, encoding: "utf8", env: { ...w.env, CLAUDE_PLUGIN_ROOT: ROOT }, input: JSON.stringify({ cwd: w.repo, prompt }) }).stdout;
  assert.equal(say("/quietloop:setup"), "");
  assert.match(say("what does /quietloop:setup do?"), /quietloop:setup/);
}));

test("the setup hint is given once for a repo and its worktrees", using((w) => {
  bare(w);
  const sh = (...a) => spawnSync("git", a, { cwd: w.repo });
  sh("add", "-A"); sh("commit", "-qm", "scripts");
  const tree = path.join(w.dir, "tree");
  sh("worktree", "add", "-q", tree);
  assert.match(w.hook("turn-start").stdout, /quietloop:setup/);
  const r = spawnSync(process.execPath, [BIN, "hook", "turn-start"], { cwd: tree, encoding: "utf8", env: { ...w.env, CLAUDE_PLUGIN_ROOT: ROOT }, input: JSON.stringify({ cwd: tree }) });
  assert.ok(existsSync(path.join(tree, "package.json")));
  assert.equal(r.stdout, "");
}));

test("no setup hint without checks, with npm's placeholder test, with a config, or outside the plugin", using((w) => {
  assert.equal(w.hook("turn-start").stdout, "", "has a config");
  bare(w, {});
  assert.equal(w.hook("turn-start").stdout, "", "no checks");
  bare2(w, { test: "echo \"Error: no test specified\" && exit 1" });
  assert.equal(w.hook("turn-start").stdout, "", "placeholder");
  writeFileSync(path.join(w.repo, "package.json"), "{ not json");
  const broken = w.hook("turn-start");
  assert.equal(broken.stdout + broken.stderr, "", "unreadable package.json");
  bare2(w, { test: "node check.cjs" });
  assert.equal(w.hook("turn-start", "s1", { CLAUDE_PLUGIN_ROOT: "" }).stdout, "", "not the plugin");
  assert.match(w.hook("turn-start").stdout, /quietloop:setup/, "none of these used up the hint");
}));
const bare2 = (w, scripts) => writeFileSync(path.join(w.repo, "package.json"), JSON.stringify({ name: "demo", scripts }));

test("no setup hint where someone removed the config", using((w) => {
  w.cli("quick");
  assert.ok(existsSync(path.join(w.repo, ".claude", "state", "gates.json")));
  rmSync(path.join(w.repo, ".claude", "gates.json"));
  bare2(w, { test: "node check.cjs" });
  assert.equal(w.hook("turn-start").stdout, "");
}));

test("the setup skill runs the plugin's own quietloop and is started only by the user", () => {
  assert.ok(manifest.skills.includes("./skill-setup"));
  assert.ok(pkg.files.includes("skill-setup"));
  const skill = readFileSync(path.join(ROOT, "skill-setup", "SKILL.md"), "utf8");
  assert.match(skill, /^name: setup$/m);
  assert.match(skill, /^disable-model-invocation: true$/m);
  const commands = [...skill.matchAll(/^node .*quietloop\.mjs" setup .*$/gm)].map((m) => m[0]);
  assert.ok(commands.length >= 2);
  for (const c of commands) assert.match(c, /^node "\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/quietloop\.mjs" setup --plugin /);
  assert.ok(commands[0].includes("--dry-run") && !commands[0].includes("--yes"));
});
