// A test that fails and then passes on the same code is flaky. An old one only warns; one that was changed on this
// branch fails the run, so a new flaky test does not get in.
import { spawnSync } from "node:child_process";
import { matcher } from "./glob.js";
import { DEFAULT_TEST_GLOBS } from "./guard.js";
import type { Parsed } from "./adapters/types.js";
import type { GuardConfig } from "./types.js";

const list = (root: string, args: string[]): string[] => {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 ? r.stdout.split("\0").filter(Boolean) : [];
};

/** Test files added or changed since `base`, committed or not. */
export function changedTests(root: string, base: string, settings: GuardConfig[]): string[] {
  const tests = settings.map((g) => matcher(g.tests ?? DEFAULT_TEST_GLOBS));
  const changed = [...list(root, ["diff", "--name-only", "-z", "--diff-filter=d", base]), ...list(root, ["ls-files", "-z", "--others", "--exclude-standard"])];
  return [...new Set(changed)].filter((f) => tests.some((is) => is(f)));
}

/** Where the failures were: the files the tool's report names, else the failure lines of its log. */
export const failedIn = (parsed: Parsed | null, lines: string[]): string[] =>
  (parsed?.failures.some((f) => f.file) ? parsed.failures.map((f) => f.file ?? "") : lines).map((l) => l.replace(/\\/g, "/"));

/** The changed tests that the failures name, by repo path or by path from the job's folder. */
export function named(changed: string[], where: string[], cwd: string | undefined): string[] {
  const folder = cwd ? `${cwd.replace(/\\/g, "/").replace(/^\.\/|\/$/g, "")}/` : "";
  return changed.filter((f) => where.some((l) => l.includes(f) || (folder && f.startsWith(folder) && l.includes(f.slice(folder.length)))));
}
