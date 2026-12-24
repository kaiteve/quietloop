#!/usr/bin/env node
// Entry point. The CLI is built from src/ into dist/ (npm run build); this file stays at bin/quietloop.mjs
// because hook installs and the GitHub Action call it by this path.
const [cmd, event] = process.argv.slice(2);
if (cmd !== "hook") await import("../dist/cli.js");
// The hook before every shell command: most are no check, and then nothing more is loaded.
else if (event !== "pre-command" || (await import("../dist/precheck.js")).stdinMaybeCheck()) await (await import("../dist/hook-main.js")).hookCommand(event);
