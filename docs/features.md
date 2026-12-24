# Features

**Running checks**
- **Workflows of jobs.** Declare jobs in `quietloop.yml` with dependencies, timeouts, retries, working directories and optional jobs, and group them into workflows whose steps run in parallel.
- **Validated before running.** The whole configuration is checked with a strict schema first: unknown keys, cycles, missing jobs and paths outside the repository are all reported at once.
- **No shell by default.** Jobs given as a program and its arguments run directly, so quoting, `$(...)` and `;` in arguments are never interpreted.
- **Tool adapters** for TypeScript, Vitest, Jest, Playwright Test, npm scripts, builds and any tool that writes JUnit XML (pytest, .NET and more). Results come from the tool's own report.
- **Many stacks, and mixed repositories.** `quietloop init` recognises `package.json` (and whether the repository uses npm, pnpm, yarn or bun), `pyproject.toml` (ruff, mypy, pytest), Go, Rust, Java (Maven or Gradle, with the wrapper when there is one) and .NET solutions and projects (`dotnet test`, `dotnet build`). `quietloop init --yaml` prefixes job names when a repository has more than one stack.
- **Changed-files mode** for fast iteration: lint and test only what the changed files touch.
- **Reliable execution.** Per-job timeouts and cancellation stop the whole process tree; a second run in the same repository waits for the first; every run is journaled, and a run whose process died is reported as interrupted.

**Saving time and tokens**
- **Input-aware cache.** Each job is keyed on the files it reads, its command, the tool and runtime versions, declared environment files and variables, the operating system and architecture, the toolchain version (dotnet, python, go, ...) and the project's lockfiles and project files, so a dependency or toolchain change never reuses an old pass.
- **Failures only, and less of them.** Error lines are extracted per tool (TypeScript, ESLint, Vitest, pytest, ruff, mypy, `dotnet`), grouped by file, with repeats counted and stack noise removed. Full logs stay on disk, and `quietloop log` or the MCP tool `get_job_log` returns a bounded slice of one on request.
- **Savings view.** `quietloop savings` leads with the check time the cache saved, then shows, per process and per project, what an agent would have used without quietloop, what it received, and the tokens saved, with a "How:" line under each headline number; output beyond 30,000 characters per command is not counted, because an agent is never shown more; `--html` writes one self-contained page. `quietloop report --efficiency` compares periods. Local only; token figures are estimates, not provider billing.
- **Flaky detection.** A job that passes on inputs it just failed on or only on a retry is flagged FLAKY and not cached, so agents don't "fix" code that works and a flaky pass is never skipped later. `--fail-on-flaky` fails the run instead. A flaky test file that was changed on the branch always fails the run.
- **Old breakage labelled.** A failed check under 60 seconds is also run on the code from before the change, and failures found there too are marked as failing before this change (`--baseline` for slower checks).
- **Narrowed runs shown.** A full run with fewer than 80% of the earlier test count is flagged in the output and on the receipt.

**Honest evidence**
- **Tamper guard** for deleted or skipped tests (JavaScript, Python, Go, Java and .NET), removed or weakened assertions, changed expected values, new suppressions and weakened settings.
- **Verification receipts** in Markdown, JSON or in-toto format, distinguishing results quietloop observed from results reported to it. `verify-receipt` recomputes the verdict, so an edited receipt is refused.
- **Policy pin** that blocks runs when the definition of "green" changes without a person's approval.
- **GitHub Action** that annotates pull requests, writes the receipt to the job summary and can sign it with an artifact attestation.

**Integration**
- **Any agent:** an `AGENTS.md` rules block, an MCP server (with `compact`, `standard`, `detailed` and `full` reply sizes), and a Claude Code skill with an optional auto-check hook.
- **Zero dependencies to install.** quietloop's two libraries (Zod and YAML) are bundled into the package.
