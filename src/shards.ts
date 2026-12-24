// `shards: 3` splits a slow suite. When the config is loaded, the job becomes ordinary jobs, one per part
// (integration-1, -2, -3), each with its own cache key, pass and log. So a part that passed is skipped next time, also
// when the run was cut off. The job's own name stays as the name of the group and stands for all of its parts.
import type { Exec, ChangedSpec, Job, Project } from "./types.js";

const PART = "{shard}";
const PARTS = "{shards}";

/** The same value with the part's number and the number of parts filled in, in every text it holds. */
function fill<T>(value: T, index: number, count: number): T {
  if (typeof value === "string") return value.replaceAll(PART, String(index)).replaceAll(PARTS, String(count)) as T;
  if (Array.isArray(value)) return value.map((v) => fill(v, index, count)) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, index, count)])) as T;
  return value;
}

const says = (spec: Exec | ChangedSpec): boolean => { const text = JSON.stringify(spec); return text.includes(PART) && text.includes(PARTS); };

/** Replaces every job that has `shards` by its parts, here and wherever it is named. Returns what is wrong. */
export function splitJobs(p: Project, wanted: Record<string, { shards: number; parallel: number }>): string[] {
  const problems: string[] = [];
  const jobs: Record<string, Job> = {};
  for (const [name, job] of Object.entries(p.jobs)) {
    const w = wanted[name];
    if (!w) { jobs[name] = job; continue; }
    // Without its number every part would run the same tests, and some or all of the suite would never run.
    if (!says(job.exec)) problems.push(`jobs.${name}.shards: the command needs ${PART} and ${PARTS}, for example --shard=${PART}/${PARTS}`);
    if (job.changed && (job.changed.kind === "adapter" || !says(job.changed))) problems.push(`jobs.${name}.changed: a job with shards needs a command with ${PART} and ${PARTS} here too, or no changed`);
    if (Object.hasOwn(p.workflows, name)) problems.push(`workflows.${name}: has the same name as a job`);
    const parts = Array.from({ length: w.shards }, (_, i) => `${name}-${i + 1}`);
    for (const part of parts) if (Object.hasOwn(p.jobs, part) || Object.hasOwn(p.workflows, part)) problems.push(`jobs.${name}.shards: the name of its part ${part} is already taken`);
    for (const [i, part] of parts.entries()) {
      jobs[part] = {
        ...job, name: part, exec: fill(job.exec, i + 1, w.shards), changed: fill(job.changed, i + 1, w.shards),
        shard: { of: name, index: i + 1, count: w.shards, parallel: w.parallel },
      };
    }
    p.groups[name] = parts;
  }
  p.jobs = jobs;
  for (const job of Object.values(jobs)) job.needs = expandNames(p, job.needs);
  for (const w of Object.values(p.workflows)) w.steps = w.steps.map((step) => expandNames(p, step));
  return problems;
}

/** Job names with every split job replaced by its parts. */
export const expandNames = (p: Project, names: string[]): string[] => names.flatMap((n) => p.groups[n] ?? [n]);

/** All jobs as steps in the order of the config, the parts of a split job in one step. */
export function everyJob(p: Project): string[][] {
  const steps = new Map<string, string[]>();
  for (const j of Object.values(p.jobs)) {
    const of = j.shard?.of ?? j.name;
    steps.set(of, [...(steps.get(of) ?? []), j.name]);
  }
  return [...steps.values()];
}

/** The names a person can use for jobs: a split job by its own name. */
export const jobNames = (p: Project): string[] => [...new Set(Object.values(p.jobs).map((j) => j.shard?.of ?? j.name))];
