// Which GitHub Actions run to read, and its failed job logs, through the `gh` command (argument lists, no shell).
// The verdict never comes from silence: only completed runs with a passing conclusion count as passed.
import { spawn } from "node:child_process";
import { cleanText } from "./display.js";
import { redact, resolveProgram } from "./exec.js";

export const MAX_BYTES = 50 * 1024 * 1024;
const MAX_JOBS = 20;
const MAX_RUNS = 10;
const FAILED = new Set(["failure", "timed_out", "startup_failure"]);
const PASSED = new Set(["success", "skipped", "neutral"]);
const LIST_FIELDS = "databaseId,headSha,status,conclusion,createdAt,workflowName,event";
const VIEW_FIELDS = "databaseId,name,headSha,status,conclusion,url,jobs";

export interface GhResult { code: number | null; out: Buffer; err: string; cut: boolean }
export type Gh = (args: string[]) => Promise<GhResult>;
export interface Selection { run?: string; branch?: string; pr?: number }
export interface Fetched {
  run?: { id: string; name: string; sha: string; url: string };
  source: string;
  jobs: Array<{ id: string; name: string; text: string }>;
  jobsFailed: number;
  notes: string[];
  verdict: "failed" | "passed" | "none";
}

export function ghRunner(root: string): Gh {
  let program: string[];
  try { program = resolveProgram(["gh"], root, root); } catch {
    throw new Error("The GitHub CLI (gh) was not found. Install it and run gh auth login, or save the log to a file: quietloop digest <file>");
  }
  return (args) => new Promise((resolve) => {
    const child = spawn(program[0], [...program.slice(1), ...args], { cwd: root, stdio: ["ignore", "pipe", "pipe"], timeout: 120_000, windowsHide: true, env: { ...process.env, GH_PAGER: "", GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } });
    const chunks: Buffer[] = [];
    let bytes = 0;
    let cut = false;
    let err = "";
    child.stdout.on("data", (d: Buffer) => {
      chunks.push(d);
      bytes += d.length;
      while (bytes - chunks[0].length >= MAX_BYTES) { bytes -= chunks.shift()!.length; cut = true; }
    });
    child.stderr.on("data", (d) => { if (err.length < 4000) err += d; });
    child.on("error", (e) => resolve({ code: 2, out: Buffer.alloc(0), err: e.message, cut: false }));
    child.on("close", (code) => resolve({ code, out: Buffer.concat(chunks), err, cut }));
  });
}

/** Names come from workflow files, which a pull request can change: one short clean line. */
const label = (v: unknown): string => cleanText(String(v ?? "")).text.replace(/\s+/g, " ").trim().slice(0, 80);
const reason = (err: string): string => redact(cleanText(err).text).trim().split("\n").slice(0, 3).join(" ").slice(0, 300);
const odd = () => new Error("gh returned an unexpected answer");
const id = (v: unknown): string => { if (!Number.isInteger(v) || (v as number) < 0) throw odd(); return String(v); };
const short = (sha: string) => sha.slice(0, 7);

async function json<T>(gh: Gh, args: string[]): Promise<T> {
  const r = await gh(args);
  if (r.code !== 0) throw new Error(`gh ${args.slice(0, 2).join(" ")} failed: ${reason(r.err)}`);
  try { return JSON.parse(r.out.toString("utf8")) as T; } catch { throw odd(); }
}

interface Listed { databaseId: unknown; headSha: string; status: string; conclusion: string; createdAt: string; workflowName?: string; event?: string }
interface Viewed { databaseId: unknown; name: string; headSha: string; status: string; conclusion: string; url: string; jobs: Array<{ databaseId: unknown; name: string; conclusion: string }> }

/** The runs of the newest commit that are not plainly passed. */
async function pickRuns(gh: Gh, sel: Selection, local: { branch?: string; head?: string }, notes: string[]): Promise<{ ids: string[]; source: string; verdict: "passed" | "none" }> {
  let filter: string[];
  let source: string;
  if (sel.pr !== undefined) {
    const pr = await json<{ headRefOid?: string }>(gh, ["pr", "view", String(sel.pr), "--json", "headRefOid"]);
    if (!pr.headRefOid || !/^[0-9a-zA-Z]{4,64}$/.test(pr.headRefOid)) throw odd();
    filter = ["--commit", pr.headRefOid];
    source = `pull request #${sel.pr}`;
  } else {
    const branch = sel.branch ?? local.branch;
    if (!branch || branch === "HEAD") throw new Error("No current branch (detached HEAD): use --branch <name> or --gh <run-id>");
    filter = ["--branch", branch];
    source = `branch ${label(branch)}`;
  }
  const list = await json<Listed[]>(gh, ["run", "list", ...filter, "--limit", "50", "--json", LIST_FIELDS]);
  if (!Array.isArray(list)) throw odd();
  if (!list.length) { notes.push(`no runs found for ${source}`); return { ids: [], source, verdict: "none" }; }
  const newest = [...list].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const sha = newest[0].headSha;
  if (sel.pr === undefined && !sel.branch && local.head && local.head !== sha) notes.push(`your HEAD is ${short(local.head)}; these runs are for ${short(sha)}`);
  // Of several runs of one workflow and trigger on this commit, only the latest says how things stand.
  const seen = new Set<string>();
  const latest = newest.filter((r) => {
    if (r.headSha !== sha) return false;
    const key = `${r.workflowName ?? r.databaseId}\n${r.event ?? ""}`;
    return !seen.has(key) && Boolean(seen.add(key));
  });
  const open = latest.filter((r) => !PASSED.has(r.conclusion));
  if (open.length > MAX_RUNS) notes.push(`${open.length - MAX_RUNS} more run(s) not fetched`);
  return { ids: open.slice(0, MAX_RUNS).map((r) => id(r.databaseId)), source: `${source} at ${short(String(sha))}`, verdict: "passed" };
}

export async function fetchRun(gh: Gh, sel: Selection, local: { branch?: string; head?: string }): Promise<Fetched> {
  const notes: string[] = [];
  const picked = sel.run ? { ids: [sel.run], source: `run ${sel.run}`, verdict: "passed" as const } : await pickRuns(gh, sel, local, notes);
  const runs: Viewed[] = [];
  for (const run of picked.ids) runs.push(await json<Viewed>(gh, ["run", "view", run, "--json", VIEW_FIELDS]));

  const wanted: Array<{ id: string; name: string }> = [];
  const failedRuns: Viewed[] = [];
  let verdict: Fetched["verdict"] = picked.verdict;
  for (const r of runs) {
    if (!Array.isArray(r.jobs)) throw odd();
    const bad = r.jobs.filter((j) => FAILED.has(j.conclusion));
    if (bad.length || FAILED.has(r.conclusion)) {
      failedRuns.push(r);
      wanted.push(...bad.map((j) => ({ id: id(j.databaseId), name: label(j.name) })));
      const stopped = r.jobs.filter((j) => j.conclusion === "cancelled").map((j) => label(j.name));
      if (stopped.length) notes.push(`${stopped.length} job(s) cancelled before finishing (often a timeout or no free runner): ${stopped.slice(0, 5).join(", ")}${stopped.length > 5 ? `, +${stopped.length - 5} more` : ""}`);
      else if (!bad.length) notes.push(`run ${id(r.databaseId)} failed without any failed job (often an invalid workflow file): ${label(r.url)}`);
      if (r.status !== "completed") notes.push(`run ${id(r.databaseId)} is still running`);
    } else if (!PASSED.has(r.conclusion)) {
      notes.push(r.status !== "completed" ? `run ${id(r.databaseId)} is still running` : `run ${id(r.databaseId)} was ${label(r.conclusion) || "not finished"}: nothing verified`);
      if (verdict === "passed") verdict = "none";
    }
  }
  if (failedRuns.length) verdict = "failed";

  if (wanted.length > MAX_JOBS) notes.push(`${wanted.length - MAX_JOBS} more failed job(s) not fetched (${MAX_JOBS} at most)`);
  const jobs: Fetched["jobs"] = [];
  let flag = ["--allow-escape-sequences"]; // newer gh refuses raw logs without it; older gh does not know it
  let lastError = "";
  for (const job of wanted.slice(0, MAX_JOBS)) {
    const endpoint = `repos/{owner}/{repo}/actions/jobs/${job.id}/logs`;
    let r = await gh(["api", ...flag, endpoint]);
    if (r.code !== 0 && flag.length && /unknown flag/i.test(r.err)) { flag = []; r = await gh(["api", endpoint]); }
    if (r.code !== 0) { lastError = reason(r.err); notes.push(`could not fetch the log of ${job.name}: ${lastError}`); continue; }
    if (r.cut) notes.push(`the log of ${job.name} is larger than 50 MB: only the end was read, and line numbers count from there`);
    jobs.push({ ...job, text: r.out.toString("utf8") });
  }
  if (wanted.length && !jobs.length) throw new Error(`could not fetch any job log: ${lastError}`);

  const first = failedRuns[0] ?? runs[0];
  return {
    ...(first ? { run: { id: id(first.databaseId), name: (failedRuns.length ? failedRuns : [first]).map((r) => label(r.name)).join(", "), sha: label(first.headSha), url: label(first.url) } } : {}),
    source: picked.source,
    jobs,
    jobsFailed: wanted.length,
    notes,
    verdict,
  };
}
