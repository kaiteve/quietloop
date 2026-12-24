// quietloop 0.24.0: built from src/ by scripts/build.mjs. Do not edit; edit src/ and run npm run build.
import { createRequire as __qlCreateRequire } from "node:module";
const require = __qlCreateRequire(import.meta.url);

// src/shards.ts
var PART = "{shard}";
var PARTS = "{shards}";
function fill(value, index, count) {
  if (typeof value === "string") return value.replaceAll(PART, String(index)).replaceAll(PARTS, String(count));
  if (Array.isArray(value)) return value.map((v) => fill(v, index, count));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, index, count)]));
  return value;
}
var says = (spec) => {
  const text = JSON.stringify(spec);
  return text.includes(PART) && text.includes(PARTS);
};
function splitJobs(p, wanted) {
  const problems = [];
  const jobs = {};
  for (const [name, job] of Object.entries(p.jobs)) {
    const w = wanted[name];
    if (!w) {
      jobs[name] = job;
      continue;
    }
    if (!says(job.exec)) problems.push(`jobs.${name}.shards: the command needs ${PART} and ${PARTS}, for example --shard=${PART}/${PARTS}`);
    if (job.changed && (job.changed.kind === "adapter" || !says(job.changed))) problems.push(`jobs.${name}.changed: a job with shards needs a command with ${PART} and ${PARTS} here too, or no changed`);
    if (Object.hasOwn(p.workflows, name)) problems.push(`workflows.${name}: has the same name as a job`);
    const parts = Array.from({ length: w.shards }, (_, i) => `${name}-${i + 1}`);
    for (const part of parts) if (Object.hasOwn(p.jobs, part) || Object.hasOwn(p.workflows, part)) problems.push(`jobs.${name}.shards: the name of its part ${part} is already taken`);
    for (const [i, part] of parts.entries()) {
      jobs[part] = {
        ...job,
        name: part,
        exec: fill(job.exec, i + 1, w.shards),
        changed: fill(job.changed, i + 1, w.shards),
        shard: { of: name, index: i + 1, count: w.shards, parallel: w.parallel }
      };
    }
    p.groups[name] = parts;
  }
  p.jobs = jobs;
  for (const job of Object.values(jobs)) job.needs = expandNames(p, job.needs);
  for (const w of Object.values(p.workflows)) w.steps = w.steps.map((step) => expandNames(p, step));
  return problems;
}
var expandNames = (p, names) => names.flatMap((n) => p.groups[n] ?? [n]);
function everyJob(p) {
  const steps = /* @__PURE__ */ new Map();
  for (const j of Object.values(p.jobs)) {
    const of = j.shard?.of ?? j.name;
    steps.set(of, [...steps.get(of) ?? [], j.name]);
  }
  return [...steps.values()];
}
var jobNames = (p) => [...new Set(Object.values(p.jobs).map((j) => j.shard?.of ?? j.name))];

export {
  splitJobs,
  expandNames,
  everyJob,
  jobNames
};
