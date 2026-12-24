<!-- quietloop:start -->
## Checks (quietloop)

- While working, run `quietloop --changed`. Before saying you are done or committing, run `quietloop full`. Read only the summary it prints. If it says more lines are hidden, ask for exactly the lines you need with `quietloop log <gate> --grep <text>` (or `--lines 40-80`); don't open whole log files. Through MCP, `detail: "compact"` gives the shortest reply and `get_job_log` the same slices.
- A check is skipped when it already passed on exactly the same inputs. After a fix, re-run the same command.
- Never delete, skip or weaken a test, an assertion, a lint rule or a type check to make checks pass. If one is genuinely wrong, say so and why. `quietloop guard` lists such changes.
- A result marked FLAKY failed earlier on the same code: don't change code for it; mention it.
- If you cannot fix a failing check, run `quietloop blocked --reason "what you tried and what stops you"`, then tell the user it is still failing. It needs a failing run on this exact code and never exits 0; don't describe the work as done.
- When you hand work over, run `quietloop receipt` and include its output in your summary or pull request.
<!-- quietloop:end -->

## Working on quietloop itself

The block above is written by `quietloop init --agents` (`src/agents.ts`); don't edit it here. Everything below is about this repository. The ground rules are in [CONTRIBUTING.md](CONTRIBUTING.md).

### Where things are

The first lines of each file in `src/` say what it does and why. The main path of a run:

| File | Job |
|---|---|
| `cli.ts` | Commands and options |
| `config.ts` | `quietloop.yml` or `.claude/gates.json` → a `Project` (`types.ts`) |
| `gate.ts` | The core: the snapshot of the code, cache keys, which jobs run or are skipped, the summary |
| `engine.ts`, `exec.ts` | Runs the job graph; runs one process |
| `adapters/` | Command and report reading per tool (Vitest, Jest, Playwright, JUnit, ...) |
| `guard.ts`, `guard-base.ts` | The tamper guard, and what a change is compared with |
| `receipt.ts`, `ci.ts` | Evidence of what ran; the CI command that `action.yml` runs |
| `hook.ts`, `redirect.ts`, `plugin.ts` | Claude Code hooks and plugin |
| `mcp.ts` | The MCP server |

### Rules

- **`dist/` is committed and built from `src/`.** The GitHub Action and the plugin run it as it is. `npm test` builds it; commit the result, never edit it. CI fails when it does not match.
- **Never weaken the tamper guard.** Don't drop a finding, widen an allow list or let a change loosen the guard that judges it. A new pattern needs a case that must be found and a similar one that must not.
- **A skip needs a pass on identical inputs.** When unsure whether something belongs in the cache key, put it in. A key that changes only costs one extra run.
- **No new runtime dependencies.** Zod and YAML are bundled at build time.
- **Tests use `node --test`** and import from `dist/`, so build first: `npm run build && node --test test/guard.test.mjs`. `test/helpers/repo.mjs` makes a throwaway repo. Assert on counts and events, not on times: CI runs on Linux, Windows and macOS.

### Releases

Only GitHub Actions publishes: pushing a `v*` tag starts it. Never run `npm publish`, and don't push a tag or `master` unless the owner asked for that release. The steps are in CONTRIBUTING.md.
