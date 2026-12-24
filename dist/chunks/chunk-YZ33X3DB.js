// quietloop 0.24.0: built from src/ by scripts/build.mjs. Do not edit; edit src/ and run npm run build.
import { createRequire as __qlCreateRequire } from "node:module";
const require = __qlCreateRequire(import.meta.url);
import {
  hooksCheck
} from "./chunk-P6GD37Y7.js";
import {
  defaultSettingsPath,
  installHooks,
  pluginEnabled,
  readSettings
} from "./chunk-UBOX432N.js";
import {
  detectConfig,
  init
} from "./chunk-LJFRBOYM.js";
import {
  withRules
} from "./chunk-L22OLKFO.js";
import {
  check
} from "./chunk-QR6T3HZ7.js";
import {
  configExists
} from "./chunk-XML63HOA.js";

// src/setup.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import path from "node:path";
var read = (file) => existsSync(file) ? readFileSync(file, "utf8") : "";
var projectSettings = (root) => path.join(root, ".claude", "settings.json");
var MARKETPLACE = { source: { source: "github", repo: "litsense-labs/quietloop" } };
var isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
function marketplaces(root) {
  const settings = readSettings(projectSettings(root));
  const listed = isObject(settings) ? settings.extraKnownMarketplaces ?? {} : null;
  if (!isObject(listed)) throw new Error(`${projectSettings(root)} does not look like Claude Code settings; not changing it.`);
  return listed;
}
function addMarketplace(root) {
  const file = projectSettings(root);
  const extraKnownMarketplaces = { ...marketplaces(root), quietloop: MARKETPLACE };
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ ...readSettings(file), extraKnownMarketplaces }, null, 2) + "\n");
}
function planSetup(root, settings) {
  const hasConfig = configExists(root);
  const detected = hasConfig ? null : detectConfig(root);
  const quick = (c) => c.profiles.quick.map((x) => Array.isArray(x) ? `[${x.join(" | ")}]` : x).join(" \u2192 ");
  return {
    unsupported: !hasConfig && !detected,
    config: detected ? `write the quietloop config .claude/gates.json from your scripts (quick = ${quick(detected)})` : null,
    agents: withRules(read(path.join(root, "AGENTS.md"))) !== null ? "add the check rules to AGENTS.md" : null,
    gitignore: /^\/?\.claude\/state\/?\s*$/m.test(read(path.join(root, ".gitignore"))) ? null : "add .claude/state/ to .gitignore",
    hooks: pluginEnabled(settings) || hooksCheck(settings).status === "ok" ? null : `install the Claude Code hooks in ${settings} (your user settings, so every project is checked when Claude finishes a turn)`
  };
}
async function confirm(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(es)?$/i.test((await rl.question(`${question} [y/N] `)).trim());
  } finally {
    rl.close();
  }
}
async function setupCommand(root, args) {
  const i = args.indexOf("--settings");
  const settings = i >= 0 && args[i + 1] ? args[i + 1] : defaultSettingsPath();
  const plan = planSetup(root, settings);
  const plugin = args.includes("--plugin") || pluginEnabled(settings);
  if (plugin) plan.hooks = null;
  if (plan.unsupported) {
    console.error("quietloop setup: found no package.json scripts, pyproject.toml, go.mod, Cargo.toml, pom.xml, Gradle build or .NET project to build checks from, and no quietloop config. Write one by hand (see `quietloop init --help`), then run setup again. Nothing was changed.");
    return 2;
  }
  let team = args.includes("--team");
  let offer = false;
  try {
    const missing = !("quietloop" in marketplaces(root));
    offer = plugin && missing && !team;
    team &&= missing;
  } catch (e) {
    if (team) {
      console.error(`quietloop setup: ${e.message} Nothing was changed.`);
      return 2;
    }
  }
  const forTeam = "add the quietloop marketplace to .claude/settings.json, so teammates can install the plugin too";
  const steps = [plan.config, plan.agents, plan.gitignore, plan.hooks, team ? forTeam : null].filter((s) => s !== null);
  if (steps.length) {
    console.log(`quietloop setup ${args.includes("--dry-run") ? "would" : "will"}:`);
    for (const s of steps) console.log(`  - ${s}`);
  } else {
    console.log("Nothing to change: the config, the agent rules and the hooks are already set up.");
  }
  if (offer) console.log(`Optional, with --team: ${forTeam} (each of them still runs \`claude plugin install quietloop@quietloop\`).`);
  if (args.includes("--dry-run")) return 0;
  if (steps.length && !args.includes("--yes")) {
    if (!process.stdin.isTTY || !await confirm("Apply these changes?")) {
      console.error(process.stdin.isTTY ? "Nothing was changed." : "Nothing was changed. Run again with --yes to apply these changes without a prompt.");
      return process.stdin.isTTY ? 0 : 2;
    }
  }
  if (offer && process.stdin.isTTY && !args.includes("--yes")) team = await confirm("Also add the marketplace for your team?");
  if (plan.config || plan.agents || plan.gitignore) init(root, ["--agents"]);
  if (plan.hooks) installHooks(settings);
  if (team) addMarketplace(root);
  if (args.includes("--no-run")) {
    console.log(`RESULT: ${steps.length ? "set up" : "already set up"}; the checks were not run (--no-run).`);
    return 0;
  }
  const run = async () => {
    const lines = [];
    const { ok, json } = await check(root, { targets: ["quick"], changed: false, force: false, json: false, maxLines: 40 }, (l) => lines.push(l));
    const skipped = json.gates.filter((g) => g.outcome === "skip").length;
    return { ok, lines, ran: json.gates.length - skipped, skipped };
  };
  const first = await run();
  console.log(`first run:  ${first.ok ? "PASS" : "FAIL"}  (${first.ran} ran${first.skipped ? `, ${first.skipped} skipped` : ""})`);
  if (!first.ok) {
    for (const l of first.lines) console.log(l);
    console.log("RESULT: set up, but the checks fail on this code. Fix them, or ask your agent to; quietloop prints only the failures.");
    return 1;
  }
  const second = await run();
  console.log(`second run: ${second.ok ? "PASS" : "FAIL"}  (${second.skipped} of ${second.skipped + second.ran} skipped: they already passed on exactly this code)`);
  console.log(`RESULT: ${steps.length ? "set up" : "already set up"}. Run \`quietloop\` while you work and \`quietloop full\` before a commit.`);
  return second.ok ? 0 : 1;
}

export {
  planSetup,
  setupCommand
};
