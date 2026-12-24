// `quietloop setup`: the config, the agent rules and the Claude Code hooks in one command, after showing what it will
// change, and then the checks run twice so the person sees the first pass and what the cache skips.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import path from "node:path";
import { withRules } from "./agents.js";
import { configExists } from "./config.js";
import { hooksCheck } from "./doctor.js";
import { check } from "./gate.js";
import { detectConfig, init } from "./init.js";
import { defaultSettingsPath, installHooks, pluginEnabled, readSettings } from "./hook.js";

const read = (file: string): string => (existsSync(file) ? readFileSync(file, "utf8") : "");

/** Settings for everyone who works in the repo. The entry is what `claude plugin marketplace add --scope project` writes. */
const projectSettings = (root: string): string => path.join(root, ".claude", "settings.json");
const MARKETPLACE = { source: { source: "github", repo: "litsense-labs/quietloop" } };
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The marketplaces the repo names. Throws when its settings can't be read, so that they are never overwritten. */
function marketplaces(root: string): Record<string, unknown> {
  const settings: unknown = readSettings(projectSettings(root));
  const listed = isObject(settings) ? settings.extraKnownMarketplaces ?? {} : null;
  if (!isObject(listed)) throw new Error(`${projectSettings(root)} does not look like Claude Code settings; not changing it.`);
  return listed;
}

function addMarketplace(root: string): void {
  const file = projectSettings(root);
  const extraKnownMarketplaces = { ...marketplaces(root), quietloop: MARKETPLACE };
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ ...readSettings(file), extraKnownMarketplaces }, null, 2) + "\n");
}

export interface SetupPlan { config: string | null; agents: string | null; gitignore: string | null; hooks: string | null; unsupported: boolean }

/** What setup would change here. Reads only. */
export function planSetup(root: string, settings: string): SetupPlan {
  const hasConfig = configExists(root);
  const detected = hasConfig ? null : detectConfig(root);
  const quick = (c: NonNullable<typeof detected>): string => c.profiles.quick.map((x) => (Array.isArray(x) ? `[${x.join(" | ")}]` : x)).join(" → ");
  return {
    unsupported: !hasConfig && !detected,
    config: detected ? `write the quietloop config .claude/gates.json from your scripts (quick = ${quick(detected)})` : null,
    agents: withRules(read(path.join(root, "AGENTS.md"))) !== null ? "add the check rules to AGENTS.md" : null,
    gitignore: /^\/?\.claude\/state\/?\s*$/m.test(read(path.join(root, ".gitignore"))) ? null : "add .claude/state/ to .gitignore",
    hooks: pluginEnabled(settings) || hooksCheck(settings).status === "ok" ? null : `install the Claude Code hooks in ${settings} (your user settings, so every project is checked when Claude finishes a turn)`,
  };
}

async function confirm(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { return /^y(es)?$/i.test((await rl.question(`${question} [y/N] `)).trim()); } finally { rl.close(); }
}

/** Exit code: 0 set up and the first run passed, 1 the first run failed, 2 nothing could be done. */
export async function setupCommand(root: string, args: string[]): Promise<number> {
  const i = args.indexOf("--settings");
  const settings = i >= 0 && args[i + 1] ? args[i + 1] : defaultSettingsPath();
  const plan = planSetup(root, settings);
  const plugin = args.includes("--plugin") || pluginEnabled(settings); // --plugin: run by the plugin's own setup skill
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
    if (team) { console.error(`quietloop setup: ${(e as Error).message} Nothing was changed.`); return 2; }
  }
  const forTeam = "add the quietloop marketplace to .claude/settings.json, so teammates can install the plugin too";
  const steps = [plan.config, plan.agents, plan.gitignore, plan.hooks, team ? forTeam : null].filter((s): s is string => s !== null);
  if (steps.length) {
    console.log(`quietloop setup ${args.includes("--dry-run") ? "would" : "will"}:`);
    for (const s of steps) console.log(`  - ${s}`);
  } else {
    console.log("Nothing to change: the config, the agent rules and the hooks are already set up.");
  }
  if (offer) console.log(`Optional, with --team: ${forTeam} (each of them still runs \`claude plugin install quietloop@quietloop\`).`);
  if (args.includes("--dry-run")) return 0;
  if (steps.length && !args.includes("--yes")) {
    if (!process.stdin.isTTY || !(await confirm("Apply these changes?"))) {
      console.error(process.stdin.isTTY ? "Nothing was changed." : "Nothing was changed. Run again with --yes to apply these changes without a prompt.");
      return process.stdin.isTTY ? 0 : 2;
    }
  }
  if (offer && process.stdin.isTTY && !args.includes("--yes")) team = await confirm("Also add the marketplace for your team?");
  if (plan.config || plan.agents || plan.gitignore) init(root, ["--agents"]);
  if (plan.hooks) installHooks(settings);
  if (team) addMarketplace(root);
  if (args.includes("--no-run")) { console.log(`RESULT: ${steps.length ? "set up" : "already set up"}; the checks were not run (--no-run).`); return 0; }

  const run = async (): Promise<{ ok: boolean; lines: string[]; ran: number; skipped: number }> => {
    const lines: string[] = [];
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
