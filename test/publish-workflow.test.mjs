// Nothing is published to npm unless every CI job passed on the tagged commit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "yaml";

const workflow = (name) => parse(readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8"));

test("the publish job waits for the whole CI workflow", () => {
  const { jobs } = workflow("publish.yml");
  assert.equal(jobs.publish.needs, "checks");
  assert.equal(jobs.publish.if, undefined, "a condition such as always() would publish after a failure");
  assert.equal(jobs.checks.uses, "./.github/workflows/ci.yml");
  assert.equal(jobs.checks["continue-on-error"], undefined);
  assert.ok("workflow_call" in workflow("ci.yml").on);
});

test("the publish workflow gives CI every permission its jobs ask for (GitHub refuses to start it otherwise)", () => {
  const given = workflow("publish.yml").jobs.checks.permissions;
  const ci = workflow("ci.yml");
  for (const asked of [ci.permissions, ...Object.values(ci.jobs).map((j) => j.permissions ?? {})])
    for (const [name, level] of Object.entries(asked)) assert.ok(given[name] === level || given[name] === "write", `${name}: ${level}`);
});
