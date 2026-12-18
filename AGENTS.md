<!-- quietloop:start -->
## Checks (quietloop)

- While working, run `quietloop --changed`. Before saying you are done or committing, run `quietloop full`. Read only the summary it prints. If it says more lines are hidden, ask for exactly the lines you need with `quietloop log <gate> --grep <text>` (or `--lines 40-80`); don't open whole log files. Through MCP, `detail: "compact"` gives the shortest reply and `get_job_log` the same slices.
- A check is skipped when it already passed on exactly the same inputs. After a fix, re-run the same command.
- Never delete, skip or weaken a test, an assertion, a lint rule or a type check to make checks pass. If one is genuinely wrong, say so and why. `quietloop guard` lists such changes.
- A result marked FLAKY failed earlier on the same code: don't change code for it; mention it.
- If you cannot fix a failing check, run `quietloop blocked --reason "what you tried and what stops you"`, then tell the user it is still failing. It needs a failing run on this exact code and never exits 0; don't describe the work as done.
- When you hand work over, run `quietloop receipt` and include its output in your summary or pull request.
<!-- quietloop:end -->
