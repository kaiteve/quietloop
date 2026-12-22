// `quietloop ci`: run the checks in CI, then write a receipt for exactly this code.
//   quietloop ci [profile=full] [--base <ref>] [--out <dir>] [--force] [--strict]
// --strict also fails on any tamper finding, whatever the config says (guard off and allow lists are ignored),
// and on a receipt that is not verified. With nothing to compare with it exits 2.
// Writes quietloop-receipt.json, quietloop-receipt.intoto.json and quietloop-receipt.md to --out
// (default: $RUNNER_TEMP/quietloop on GitHub Actions, else .claude/state). On GitHub Actions it also writes
// the job summary, an annotation per failed check or tamper finding, and the step outputs verdict / receipt.
// Exit 1 when a check fails, or when there are tamper findings and the repo sets "guard": { "block": true };
// exit 2 for a usage problem, such as a base that is not in the clone.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { check, parseArgs, type CheckOptions } from "./gate.js";
import { blocks, findBase, guardSettings } from "./guard-base.js";
import { guard } from "./guard.js";
import { buildReceipt, inToto, toMarkdown, VERDICT, type Receipt } from "./receipt.js";

const mergeBase = (root: string, ref: string): string | null => {
  const r = spawnSync("git", ["merge-base", ref, "HEAD"], { cwd: root, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
};

const NOTHING = "quietloop ci --strict has nothing to compare this code with: pass --base <ref>, a branch or commit without this change.";

/** The ref to compare with when --base is not given: the pull request's target branch, or the commit before a push. */
export function defaultBase(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.GITHUB_BASE_REF) return `origin/${env.GITHUB_BASE_REF}`;
  if (env.GITHUB_EVENT_NAME === "push" && env.GITHUB_EVENT_PATH) {
    try {
      const before = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8")).before;
      if (typeof before === "string" && before && !/^0+$/.test(before)) return before;
    } catch { /* no event file: nothing to compare with */ }
  }
  return null;
}

// GitHub workflow commands: https://docs.github.com/actions/reference/workflow-commands-for-github-actions
const esc = (s: unknown): string => String(s).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const escProp = (s: unknown): string => esc(s).replace(/:/g, "%3A").replace(/,/g, "%2C");

/** One annotation per failed check and per tamper finding; findings are errors only when the repo blocks on them. */
export function annotations(receipt: Pick<Receipt, "tamper">, failedChecks: string[], block: boolean): string[] {
  const lines = failedChecks.map((name: string) => `::error title=${escProp(`quietloop: ${name} failed`)}::${esc(`${name} failed on this code. Its errors are in the job log.`)}`);
  for (const f of receipt.tamper) {
    const where = `file=${escProp(f.file)}${f.line ? `,line=${f.line}` : ""}`;
    lines.push(`::${block ? "error" : "warning"} ${where},title=${escProp(`quietloop ${f.id}`)}::${esc(`${f.detail}. Check that this change doesn't just hide a problem.`)}`);
  }
  return lines;
}

export async function ciCommand(root: string, args: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  let base: string | null | undefined;
  let out: string | undefined;
  let workflow: string | undefined;
  let strict = false;
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--base") base = args[++i];
    else if (args[i] === "--out") out = args[++i];
    else if (args[i] === "--workflow") workflow = args[++i];
    else if (args[i] === "--strict") strict = true;
    else rest.push(args[i]);
  }
  if (!base) base = defaultBase(env);
  else if (/^0+$/.test(base)) base = null;
  if (strict && !base) {
    const found = findBase(root).commit;
    if (found === "HEAD") { console.error(NOTHING); return 2; }
    base = found;
  }
  // Fixed before any job runs: a job is the code being judged, and could move the branch it is compared with.
  const start = base ? mergeBase(root, base) : null;
  if (base && !start) {
    console.error(`Can't compare with ${base}: it is not in this clone. On GitHub Actions use actions/checkout with fetch-depth: 0.`);
    return 2;
  }
  if (strict && start === mergeBase(root, "HEAD")) { console.error(NOTHING); return 2; }
  let opts: CheckOptions;
  if (workflow) rest.unshift(workflow);
  try { opts = parseArgs(rest, "full"); } catch (e) { console.error((e as Error).message); return 2; }
  if (opts.changed) { console.error("quietloop ci runs whole checks; --changed is for local work."); return 2; }

  opts.guardBase = start ?? "HEAD"; // the run and the receipt judge the same change
  opts.guardBaseName = base ?? "HEAD";
  // Judged before the jobs run, so they can't put back what the change removed.
  const settings = guardSettings(root, opts.guardBase);
  const earlier = guard(root, settings, opts.guardBase);
  // Strict also uses the guard's defaults, so the change being judged can't switch the guard off or allow itself.
  const strictly = strict ? guard(root, [{}], start!) : [];

  let checksOk: boolean;
  let failedChecks: string[] = [];
  try {
    const { ok, json } = await check(root, opts);
    checksOk = ok;
    failedChecks = json.gates.filter((g) => g.outcome === "fail").map((g) => g.name);
  } catch (e) {
    console.error((e as Error).message);
    return 2;
  }
  if (!base) console.log("No earlier commit to compare with (a new branch?): the tamper guard looked only at uncommitted changes.");

  // The receipt is built before any file is written, so its tree is the code that was checked.
  const r = buildReceipt(root, { base: start ?? "HEAD", baseName: base ?? "HEAD", earlier, workflow: opts.targets.length === 1 ? opts.targets[0] : undefined });
  const dir = path.resolve(root, out ?? (env.RUNNER_TEMP ? path.join(env.RUNNER_TEMP, "quietloop") : path.join(".claude", "state")));
  mkdirSync(dir, { recursive: true });
  const file = (ext: string): string => path.join(dir, `quietloop-receipt.${ext}`);
  const md = toMarkdown(r);
  writeFileSync(file("json"), JSON.stringify(r, null, 2) + "\n");
  writeFileSync(file("intoto.json"), JSON.stringify(inToto(r), null, 2) + "\n");
  writeFileSync(file("md"), md);

  const block = strict || blocks(settings);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, md + "\n");
  if (env.GITHUB_ACTIONS === "true") for (const line of annotations(r, failedChecks, block)) console.log(line);
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `verdict=${r.verdict}\nreceipt=${file("json")}\nreceipt-dir=${dir}\n`);
  console.log(`RECEIPT: ${VERDICT[r.verdict]} (tree ${r.code.tree.slice(0, 12)}), written to ${dir}`);
  const findings = new Set([...r.tamper, ...strictly].map((f) => `${f.id}|${f.file}|${f.line}`)).size;
  const refused = strict ? [...(findings ? [`${findings} tamper finding(s)`] : []), ...(r.verdict === "not-verified" ? r.reasons : [])] : [];
  if (refused.length) console.log(`STRICT: failed on ${refused.join("; ")}`);
  return !checksOk || (block && r.tamper.length > 0) || refused.length ? 1 : 0;
}
