# Using quietloop with AI agents

| Agent | Setup |
|---|---|
| Any agent | `quietloop init --agents` adds a short, marked rules block to `AGENTS.md` (and to `CLAUDE.md` when it does not import `AGENTS.md`). Re-running updates only that block. |
| MCP clients | Register `quietloop mcp` as a stdio server, for example in `.mcp.json`: `{ "mcpServers": { "quietloop": { "command": "quietloop", "args": ["mcp"] } } }` |
| Claude Code | The [plugin](#claude-code-plugin). Or without it: `quietloop install-skill`, and optionally `quietloop hooks install`, which runs the checks when Claude finishes a turn that changed code and sends failures back to it (at most three rounds), and stops a raw command such as `npm test` that a job already covers, naming the `quietloop run` command instead (`QUIETLOOP_RAW=1` in front lets it through). |

## Claude Code plugin

- **Node.js 22 or later must be on your PATH.** The plugin's hooks and MCP server start with `node`.
- **Updates are manual by default.** Claude Code does not update plugins from other marketplaces by itself; turn it on for the `quietloop` marketplace under `/plugin` → Marketplaces, or run `claude plugin update quietloop@quietloop`.
- **Moving over from the npm setup:** run `quietloop hooks uninstall`, delete `~/.claude/skills/quietloop`, and update or remove the global command (`npm install -g quietloop` or `npm uninstall -g quietloop`). Until you do, a turn is still checked only once: the plugin steps aside for the older hooks in your user settings and says so once per session. `quietloop doctor` lists what is left over.
- **Claude Code only.** claude.ai and Cowork don't install plugins that bring a command (a `bin/` folder).

## MCP tools

**MCP tools:** `ci_digest`, `run_checks`, `run_workflow` (both take `detail`: `compact`, `standard`, `detailed`, `full`), `get_job_log`, `detect_project`, `list_workflows`, `validate_workflow`, `get_execution_status`, `get_execution_report`, `guard`, `receipt`, `verify_receipt` and `review_scope`. Each call runs the quietloop CLI with a fixed argument list and no shell, and every argument is validated. By design, no tool can pin the policy, import a claimed result, edit the configuration, skip a mandatory job or deploy.

## Repeated failures

If the same failure survives three different versions of the code, the run says so:

```
STUCK: 1 failure unchanged on 3 or more different versions of the code.
  test (3x): adds up: Expected: 1 | Received: 2
  Report it as still failing, not as done.
```

It counts per failure, so fixing the others does not hide one that stays. Re-running unchanged code is not an attempt, a changed value is a new failure, and a pass clears it. The receipt's reason line says it too. Quietloop only reports; what to try next is up to the agent.
