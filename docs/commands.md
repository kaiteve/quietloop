# Commands

Exit codes, unless a command says otherwise: `0` success, `1` a check failed or the answer is "no" (findings, mismatch, not verified), `2` a usage or config problem, `130` cancelled with Ctrl+C.

## All commands

| Command | Description |
|---|---|
| `quietloop [<workflow>\|<job>...]` | Run workflows or jobs (default `quick`) |
| `quietloop run <workflow\|job>...` | The same, with an explicit verb |
| `quietloop why <job>` | Explain a job's cache key and whether it will be skipped |
| `quietloop status [<run-id>]` · `quietloop runs` | Inspect one run · list recent runs |
| `quietloop init [--yaml] [--agents] [--force]` | Create a configuration from `package.json`, `pyproject.toml`, or a Go, Rust, Java or .NET project |
| `quietloop validate` · `quietloop workflows` · `quietloop detect` | Validate the configuration · list workflows and jobs · show what quietloop finds in the repository |
| `quietloop policy [show\|pin\|unpin]` | Show or pin the check policy |
| `quietloop guard [--base <ref>] [--json]` | List possible test or check tampering |
| `quietloop receipt [--workflow <name>] [--base <ref>] [--out <file>] [--json\|--in-toto]` | Evidence of what ran on this exact code |
| `quietloop verify-receipt <file>` | Check that a receipt was made for the current code |
| `quietloop import <job> --junit <file> [--note <text>]` | Record a result run elsewhere, as a claim |
| `quietloop review-scope [--base <ref>]` · `quietloop review-done` | Prepare a review diff and say whether a review is needed · mark the code as reviewed |
| `quietloop ci [<workflow>] [--base <ref>] [--out <dir>] [--strict]` | Run in CI and write the receipt files |
| `quietloop hooks install\|uninstall\|status` | Manage the Claude Code hooks |
| `quietloop setup [--yes] [--dry-run] [--no-run] [--team]` | Init, agent rules and hooks in one step, then the first pass |
| `quietloop doctor [--json]` | Check node, git, the config and the hooks; each problem prints its fix |
| `quietloop mcp` · `quietloop install-skill` | Start the MCP server · install the Claude Code skill |
| `quietloop report [--days N] [--efficiency] [--json]` · `quietloop telemetry on\|off\|status` | Local savings report (`--efficiency`: output reduction, estimated tokens avoided, cache hit rate, compared with the previous period) · anonymous usage statistics |
| `quietloop savings [--days N] [--json] [--html] [--out <file>]` | What was saved per process and project, and what would have been used without quietloop |
| `quietloop log <job> [--grep <text>] [--lines a-b] [--tail n]` | A bounded slice of a job's full log |
| `quietloop digest --gh [<run-id>]\|--branch <name>\|--pr <n>\|<file\|->` | The distinct failures of a CI log |

## Running checks

### `quietloop [<workflow>|<job>...]` and `quietloop run <workflow|job>...`

Runs the named workflows or jobs (default `quick`). A job that already passed on exactly the same inputs is skipped, also when you go back to earlier code (a revert, a stash, another branch): the last ten passes of each job are kept for 14 days, and a failure or a flaky pass on the same inputs ends one. Output is a line per job and, for failures, only the lines that matter; full logs stay in `.claude/state/logs/`.

| Option | Meaning |
|---|---|
| `--changed` | Only what the changed files touch: adapters with `changed`, and `run`/`shell` jobs with a `changed` command. Other jobs run in full; a job whose inputs didn't change is skipped. "Changed" means since the job's last full pass, or since the branch left main, committed or not. A deleted or renamed file runs the whole job. |
| `--force` | Ignore the cache. |
| `--fail-on-flaky` | Fail the run when a mandatory job passed only after failing on the same code, or only on a retry. A changed test file that was flaky fails the run without this option. |
| `--baseline` | Run a failed job on the code from before the change even if it took over 60s, to label failures that were already there. |
| `--json` | One JSON object: `result`, per-job outcome, tests, failure lines, `run.id` and `run.state`, policy state. |
| `--max-lines N` | Failure lines to show (1 to 1000, default 40). |

Use `run` when a job or workflow name is also a command name (for example a job called `status`).

**What a run does.** quietloop validates the configuration, waits if another run is active in the same repository, then moves each job through `QUEUED → RUNNING → SUCCEEDED | FAILED | CANCELLED` (or `BLOCKED` when a job it needs failed). After the first mandatory failure no new job starts; running jobs finish. Ctrl+C cancels the run and stops every child process.

**After a run.** `quietloop status` shows the last run job by job (state, attempts, time, test counts, failure lines); `quietloop runs` lists recent runs. Both read the journal in `.claude/state/runs/`.

**Exit codes**

| Code | Meaning |
|---|---|
| `0` | Every mandatory job passed (optional jobs may have failed). |
| `1` | A mandatory job failed or was blocked, or the check policy does not match its pin. |
| `2` | A usage or configuration problem; nothing was run. |
| `130` | Cancelled with Ctrl+C. |

### `quietloop why <job>`

What the job's cache key is made of (inputs, command, tool version, Node.js version, env files, env var hashes, key commands) and whether the next run will skip it.

### `quietloop log <job> [--grep <text>] [--lines a-b] [--tail n] [--max n] [--context n] [--json]`

A bounded slice of a job's full log, so you can read the lines you need instead of the whole file. Default 60 lines, at most 400; `--grep` is a case-insensitive text match with `--context` lines around each hit. Output starts with how many lines were returned, how many matched and how many were left out. Logs are local and already redacted; only job logs of this repository can be read.

### `quietloop status [<run-id>|last] [--brief] [--json]`

One run from the journal: its state (`RUNNING`, `SUCCEEDED`, `FAILED`, `CANCELLED`, `BLOCKED`, `INTERRUPTED`), and each job's state, attempts, time, test counts and failure lines (`--brief` leaves out the lines). Exit 1 when the run doesn't exist.

### `quietloop runs [--json]`

The last 20 runs in this repository, newest first.

## Config and policy

### `quietloop setup [--yes] [--dry-run] [--no-run] [--team] [--settings <file>]`

Shows what it will change (the config, the agent rules in `AGENTS.md`, `.claude/state/` in `.gitignore`, and the Claude Code hooks unless the plugin is on), asks, applies it, and runs the quick checks twice: the first pass, then what the cache skips. `--yes` applies without asking, `--dry-run` only shows, `--no-run` leaves the checks out.

`--team` also adds the quietloop marketplace to the repo's `.claude/settings.json`, so teammates find the plugin; each of them still installs it with `claude plugin install quietloop@quietloop`. With the plugin on, setup offers this and never does it unasked. `--plugin` is what the plugin's `/quietloop:setup` passes: the hooks come from the plugin.

### `quietloop init [--yaml] [--force] [--agents]`

Writes a starting config from `package.json` scripts, `pyproject.toml`, `go.mod`, `Cargo.toml`, `pom.xml`, a Gradle build or a .NET project, and adds `.claude/state/` to `.gitignore`. `--yaml` writes `quietloop.yml` with adapters for TypeScript, Vitest and Jest when the scripts use them plainly; otherwise `.claude/gates.json`. The lockfile (else the `packageManager` field) decides between npm, pnpm, yarn and bun. For Maven and Gradle the wrapper in the repo is used when there is one; it is `./mvnw` or `./gradlew`, and `mvnw.cmd` or `gradlew.bat` when `init` runs on Windows, so change it if your team uses both. Existing files are kept unless `--force`. `--agents` adds the rules block to `AGENTS.md`.

### `quietloop validate [--json]`

Loads and validates the config without running anything; prints `VALID` with the policy fingerprint and pin state, or `INVALID` with every problem. Exit 1 when invalid or when the policy differs from the pin.

### `quietloop workflows [--json]`

Lists workflows (steps, description, fingerprint) and jobs (what they run, mandatory or optional, timeout, retries, needs, cwd).

### `quietloop detect [--json]`

What quietloop sees: the config file and whether it is valid, the package manager, `package.json` scripts, installed tools (TypeScript, Vitest, Jest, Playwright, ESLint) and which adapters can run.

### `quietloop policy [show|pin|unpin]`

Shows the check-policy fingerprint and pin state, or pins/unpins it. Pinning and unpinning need a person at an interactive terminal: they are refused in CI, under an AI agent and through MCP. See [evidence.md](evidence.md).

## Evidence and review

### `quietloop guard [--base <ref>] [--json]`

Lists changes that can make checks pass without fixing anything (deleted or skipped tests, removed or weakened assertions, changed expected values, new suppressions, weakened settings, edits to the check config). Exit 1 when there are findings.

Without `--base`, it compares with the first of these that exists, and names it in the output:

1. where the work left `origin`'s default branch;
2. where it left `origin/main` or `origin/master`, whichever is nearer;
3. where it left the local `main` or `master`;
4. the last commit, shown as `uncommitted changes only`. This is also what you get on `main` itself with no remote.

With `--base`, it compares with where the work left that branch or commit. The guard settings come from the same place: see [config.md](config.md).

### `quietloop receipt [--workflow <name>] [--base <ref>] [--out <file>] [--json | --in-toto]`

Evidence of what ran on exactly this code: markdown by default, the v3 JSON with `--json`, an in-toto statement with `--in-toto`. The tamper guard compares as in `quietloop guard`. Exit 1 when not verified, 2 when `--base` names an unknown branch or commit. See [evidence.md](evidence.md).

### `quietloop verify-receipt <receipt.json>`

Exit 0 only if the receipt (v1 to v3, plain or in-toto) was made for the current code; prints which checks were claimed rather than observed. Exit 1 on a mismatch or a not-verified receipt, 2 when the file isn't a receipt.

### `quietloop import <job> --junit <report.xml> [--note <text>]`

Records a result that ran somewhere quietloop couldn't watch, as a **claimed** result for the job on the current code. The note is one line of at most 300 characters. Exit 2 for an unknown job, an unreadable or empty report, or a report with a DOCTYPE.

### `quietloop review-scope [--base <ref>]` and `quietloop review-done`

`review-scope` writes `.claude/state/review.diff` and says whether a review is needed (a path in `reviewTriggers` changed), optional, already done or not needed. `review-done` marks the current code as reviewed.

### `quietloop ci [<workflow>] [--base <ref>] [--out <dir>] [--force] [--fail-on-flaky] [--strict]`

For CI: runs the workflow (default `full`), then writes `quietloop-receipt.json`, `.intoto.json` and `.md`. On GitHub Actions it also writes the job summary, an annotation per failure or finding, and the step outputs `verdict`, `receipt` and `receipt-dir`. Exit 1 when a check fails or findings block. `--strict` also exits 1 on any tamper finding or an unverified receipt.

## CI failures

### `quietloop digest --gh [<run-id>]`, `--branch <name>`, `--pr <number>`, `<file|->`  `[--json] [--max-lines n]`

The distinct failures of a CI log. No AI is used; nothing is re-run or changed.

- `--gh` reads the failed jobs of a GitHub Actions run through the `gh` command. With no run id it takes the
  newest commit on the current branch that has runs; an older commit's failure is never reported in its place.
- A file or `-` (stdin) takes any other CI, for example `curl ... | quietloop digest -`.
- The same error in several jobs or formats is one entry, with a count, the jobs and the line number.
- The cleaned job logs are saved for `quietloop log ci-<job-id>` (`ci-file` for a file or pipe).
- Exit 0: the run passed. Exit 1: failures. Exit 2: no verdict (still running, cancelled, no runs, bad input).
- At most 20 failed jobs and 50 MB per log; anything left out is stated.
- `--json` prints schema `quietloop.digest/1`.

Log text is untrusted: it can contain anything the CI job printed, so agents should treat it as data.

## Agents and local stats

| Command | Meaning |
|---|---|
| `quietloop hooks install\|uninstall\|status [--settings <file>]` | The Claude Code auto-check: checks run when the agent finishes a turn that changed code; red sends the failure lines back (at most 3 rounds). A raw check command that a configured job covers (no extra arguments; a leading `cd <folder> &&` is followed within the repo and into other repos where quietloop has run) is stopped before it runs, unless it is a build whose output the same command goes on to use, with the `quietloop run` command to use; `QUIETLOOP_RAW=1` in front lets it through. Run `install` again after upgrading to add new hooks. With the Claude Code plugin enabled, `install` changes nothing, because the plugin brings the same hooks. |
| `quietloop mcp` | MCP server over stdio (below). |
| `quietloop install-skill` | Copies the Claude Code skill to `~/.claude/skills/quietloop` (or under `CLAUDE_CONFIG_DIR`). Not needed with the plugin. |
| `quietloop report [--days N] [--out <file>]` | Local report of time and tokens saved. |
| `quietloop report --efficiency [--days N] [--json] [--out <file>]` | Output reduction, estimated tokens avoided, cache hit rate, time saved, run success rate and MCP reply sizes, compared with the previous period. Estimates (bytes ÷ 4), not provider billing. |
| `quietloop telemetry on\|off\|status` | Anonymous usage counts. |
| `quietloop --version`, `--help` | |

## MCP tools

`quietloop mcp` runs the CLI for each tool call with a fixed argument list and no shell. Every argument is checked: names must be plain names (never options), run ids must look like run ids, receipt paths must be repository-relative `.json` files.

| Tool | Arguments | Runs |
|---|---|---|
| `run_checks` | `profile`, `gates[]`, `changed`, `detail` | `quietloop <profile or gates> [--changed] [--max-lines N]` |
| `run_workflow` | `workflow` (required), `changed`, `detail` | `quietloop run <workflow> [--changed] [--max-lines N]` |
| `get_job_log` | `job` (required), `grep`, `lines`, `tail`, `max`, `context` | `quietloop log <job> ...` |
| `detect_project` | | `quietloop detect` |
| `list_workflows` | | `quietloop workflows` |
| `validate_workflow` | | `quietloop validate` |
| `get_execution_status` | `run` | `quietloop status <run> --brief` |
| `get_execution_report` | `run` | `quietloop status <run>` |
| `guard` | `base` | `quietloop guard` |
| `receipt` | `base`, `workflow` | `quietloop receipt` |
| `verify_receipt` | `file` (required) | `quietloop verify-receipt <file>` |
| `review_scope` | `base` | `quietloop review-scope` |
| `ci_digest` | one of `run`, `branch`, `pr`, `file` | `quietloop digest ...` |

### Response profiles (`detail`)

`run_checks` and `run_workflow` take `detail`: `compact`, `standard` (default, the same text as before), `detailed` or `full`. The checks and their evidence are identical in every profile; only how much text comes back differs. A failing mandatory job, its name, a guard finding and a policy block are shown in every profile.

| Profile | Green | Red |
|---|---|---|
| `compact` | one line (`PASS quick: 2 ran, 3 cached`) plus structured data | one line, each failed job with up to 6 lines, a pointer to `get_job_log`, guard findings, structured data |
| `standard` | what the command line prints | the same, 40 lines per job |
| `detailed` | as standard | 120 lines per job |
| `full` | as standard | up to 400 lines per job |

The non-default profiles also return a small `structuredContent` object (`result`, `ran`, `cached`, and for failures `run` and `failed[]` with line counts). Everything past the cap is reachable with `get_job_log`, which returns at most 400 lines per call.

There is deliberately no tool to pin or unpin the policy, import a claimed result, edit the config, skip a mandatory job or deploy. Those are a person's decisions.

## quietloop savings

`quietloop savings [--days N] [--json] [--html] [--out <file>]` shows, per process (job) and per project, how many times it ran or was served from the cache, what an agent would have used without quietloop (the full output every time), what it received, and the tokens and time saved. `--html` writes one self-contained page (`quietloop-savings.html`). It reads only the local stats in `~/.quietloop`. Token figures are estimates (bytes ÷ 4) and an upper bound; they are not provider billing.
