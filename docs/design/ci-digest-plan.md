# CI failure digest: implementation plan

**Goal:** `quietloop digest` turns a CI log into its distinct failures.
**Spec:** [ci-digest.md](ci-digest.md). **Stack:** TypeScript, Node 22+, no new dependencies, `node --test`.
**Constraints:** no AI; no shell; receipts and local-check output unchanged; public repo, invented data in tests.
**Commits:** left to the owner.

**Review focus** (each has a test below): `gh` missing or signed out; failed step with no known pattern
(out of memory, time-out); Windows paths and CRLF; a job whose log is gone; one enormous line.

## Task 1: extraction (`src/digest-extract.ts`, `test/digest.test.mjs`)
Pure functions; reuses `ERROR_PATTERNS` and `NOISE` (export them from `src/gate.ts`).

    prepare(raw: string): string[]                 // BOM, timestamps, cleanText, redact; same line count
    splitSteps(lines: string[]): Step[]            // { name, start, lines, failed }
    findFailures(step: Step): Found[]              // { line, title, message: string[], fromTail }
    signatureOf(title: string, message: string[]): string
    digestJobs(jobs: { id, name, lines }[]): Entry[]  // { signature, count, titles, message, step, fromTail, jobs: [{id,name,line}] }

Tests: TAP `not ok` with its message; passing "... is a FAIL" lines ignored; 39 equal Jest errors give one
entry, count 39; three OS jobs give one entry, three jobs; different values give two; step attribution
and line numbers; `##[error]`/npm errors; no pattern gives the step's tail; secrets hidden with line
count kept; 200,000 lines and a 5 MB line under 5 s.

## Task 2: command for a file or pipe (`src/digest.ts`, `src/cli.ts`)

    parseDigestArgs(args): DigestArgs              // throws on unknown or conflicting options
    render(report: Report, maxLines): string
    digestCommand(root: string | null, args, deps?): Promise<number>   // exit code

Saves `.claude/state/logs/ci-file.log`; adds `.claude/state/.gitignore` when git would not ignore it.
Tests (through `bin/quietloop.mjs`): exit 1 and output; `-` reads stdin; `--json` schema
`quietloop.digest/1`; `quietloop log ci-file` shows the named line; works outside git without saving;
unknown option exits 2; unmatched file exits 1, not 0.

## Task 3: GitHub Actions (`src/digest-github.ts`, `test/digest-github.test.mjs`)

    type Gh = (args: string[]) => Promise<{ code: number | null; out: Buffer; err: string; cut: boolean }>
    fetchRun(gh: Gh, sel: { run?: string; branch?: string; pr?: number }): Promise<Fetched>
    // { run?, jobs: { id, name, text }[], jobsFailed, notes: string[], verdict: "failed" | "passed" | "none" }

Tests with a fake `gh`: newest commit passed (exit 0) does not report older failures; still running and
cancelled give exit 2; `--allow-escape-sequences` falls back on "unknown flag"; signed out and missing
`gh` give a clear exit 2; one job log missing is a note; more than 20 failed jobs are stated; a failed run
with no failed job is reported; `--pr` uses the head commit.

## Task 4: MCP, help and docs
`ci_digest` in `src/mcp.ts` (tests in `test/digest.test.mjs`: rejects `.env`, `..`, absolute paths, two
sources at once). `HELP`, `docs/commands.md`, `README.md`, `skill/SKILL.md`, `CHANGELOG.md` (Unreleased).

## Done when
`quietloop full` is green, and `quietloop digest --gh 49010611067` on this repo names the real failure.
