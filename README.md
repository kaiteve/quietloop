# quietloop

**Stop paying your AI agent to re-run tests that already passed, and catch it when it "fixes" them by deleting them.**

[![npm](https://img.shields.io/npm/v/quietloop)](https://www.npmjs.com/package/quietloop)
[![CI](https://github.com/litsense-labs/quietloop/actions/workflows/ci.yml/badge.svg)](https://github.com/litsense-labs/quietloop/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
![Linux, macOS and Windows](https://img.shields.io/badge/platform-linux%20%7C%20macos%20%7C%20windows-lightgrey)

quietloop is a command-line tool that runs your project's checks (tests, type-check, lint, build) for coding agents such as Claude Code, Codex, Cursor, Gemini CLI and Copilot. It works just as well at a terminal or in CI.

- **Faster loops.** A check that already passed on identical inputs is skipped.
- **Less noise.** A failure shows the lines that matter, not the whole log.
- **No quiet cheating.** Deleted or skipped tests, weakened assertions and loosened settings are reported.
- **Proof, not promises.** A receipt records exactly what ran on exactly which code.

![A failing test is deleted to get to green, and quietloop reports the deleted test](docs/demo.svg)

There is no AI inside quietloop. It is plain code, so the same inputs always produce the same result.

## Quick start

You need **git** and **Node.js 22 or later**. Node runs quietloop itself; your project can be in any language.

### Claude Code

```bash
claude plugin marketplace add litsense-labs/quietloop
claude plugin install quietloop@quietloop
```

Then type `/quietloop:setup` in your repo. It shows what it would change, applies it after you agree, and runs your checks for the first time. From then on, quietloop checks the code whenever Claude finishes a turn that changed it, and sends only the failures back.

The plugin brings the hooks, the skills, the MCP server and the `quietloop` command. Updating it, and moving over from the npm setup: [docs/agents.md](docs/agents.md#claude-code-plugin).

### Any other agent, or a terminal

```bash
npm install -g quietloop
cd your-repo
quietloop setup                # shows what it will change, asks, and runs the checks
```

`setup` also adds the Claude Code hooks to your user settings. To leave Claude Code alone, use `quietloop init --yaml --agents`: it writes `quietloop.yml` and a short rules block in `AGENTS.md`, which Codex, Cursor, Copilot and others read. For MCP clients, see [docs/agents.md](docs/agents.md).

### Day to day

```bash
quietloop --changed            # while you work: only what the changed files touch
quietloop full                 # before you commit: everything
quietloop receipt              # the evidence for your pull request
quietloop why test             # why a check was, or will be, skipped
```

Review the generated `inputs` and `reviewTriggers` so they fit your repository. Every command: [docs/commands.md](docs/commands.md).

## Why quietloop

AI coding agents verify their work by running the same checks a developer would. That loop has three recurring problems.

| Problem | What happens | What quietloop does |
|---|---|---|
| **Wasted time and tokens** | Agents re-run checks on code that did not change and read long logs that say everything passed. | Caches each check against its exact inputs and prints only failure lines. A green run is a few lines. |
| **False "done"** | Under pressure to finish, an agent may delete or skip a test, weaken an assertion, or silence a lint or type error. | The tamper guard reports these changes on every run, and a pinned check policy blocks runs whose checks were weakened. |
| **Unclear evidence** | A reviewer cannot easily tell what was checked on the code in front of them. | A receipt lists every check, its result and its command, tied to the exact git tree, and can be signed in CI. |

Everything it does: [docs/features.md](docs/features.md).

## Works with your stack

| Project | Setup | Results read from |
|---|---|---|
| JavaScript and TypeScript | Detected by `quietloop init` (npm, pnpm, yarn, bun) | tsc, Vitest, Jest, Playwright reports |
| Python | Detected by `quietloop init` (ruff, mypy, pytest) | pytest JUnit report |
| .NET | Detected by `quietloop init` (`dotnet test`, `dotnet build`) | Test report and build errors |
| Go, Rust, Java (Maven, Gradle) | Detected by `quietloop init` | Exit code, or JUnit XML with the `junit` adapter |
| Others | Write a short `quietloop.yml` | Exit code, or JUnit XML with the `junit` adapter |

For a project `init` does not detect, list the commands you already use:

```yaml
version: 1
jobs:
  lint:
    run: [make, lint]
  test:
    run: [make, test]
workflows:
  quick: [[lint, test]]
  full: [[lint, test]]
```

Run `quietloop validate` to check it. Repositories with more than one stack are supported.

## Configuration

quietloop reads `quietloop.yml` from the repository root. `setup` writes the first version; this is what one looks like:

```yaml
version: 1
defaults:
  inputs: ["**", "!**/*.md", "!docs/**"]   # docs never affect type-check, lint or tests
jobs:
  type-check: { adapter: tsc }             # adapters read the tool's own report
  lint: { run: [npm, run, lint] }          # a program and its arguments, no shell
  test: { adapter: vitest, changed: true } # with --changed: only what the changed files touch
  build: { adapter: build, needs: [type-check], inputs: ["**"] }
workflows:
  quick: [[type-check, lint, test]]        # three jobs in parallel
  full: [[type-check, lint, test], build]
```

(`setup` writes the older format, `.claude/gates.json`, which works the same; `quietloop init --yaml` writes `quietloop.yml`.)

- [docs/config.md](docs/config.md): every key, its type and limits, splitting a slow suite, and the original format
- [docs/adapters.md](docs/adapters.md): each adapter's command, the report it reads and its options
- [examples/](examples/): working configurations for a Node app, a monorepo and a Python service

## How caching works

Before running a job, quietloop computes a key from:

- the contents of the job's input files, tracked and untracked, read through a temporary git index (your staging area is never touched);
- the job's command, or its adapter and options;
- the version of the tool it runs and of Node.js;
- the contents of declared `env` files, and the output of `keyCommands`.

If the job already passed with an identical key, it is skipped. Changing a file outside the job's `inputs` does not invalidate it. Use `quietloop why <job>` to see what a key is made of and whether the next run will skip the job, and `--force` for changes the key cannot see (such as a database migration).

## Tamper guard

After every run, quietloop looks at everything you changed since your branch left `main`, committed or not, and reports anything that could make checks pass without fixing the code.

| Finding | Example |
|---|---|
| `test-deleted` | `src/cart.test.ts` was deleted |
| `assert-removed` | A test file lost `expect(...)` or `assert` lines |
| `test-skipped` | `it.skip(`, `describe.only(` or `@pytest.mark.skip` was added |
| `expected-changed` | `expect(total).toBe(300)` became `toBe(250)` |
| `assert-weakened` | `toBe(300)` became `toBeDefined()`; `assertEqual` became `assertTrue`; `toHaveBeenCalledWith(x)` became `toHaveBeenCalled()` |
| `suppression-added` | `// eslint-disable-next-line`, `// @ts-ignore`, `# noqa` or `# type: ignore` was added |
| `config-weakened` | `"strict": false`, a lint rule set to `"off"`, `continue-on-error: true`, `\|\| true` |
| `test-script-changed`, `gates-config-changed` | The commands or configuration that define "green" were edited |

A finding is a prompt to look, not proof of wrongdoing: tests are sometimes deleted for good reasons. By default findings are warnings. To make them fail the run, set `guard: { block: true }`. To accept an intended change, add it to `guard: { allow: ["test-deleted:legacy/**"] }` (a finding id, optionally followed by a path glob).

A change can't loosen the guard that checks it. What it compares with, and how: [docs/guard.md](docs/guard.md).

## Verification receipts

```text
### quietloop verification receipt: VERIFIED

Code: tree `246fdd8034a1` on commit `26de3d4e92` · quietloop 0.9.1 · node v22.16.0 · checked on a local machine
Workflow: full (`7a01c3d9e2f4`) · config quietloop.yml · policy pinned and matching

| Check | On this exact code | Evidence | When (UTC) | Time |
|---|---|---|---|---|
| type-check | pass | observed | 2026-12-07 13:10 | 26s |
| test | pass, 412/412 tests | observed | 2026-12-07 13:10 | 10s |
| build | pass | observed | 2026-12-07 13:11 | 35s |

Tamper guard vs origin/main (26de3d4e): no deleted or skipped tests, removed or weakened assertions, silenced checks or weakened settings.
```

`quietloop receipt` lists each job and whether it passed on **exactly** the current code, uncommitted changes included. It is evidence of what ran, not proof that the code is correct. For evidence that someone else can trust, produce it in CI and sign it there.

Verdicts, formats and the **policy pin**, which blocks runs when the checks themselves were weakened: [docs/evidence.md](docs/evidence.md).

## Continuous integration

Copy [examples/quietloop-strict.yml](examples/quietloop-strict.yml) to block pull requests that delete or weaken tests, or run `npx quietloop ci` in any CI system. The GitHub Action annotates findings on the changed lines, writes the receipt to the job summary and can sign it. When CI is red, `quietloop digest --gh` gives the distinct failures instead of the whole log.

Inputs, outputs and a full workflow: [docs/ci.md](docs/ci.md).

## Security model

- **Configuration is code.** quietloop runs only the jobs in your repository's configuration. Review changes to it like any other script; the tamper guard flags them, and a pinned policy blocks them.
- **No shell unless asked.** `run:` jobs and all adapters start programs directly. Program paths must stay inside the repository. On Windows, `.cmd` and `.bat` files are refused, because they can only run through `cmd.exe`. Changed file names are passed as separate arguments (or safely quoted in `shell:` jobs).
- **Bounded execution.** Every job has a timeout, and timeouts and cancellations stop the entire process tree.
- **Secret redaction.** Values of secret-looking environment variables and common token formats (GitHub, GitLab, npm, AWS, OpenAI and Anthropic keys, JWTs, private keys, passwords in URLs) are replaced with `[REDACTED]` in every log quietloop writes or shows.
- **Hidden output.** Text removed by carriage returns, backspaces, erase codes or relative cursor moves is left out of failure output and `quietloop log`, with a note saying how much. Zero-width, direction-control, tag and stray control characters are shown as `\u{200B}` escapes. This is not a full terminal emulator, and it is no defence against instructions written in plain text. Log files on disk are not changed, so reading one directly shows the raw text.
- **Strict report parsing.** JUnit reports with `DOCTYPE` or `ENTITY` declarations are refused, along with oversized or deeply nested files.
- **Agents cannot approve themselves.** Pinning or unpinning the policy is refused under detected AI agents, through MCP, in CI and without an interactive terminal. The MCP server offers no tool to pin, import claims or edit the configuration. Claimed results are always labelled as claims in receipts.

Report vulnerabilities privately: see [SECURITY.md](SECURITY.md).

## Privacy and telemetry

Your code, logs and check output never leave your machine. Local statistics for `quietloop report` are kept in `~/.quietloop/`.

quietloop collects **anonymous usage statistics** to measure its benefit. Collection is on by default, a notice is shown on first use, and it is always off inside the GitHub Action.

- **Collected:** a random installation ID generated locally; quietloop version, operating system, Node.js major version, the agent in use (if detected) and whether it ran in CI; per run, the outcome, the number of checks passed, failed and skipped, duration, time saved and output size.
- **Never collected:** source code, logs, error text, commands, job names, file or repository names, paths or git identity.
- **Delivery and retention:** events are batched and sent by a short-lived background process, so a run is never delayed. Data is kept for at most 400 days. IP addresses are not stored; only a salted hash is kept for rate limiting.
- **Opting out:** `quietloop telemetry off`, or set `DO_NOT_TRACK=1` or `QUIETLOOP_TELEMETRY=0`. Opting out also deletes any queued events.

## Troubleshooting

Start with `quietloop doctor`: it checks node, git, the config and the Claude Code hooks, and prints the fix for each problem.

| Symptom | What to do |
|---|---|
| A job is skipped but you expected it to run | `quietloop why <job>` shows the key and its inputs. Add missing files to `inputs` or `env`, or use `--force` for one run. |
| `INVALID` from `quietloop validate` | Every problem is listed with its path in the file, such as `jobs.test.timeout`. See [docs/config.md](docs/config.md). |
| `POLICY: BLOCKED` | The check configuration changed since it was pinned. Review the change, then run `quietloop policy pin` yourself at a terminal. |
| `<tool> is not installed` | Install your project's dependencies (`npm ci`). Adapters never download tools. |
| A `.cmd` or `.bat` program is refused on Windows | Use an adapter such as `npm-script`, a `.exe`, or a `shell:` job. |
| `QUEUED: waiting for another quietloop run` | Another run is active in this repository; quietloop waits for it to finish (up to 30 minutes). |
| A test passes but is marked `FLAKY` | It failed earlier on the same code, or passed only on a retry. Don't change code for it; investigate the test. It is not cached, so it runs again next time. |

## Contributing and support

- **Questions, bugs and ideas:** [open an issue](https://github.com/litsense-labs/quietloop/issues). A report that your stack did not work is especially useful.
- **If quietloop saves you time**, a star helps other people find it.
- **Security reports:** see [SECURITY.md](SECURITY.md).

The source is TypeScript in `src/`. It is bundled with esbuild into `dist/`, which is committed so the GitHub Action can run without installing anything.

```bash
npm ci
npm run typecheck
npm test            # builds dist/, then runs every test, including adapter tests against real Vitest, Jest and Playwright
```

Commit the rebuilt `dist/` together with your source change; CI fails when they differ. Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) and the [CHANGELOG](CHANGELOG.md).

## License

[MIT](LICENSE)

---

Built and maintained by [Litsense](https://litsense.in).
