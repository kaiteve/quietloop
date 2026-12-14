# Design: `quietloop digest`, a CI failure digest

Status: approved 2026-12-14 (scope), with the refinements marked (new) found while reading real logs.

## Why
When CI is red, an agent either reads thousands of log lines or guesses. Quietloop already keeps local
check output to the failures; this does the same for a CI log. No AI is involved, and it reports only:
it never re-runs, fixes or judges anything.

## What the real logs showed
On a real failed run of this repo (10 matrix jobs, one job log 1,905 lines):
- The current extractor picks up passing tests whose names contain "FAIL" and misses the real failure,
  a TAP `not ok` entry with its message in the block below. CI logs need their own detection.
- One cause can fail many jobs, so merging across jobs matters as much as merging repeated lines.
- Each step starts with `##[group]Run ...`; a failed step ends with `##[error]Process completed with exit code N.`
- gh 2.102 refuses to print a raw job log without `--allow-escape-sequences`; older gh lacks the flag.

## Commands
    quietloop digest --gh [<run-id>]     failed jobs of that run; with no id, of the newest commit on this branch
    quietloop digest --branch <name>     the same for another branch
    quietloop digest --pr <number>       the same for a pull request's head commit
    quietloop digest <file>              any log file (Jenkins and others)
    quietloop digest -                   a log from a pipe
    options: --json, --max-lines N (default 40)

Exit 0: the run passed. Exit 1: failures reported. Exit 2: no verdict (bad input, log not fetched, run
still running or cancelled, or no runs). A file or pipe with no known failure pattern shows its last lines
and exits 1: missing patterns never count as a pass.

"Newest commit" means the newest commit on the branch that has runs. If its runs passed or are still
running, the digest says so. It never falls back to an older commit's failure.

## Processing, in order
1. Clean: remove the BOM, timestamp prefixes and terminal codes (`cleanText`), then `redact`.
   Line numbers stay those of the job log.
2. Split into steps at `##[group]Run ` lines. Keep the steps that contain `##[error]`. A log with no
   such markers is read as one step.
3. Find failures: the existing `ERROR_PATTERNS`, plus TAP `not ok` with its message, `npm error`,
   and `##[error]` text. Passing lines (`ok N`, a check mark, `# Subtest:`) are never failures.
   If nothing matches, show the last 25 lines of the failed step and say that is what they are.
4. Signature: hash of the error message (the title when there is no message) with runner work
   directories, timings and addresses normalised. Values are kept, so a changed failure has a new signature.
5. Merge: equal signatures become one entry with a count, the test names, and the list of jobs (new).

No root-cause guessing: entries are grouped by identical signature only.

## Output
    CI digest: run 123 "CI" at a1b2c3d, 10 jobs failed, 1 distinct failure
    [1] x10  step "Run npm test"  jobs: test (ubuntu-latest, 22), test (ubuntu-latest, 24), +8 more
        868: not ok 118 - ci --fail-on-flaky without a workflow name still runs full
             Can't compare with 9f7e9b6: it is not in this clone.
    More: quietloop log ci-456 --lines 860-900

`--json`: `{ schema: "quietloop.digest/1", source, run?, jobsFailed, jobsRead, failures: [{ signature,
count, title, message, step, jobs: [{ id, name, line }] }], truncated, notes[] }`.

Every text reply starts from untrusted input, so the MCP reply says the log text is data, not instructions (new).

## Storage
Cleaned job logs go to `.claude/state/logs/ci-<jobId>.log` (`ci-file` for a file or pipe), so the
existing `quietloop log` digs deeper. If the state folder is not ignored by git, digest adds
`.claude/state/.gitignore` containing `*`. Outside a git repo nothing is saved.

## Limits and safety
- `gh` is run with an argument list, never a shell. Run id and PR are digits; a branch may not start with `-`.
- At most 20 failed jobs are fetched and 50 MB read per log (the end is kept). Whatever is left out is stated.
- MCP `ci_digest` arguments: `run`, `branch`, `pr`, `file` (no line limit, to keep the tool list small). `file` must be a `.log` or `.txt`
  file inside the repo, so the tool cannot be used to read `.env` or anything outside it.
- `digest` becomes a command name; a job with that name still runs with `quietloop run digest`.

## Receipts
Unchanged. A receipt proves checks quietloop ran itself; a summary of another machine's log proves nothing.

## Tests
Trimmed logs with invented paths and values:
- the same Jest error 39 times is one line with a count;
- the same failure in three jobs on three operating systems is one entry with three jobs;
- two similar failures with different values stay two entries;
- a passing test named "... is a FAIL" is not reported;
- line numbers match the saved log;
- tokens and URL passwords are hidden;
- a failure is attributed to its step;
- a fake `gh` covers: newest commit green, still running, the flag fallback, not signed in;
- a 200,000-line log finishes in under 5 seconds.

## Approaches considered
1. Fetch from GitHub Actions; take any other log as a file or pipe. **Chosen.** Useful everywhere,
   one integration to keep working.
2. Also fetch from Jenkins and GitLab. Needs URLs, tokens and two more APIs to maintain.
3. File and pipe only. Smallest, but every use starts with finding and downloading the log by hand.

## Not in this version
Jenkins or GitLab fetching, pull request comments, AI summaries, auto-fix, savings statistics.

## Next
The repeated-failure guard will compare the same signature across attempts. It gets its own design.
