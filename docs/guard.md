# Tamper guard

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

**A change can't loosen the guard that checks it.** Guard settings edited in a change can only make it stricter. An `allow` entry, or turning the guard off, counts once it is merged into the branch the change is compared with, or when a person pins the policy.

**What it compares with:** where your work left `origin`'s default branch (or `origin/main` or `origin/master`), else your local `main` or `master`. With neither, or when you work directly on `main` without a remote, it can see only uncommitted changes, and says `uncommitted changes only`. Use `--base <ref>` to choose another branch or commit.

With the Claude Code auto-check installed, findings that are new in the agent's turn, even if it already committed them, stop the agent once and ask it to undo the change or explain it to you.
