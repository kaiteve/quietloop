---
name: setup
description: Set up quietloop in this repo. Shows what would change, applies it after you agree, and runs the checks for the first time.
disable-model-invocation: true
---

# Set up quietloop in this repo

Run the commands from the repo root, as written: they use the plugin's own quietloop, not an older one on the PATH.

1. See what would change. This changes nothing:

```bash
node "${CLAUDE_PLUGIN_ROOT}/bin/quietloop.mjs" setup --plugin --dry-run
```

2. Show the user the list in plain words and ask whether to apply it. If the output has an `Optional, with --team` line, ask about that separately: it changes `.claude/settings.json`, which everyone working in the repo shares. Change nothing before the user has answered. If they say no, stop.

   - Exit code 2 means it found no checks to run. Ask which commands the project uses to test itself, propose a short `quietloop.yml` (`docs/config.md` in the quietloop repository on GitHub lists the keys), and write it only after the user agrees. Then start again at step 1.
   - "Nothing to change" means it is already set up. Say so, and go on only if the user wants a run.

3. Apply it (use a Bash timeout of 600000, because this runs the quick checks twice). Add `--team` only if the user agreed to that part:

```bash
node "${CLAUDE_PLUGIN_ROOT}/bin/quietloop.mjs" setup --plugin --yes
```

4. Tell the user which files changed, which checks ran and their result, and how many the second run skipped. If a check failed, it is set up and that check is failing on the code as it is: show the failure and ask whether to fix it. Don't change the check, the tests or the config to make it pass.

5. Suggest looking at `inputs` and `reviewTriggers` in the new config, and committing the changed files. Commit only when the user asks.
