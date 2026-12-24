# Changelog

## Unreleased

- **`/quietloop:setup` in the Claude Code plugin.** Shows what it would change in the repo, applies it after you agree, and runs the checks for the first time.
- **The plugin says how to start.** In a repo that has checks but no quietloop config it shows one line, once per repo. Nothing is written to the repo.
- **`quietloop setup --team`** adds the quietloop marketplace to the repo's `.claude/settings.json`, so teammates find the plugin. With the plugin on, setup offers it.
- **Fixed: a failing `node --test` test was shown without its name.** Each failing test is now listed with its error.
- **Fixed: `init` and `setup` took npm's placeholder `test` script for a check.** It always fails ("Error: no test specified"), so a new repo could never pass.
- The README is shorter: the reference sections moved to `docs/`.
- **Slow suites can be split.** `shards: 3` on a job runs it in three parts, `parallel: 2` two at a time. Each part is remembered on its own, so a run that was cut off continues with the parts that are left. The job passes only when every part passes, and a drop in the number of tests is measured over all parts together. See [Splitting a slow suite](docs/config.md#splitting-a-slow-suite).
- **The hook before shell commands costs almost nothing now.** For a command that is no check (most of them) it took about 0.35 s on top of starting Node; now it is about 0.03 s.
- **Fewer checks slip past the hook.** `cd <folder> && npm test` is judged by that folder and its config, also in another repo, and `tsc --noEmit -p .` counts as the type check. It follows `cd` only within the same repo or into a repo where quietloop has run before (remembered in `~/.quietloop/repos.json`), because the hook runs before anyone has allowed the command. A folder the shell has to work out (`cd $APP`) is still let through, and so is a build followed by something that may use its output (`npm run build && npm start`).
- **The adoption figure in `quietloop report` is more accurate.** A run of a few named tests (`vitest run orders`) counts as a single-file run, and the report says how many raw runs were one part of a split suite.
- **Faster runs, most of all with many new files.** The tamper guard and `review-scope` started one or two git processes for every untracked file; now the number does not grow with the files. A small run also starts fewer: finding the main branch, reading the committed config and comparing with HEAD take fewer calls. What is checked does not change.
- **Fixed: the tamper guard and `review-scope` missed untracked files with non-ASCII names.** A skipped test in a new file called `naïve.test.js` was not reported.
- **Setup for more stacks.** `quietloop init` and `quietloop setup` write `pnpm`, `yarn` or `bun` commands when the repo uses one of them (by its lockfile, else `packageManager`), and set up Go, Rust, Java (Maven, Gradle) and .NET projects. The pre-command hook recognises their raw check commands (`pnpm test`, `go test ./...`, `cargo test`, `dotnet test`, `mvn test`, ...).
- **Fixed: a failing Maven test was shown without its name.** Surefire's list of failing tests and Maven's compile errors are now in the summary.
- **Going back to code that passed is a skip.** The last ten clean passes of each check are kept for 14 days with their evidence, not only the latest one, so a revert, a stash or a switch between branches does not run them again. A failure or a flaky pass on the same inputs ends an earlier pass.
- **Fixed: undoing an edit made while a check ran could skip the check.** The pass was kept for the code from before the edit, which may never have passed, so with `--changed` going straight back to that code was a skip.

## 0.24.0

- **quietloop is a Claude Code plugin.** `claude plugin marketplace add litsense-labs/quietloop`, then `claude plugin install quietloop@quietloop`, brings the hooks, the skill, the MCP server and the `quietloop` command, and `claude plugin update` updates them together. The plugin's files come from this npm package.
- **A turn is checked once.** When quietloop hooks from `quietloop hooks install` are still in your user settings, the plugin's hooks step aside and say so once per session. It also tells you when the `quietloop` on your PATH is older than the plugin.
- `quietloop doctor`, `setup` and `hooks` know about the plugin: no second set of hooks is installed, and `doctor` lists what is left over from the npm setup.
- The hooks and the skill now follow `CLAUDE_CONFIG_DIR` when it is set.

## 0.23.0

The first release on npm since 0.13.3. It includes everything listed under 0.14.0 to 0.22.0 below, which were not published to npm: `quietloop setup`, `doctor`, `blocked` and `digest`, strict CI, and time-first savings.

- **Fixed: `--changed` could pass broken code.** It looked only at uncommitted changes, so work that was already committed was skipped as `no related changes`, also by the Claude Code finish hook. It now looks at everything changed since the job's last full pass, or since the branch left main. Where there is neither, a `NOTE` says only uncommitted changes were looked at.
- **Fixed: a deleted or renamed file was ignored by `--changed`.** The whole job now runs, because what used the file may be broken. It also runs when there are too many changed files for one command line.
- **Fixed: a narrowed test run could become the normal count without being merged,** when the base branch moved for another reason. A lower count is now accepted only once the base contains the change that caused it.
- **Fixed: `quietloop ci --strict` could compare the code with itself** and find nothing. It now exits 2. The commit compared with is fixed, and strict findings are collected, before any job runs, so a job can't move the branch or put a deleted test back. The same holds for `guard: { block: true }`.
- **Fixed: `quietloop digest` blamed the workflow file when jobs were cancelled.** It now names the cancelled jobs.

## 0.22.0

- **CI can block a pull request that deletes tests.** `quietloop ci --strict`, and `strict: "true"` on the GitHub Action, fail on any tamper finding and on a receipt that is not verified, whatever the repo's config says (a switched-off guard and allow lists are ignored). With nothing to compare with, it exits 2. `examples/quietloop-strict.yml` is a ready-to-copy workflow; make its check required so it stops the merge.
- **Fixed:** `quietloop ci` exited 2 with `Unknown workflow: full` when the config defined jobs but no workflows.

## 0.21.0

- **Old breakage is labelled.** A failed check is also run on the code from before the change (where the branch left main), in a temporary copy with `node_modules` linked in. Failures found there too are listed as `failing before this change`; if the check passed there, the run says `passes without this change`. Nothing is labelled unless the same failure is seen. Checks over 60 seconds are not run twice: add `--baseline` to do it anyway. The job's command runs one extra time, so a command with side effects has them twice.

## 0.20.0

- **A flaky test you changed fails the run.** When a check fails and then passes on the same code, and the failing test file was changed on this branch, the run fails until the code changes. Flaky tests you did not touch still only warn.

## 0.19.0

- **A narrowed test run shows on the receipt.** When a full run has fewer than 80% of the tests of the one before (`pytest -k`, a narrowed script), the run prints `NARROWED` and the receipt is `verified with findings`, with both commands. The receipt now also lists how many tests each check ran. The smaller count becomes normal once the change is committed on the base branch. Needs a job whose adapter reports test counts.

## 0.18.0

- **Savings lead with time saved.** `quietloop savings`, its HTML page and the weekly `report` now put the check time the cache saved first, then the tokens.
- **No figure counts output an agent could never read.** The "would have used" side of every token estimate (`savings`, `report`, `report --efficiency`) now counts at most 30,000 characters of one command's output, the most Claude Code shows an agent. A 1 MB log used to count as 250k tokens and now counts as 7.5k. Expect the token figures to fall, in one real week from about 923k to about 568k; the time figures do not change. `savings --json` gains `readCapChars`.
- **Each headline number says how it is calculated.** A "How:" line under the time and token figures, and under each card on the HTML page.

## 0.17.0

- **`quietloop setup`: one command for a new repo.** Shows what it will change (the quietloop config built from your scripts, the check rules in `AGENTS.md`, `.claude/state/` in `.gitignore`, the Claude Code hooks in your user settings), asks, applies it, then runs the quick checks twice: the first run shows the result, the second shows how many were skipped because they already passed on the same code. `--yes` applies without asking (required when there is no terminal), `--dry-run` changes nothing, `--no-run` skips the check runs, `--settings <file>` for another settings file. A repo it cannot build checks for is reported before anything is installed. Exit 0 set up and passing, 1 set up but the checks fail, 2 nothing done.

## 0.16.0

- **`quietloop doctor`.** Checks node (22 or newer), git, the quietloop config and the Claude Code hooks in one run, and prints the fix under each problem: an invalid config, no config, hooks not installed, only some hooks installed, a hook that points at a quietloop or node that is gone, and a hook that relies on `node` being on the PATH. Warnings do not fail the run; a failed check exits 1. `--json` for scripts, `--settings <file>` for another settings file. It works outside a git repository and changes nothing.

## 0.15.0

- **The hooks work when `node` is not on the PATH.** `quietloop hooks install` now writes the absolute path of the node that installed them, so the auto-check and the redirect still run from an editor started without a shell PATH, or a minimal shell. Run `quietloop hooks install` again to update hooks you already installed; the old ones still work where `node` is on the PATH. If you move or upgrade Node to another folder, run it again.

## 0.14.0

- **`quietloop blocked --reason "..."`: the honest "I'm stuck" exit.** For an agent that cannot fix a failing check. It needs a failing run on this exact code (otherwise it is refused, exit 2) and never exits 0. The Claude Code finish hook then hands back to the person with the reason instead of sending the agent round again, and the receipt stays NOT VERIFIED with the reason on the failed check. Changing the code ends the block. The rules `init --agents` writes now mention it.
- **Repeated failures are called out.** When the same failure survives 3 different versions of the code, the run prints `STUCK` with the failure, and says to report it as still failing. Re-running unchanged code does not count; moved line numbers are ignored, changed values are not; a pass clears it. Also in `--json`, the MCP compact reply and the receipt's reason line.
- **`quietloop digest`: the distinct failures of a CI log.** Reads a GitHub Actions run through `gh` (`--gh`, `--branch`, `--pr`) or any log from a file or pipe. The same error across jobs or formats is one entry with its line number; `quietloop log ci-<job-id>` shows the lines around it. A run that is still going or cancelled is never reported as passed. New MCP tool `ci_digest`. Receipts are unchanged.

## 0.13.3

- **A run that changes its own inputs no longer ends unverified.** A check that rebuilt committed output (or an edit made during the run) left `RESULT: PASS` but a receipt saying "not run on this code". The affected jobs now run once more on the current code. If the files still differ afterwards, the run says so. `--changed` runs are not rerun.

## 0.13.2

- **Published from GitHub Actions.** The first release through npm trusted publishing, so the package carries provenance and no npm token is involved. The code is the same as 0.13.1.

## 0.13.1

- **`quietloop init` no longer writes a config that is never read.** In a repo with `quietloop.yml`, `init` and `init --agents` also wrote `.claude/gates.json`, which `quietloop.yml` takes priority over. They now leave it out; `--force` still writes it.

## 0.13.0

- **Raw check commands are pointed to quietloop.** `quietloop hooks install` now also adds a Claude Code pre-command hook: a command such as `npm test` that a configured job already covers is not run, and the reply names the `quietloop run` command to use. Commands with extra arguments, single-file test runs and checks no job covers run as before. `QUIETLOOP_RAW=1` in front of a command lets it through; `hook: { redirect: false }` switches it off.
- **The savings report counts `npm test`.** It was missed as a raw check command, so the share of checks run through quietloop read higher than it was.

If you already installed the hooks, run `quietloop hooks install` again to add the new one.

## 0.12.0

A pass you can trust.

- **A flaky pass is no longer cached.** A job that passed after failing on the same code, or only on a retry, runs again next time. `--fail-on-flaky` (runs and `quietloop ci`) makes it fail the run.
- **A test run with every test skipped fails.** Applies to adapters that read a test report; `--changed` runs and `allowEmpty` are exempt. Jobs judged only by exit code (`npm-script`, `shell`) can't be checked.
- **Erased and invisible text can't reach the agent unmarked.** Failure output and `quietloop log` apply carriage returns, backspaces, erase codes and relative cursor moves, say how much was left out, and escape zero-width, direction-control, tag and control characters. Log files on disk are unchanged.

What you may notice:

- A flaky check runs one more time than before.
- A suite where everything is skipped now fails.
- Failure output may carry a `bytes of erased output hidden` note.

## 0.11.1

**Security: an agent could get around the tamper guard.** Please upgrade.

- **A change can't loosen the guard that checks it.** Guard settings are now read from the code the change started from as well, and the stricter ones apply. Before, turning the guard off or adding an `allow` entry in the same change hid the findings from runs, receipts and `quietloop ci`. A pinned policy still approves the settings it was pinned with.
- **Committing a change doesn't hide it.** `guard`, `receipt` and check runs compare with the branch the work started from instead of the last commit, and the Claude Code auto-check compares with where the turn started. The output names what it compared with.
- **`QUIETLOOP_POLICY_SHA256` can't override a local pin.** Where there are both, both must match.
- **The auto-check can't be silenced during the turn** by `hook: { enabled: false }` or by deleting the config.
- **More hiding places closed:** tests marked as binary in `.gitattributes`, tests renamed so they no longer run, test files with a space in their name, and the git settings `diff.noprefix` and `diff.mnemonicPrefix`.
- **`receipt --base` refuses an unknown branch or commit** (exit 2). Before, a typo compared with the last commit and could say `VERIFIED`.

What you may notice:

- Receipts on branches say `VERIFIED, WITH FINDINGS TO REVIEW` more often, because committed test changes now show.
- With `block: true` and no pin, removing a test on purpose needs its `allow` entry merged first.
- After pulling someone else's test deletion during a turn, the auto-check may stop once and ask for an explanation.

Also in this version:

- **Smaller `review.diff`.** `review-scope` now writes the diff with one line of context (`-U1`) and leaves out prose and generated files (`*.md`, `docs/**`, lockfiles, snapshots, minified files, source maps). They still appear in the file list, marked `~`, so nothing is hidden. On one real repo the diff went from 39 KB to 25 KB.
- **`validate` hints at inconsistent `inputs`.** When some jobs ignore docs and markdown and others still hash them, `validate` prints a `HINT:` line (and `hints` in `--json`) naming the jobs that re-run on a docs-only edit. It never changes the exit code. Jobs that read prose (markdownlint, vale, prettier, spell checkers) are not flagged.

## 0.11.0

Fixes found by running 0.10.0 against real project shapes, plus one small view for the savings. See `docs/validation-0.11.md`.

- **Cache key hardening.** The key now includes the OS and architecture, the version of the job's toolchain (an allowlisted `--version` probe: dotnet, python, pytest, ruff, mypy, go, cargo, java, mvn, gradle, node, npm, …) and the project's lockfiles and project files, so a dependency or toolchain change can no longer reuse a stale pass. **The first run after upgrading runs every job once.**
- **`init` supports Python and .NET**, and repos with more than one stack (job names are prefixed to stay unique).
- **`verify-receipt` recomputes the verdict** from the receipt's own checks and refuses an edited one (`RECEIPT INCONSISTENT`). Receipts are still unsigned files; see `docs/evidence.md`.
- **`quietloop savings [--days N] [--json] [--html]`**: a simple view of what was saved per process (job) and per project: what an agent would have used without quietloop, what it received, tokens and time saved. `--html` writes one self-contained page. Local only, estimates (bytes ÷ 4), an upper bound.
- **Tamper Guard** now flags skipped .NET tests (`[Fact(Skip=...)]`, `[Ignore]`, `[Skip]`); a 23-case corpus guards against false positives and negatives.
- **`dotnet build` / `dotnet test` failures are recognised** in the compact failure output.

## 0.10.0

Less context for the agent, measured. The checks, receipts, policy pin and tamper guard are unchanged.

- **Smaller failure output.** Repeated messages are shown once with a count (`(×5)`), generic lines that differ only by numbers are collapsed (two shown, the rest counted), and the first stack frame of your own code is kept under an assertion. Lines that name a location or a failing test are never collapsed. When the cap hides lines, the output says how many and how to get them.
- **`quietloop log <job>`** and the MCP tool **`get_job_log`**: a bounded slice of a job's full log (60 lines by default, 400 at most) by `--grep` with context, line range or tail, instead of reading the log file. Full logs are still kept in full.
- **MCP response profiles.** `run_checks` and `run_workflow` take `detail`: `compact` (one line when green), `standard` (default, unchanged), `detailed`, `full`. The non-default profiles also return a small `structuredContent` result. In the repository's own measurement a noisy failure was 706 bytes in `compact` against 2,113 in `standard`, and the tool list shrank from 4,169 to about 3,350 bytes even with the new tool.
- **Per-run efficiency record** in `--json` (`efficiency`): raw output bytes, bytes returned, reduction, estimated tokens (bytes ÷ 4) and tokens avoided, jobs executed / skipped / passed / failed, time run and avoided. Estimates only; not provider billing.
- **`quietloop report --efficiency [--days N] [--json]`**: reduction, estimated tokens avoided, cache hit rate, time saved, run success rate and the size of MCP replies, compared with the previous period. Local only; no dashboard.
- **`envVars` in the config**: names of environment variables whose (hashed) values join the cache key, so `NODE_ENV=production` after a green run no longer skips the checks when you listed it. Off unless listed; configs without it keep their cache keys and policy pins.
- Agent rules (`AGENTS.md` block, skill, MCP instructions) now point to `quietloop log` / `get_job_log` instead of opening whole log files.
- An audit of what already existed and what was measured is in `docs/efficiency-audit.md`.

## 0.9.1

- Documentation: the README is rewritten as a complete guide (configuration, adapters, receipts and verdicts, the policy pin, the GitHub Action inputs and outputs, the security model and troubleshooting). No code changes.

## 0.9.0

quietloop becomes a small workflow engine for checks. Existing `.claude/gates.json` files keep working and run on the same engine.

- **`quietloop.yml`**: jobs with `run` (a program and its arguments, no shell), `shell` or an `adapter`; `needs`, `cwd`, `timeout`, `retries`, `optional`, per-job `changed` commands; named workflows of parallel steps with a concurrency limit. The whole file is validated before anything runs, with every problem listed. See [docs/config.md](docs/config.md) and [examples/](examples/).
- **Engine**: jobs move through CREATED, VALIDATED, QUEUED, RUNNING and SUCCEEDED / FAILED / CANCELLED, or BLOCKED when a job they need failed. Retries mark a pass after a failure as FLAKY. Timeouts and Ctrl+C stop the whole process tree. A second run in the same repository waits for the first. Every run is journaled; a run whose process died shows as INTERRUPTED.
- **Adapters** for TypeScript, Vitest, Jest, Playwright Test, npm scripts, builds and any tool that writes JUnit XML. Results come from the tool's own report: exit 0 with failed tests, no tests at all, or a build that didn't rewrite its outputs all fail. Tools run from `node_modules`, never downloaded. See [docs/adapters.md](docs/adapters.md).
- **Receipt v3**: each check says whether quietloop **observed** it or it was **claimed** (`quietloop import <job> --junit <file>`), whether it is mandatory, its test counts and tool version; the receipt records the config, workflow and policy fingerprints. New verdict `verified-with-claims`. Optional jobs are listed but do not decide the verdict. `verify-receipt` still reads v1 and v2. See [docs/evidence.md](docs/evidence.md).
- **Policy pin**: `quietloop policy pin` (a person at a terminal only; refused in CI, under AI agents and through MCP) or `QUIETLOOP_POLICY_SHA256` / the Action's `policy` input in CI. A run whose check config differs from the pin is blocked.
- **New commands**: `run`, `status`, `runs`, `validate`, `workflows`, `detect`, `policy`, `import`, `init --yaml`, `receipt --workflow`. Every command is documented in [docs/commands.md](docs/commands.md).
- **MCP**: new tools `run_workflow`, `detect_project`, `list_workflows`, `validate_workflow`, `get_execution_status`, `get_execution_report`, `verify_receipt`. No tool can pin the policy, import a claim or skip a mandatory job.
- **Redaction**: secret-looking environment values (including a job's own env) and token shapes, including passwords in URLs, are cut from logs as they are written.
- **Changed behaviour**: every job, including `.claude/gates.json` gates, now has a timeout, 60 minutes unless set. When `quick` or `full` isn't defined, it means every job instead of an error.
- **Inside**: rewritten in TypeScript with Zod; Zod and YAML are bundled into `dist/`, so installing quietloop still installs nothing else.

## 0.8.2

- **Security: shell injection in `--changed` mode.** Changed file names were put into the gate command inside double quotes, where a POSIX shell still runs `$(…)` and backticks, so a file with a crafted name could run a command when `quietloop --changed` (or the auto-check hook) ran on Linux or macOS. Names are now single-quoted for POSIX shells. On Windows, names that cmd.exe would expand (`%`, `!`) or can't quote (`"`) are refused, as are control characters everywhere; when a name is refused, the full gate runs instead, so nothing goes unchecked. Upgrade if you use `--changed` or the hooks.
- `--changed` now sees non-ASCII file names (git quoted them before, so they never matched).

## 0.8.1

- **Report: honest agent adoption.** Each tool call is counted once (transcripts repeat lines, which doubled both sides). quietloop counts only when it is the command run, not when a path or `git -C` mentions it. Raw checks no longer include E2E scripts (`test:e2e`, `test:journey`) or text in quotes, heredocs and commit messages. Single-file test runs (`vitest run a.test.ts`, `pytest tests/test_x.py::t`) are shown apart and left out of the percentage.

## 0.8.0

- **GitHub Action** (`uses: litsense-labs/quietloop@v0.8.0`): runs your checks on pull requests and pushes, compares the pull request with its target branch for test tampering, writes the receipt to the job summary, marks findings on the changed lines and uploads the receipt files. With `attest: true` the receipt is signed with a GitHub artifact attestation, which anyone can check with `gh attestation verify`. Check logs are never uploaded and anonymous usage counts are off inside the action.
- **`quietloop ci`**: the same for any CI system. It runs the checks, writes `quietloop-receipt.json`, `.intoto.json` and `.md`, and exits 1 when a check fails (or when findings block).
- **Receipt v2**: each check records its command, exit code and a SHA-256 digest of its output, and the receipt records where it ran (quietloop, Node.js, OS, CI run). `quietloop receipt --in-toto` writes an in-toto Statement v1 whose subject is the git tree. `verify-receipt` reads v1, v2 and in-toto receipts.
- **Tamper guard `assert-weakened`**: flags an exact assertion swapped for a weak one, such as `toBe(100)` → `toBeDefined()`, `toHaveBeenCalledWith(x)` → `toHaveBeenCalled()`, `assertEqual` → `assertTrue`, `assert.Equal` → `assert.NotNil`. Works for JavaScript/TypeScript, Python, Go, Java and C#.
- A receipt with findings but all checks green now says "To review" instead of "Not verified because".

## 0.7.0

- **Tamper guard** (`quietloop guard`): finds changes that make checks pass without fixing anything: deleted or skipped tests, removed assertions, changed expected values, silenced lint/type checks, weakened check settings, edits to test scripts and gate config. Shown as warnings after every run; `"guard": { "block": true }` makes them fail the run. In the Claude Code auto-check, findings that are new in the agent's turn block once.
- **Verification receipt** (`quietloop receipt`, `quietloop verify-receipt`): proof of what passed on exactly this code, with tamper findings, for a pull request or CI.
- **Any agent**: `quietloop init --agents` writes the rules into `AGENTS.md` (and `CLAUDE.md` when present); `quietloop mcp` is a dependency-free MCP server with `run_checks`, `guard`, `receipt` and `review_scope`.
- MIT licence, security policy, contributing guide, CI on Linux, Windows and macOS. Node.js 22 or later.

## 0.6.0

- Telemetry through a neutral relay; generic README and skill.

## 0.5.x

- Per-gate inputs and hidden inputs in the cache key, parallel steps, changed-files mode, `--json`, `--max-lines`, flaky flag, errors grouped by file, `quietloop why`, Claude Code auto-check hooks.

## 0.1.0 – 0.4.x

- Cached, failures-only checks; review scoping; local stats and savings report; anonymous usage counts.
