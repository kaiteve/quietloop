# Design: repeated-failure guard ("STUCK")

## Why
An agent can retry the same fix again and again, then describe the work as done while the check is still
red. Quietloop sees every run, so it can say when a failure is not moving. It reports; it does not choose
the fix, and it uses no AI.

## Rules
- **Attempt:** a job fails on inputs that differ from its last failing run (a new cache key). Re-running
  unchanged code is not an attempt.
- **Same failure:** equal file, test name, message and values. Line and column numbers, runner paths and
  timings are ignored. A changed value is a different failure.
- Tracked **per failure**, per job: fixing other failures does not hide one that stays.
- A failure that is absent from the next failing run starts again. A pass clears the job. Changed-file runs
  are counted separately from full runs, because they may not run the same tests.
- Timed-out, cancelled and could-not-run results change nothing. No recognised failure means nothing is
  claimed as repeated.
- **STUCK** at 3 attempts.

## Where it shows
    STUCK: 1 failure unchanged on 3 or more different versions of the code.
      test (3x): adds up: Expected: 1 | Received: 2
      Report it as still failing, not as done.

The same text reaches the Claude Code finish hook. `--json` and the MCP compact reply carry `stuck`.
A receipt's reason line for the failed job says how many versions it failed on; its schema is unchanged.

## State
`state.loop[job slot][signature] = { attempts, key, title }` in `.claude/state/gates.json`.

## Tasks
1. `src/loop.ts` (identity and counting) and `src/patterns.ts` (the shared error patterns).
2. Wire into `check()`; output, `--json`, compact reply, receipt reason.
3. Docs and changelog.

## Not in this version
Changing the finish hook's three-round limit, a configurable threshold, suggesting fixes.
