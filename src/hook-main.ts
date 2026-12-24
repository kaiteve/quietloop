// `quietloop hook <event>`, called by Claude Code. Apart from cli.ts so that a hook loads only what it needs.
import { preCommand, readStdin, stop, turnStart } from "./hook.js";
import { pluginNotice, stepsAside } from "./plugin.js";

export async function hookCommand(event: string | undefined): Promise<void> {
  const print = (o: unknown): void => { if (o) process.stdout.write(JSON.stringify(o)); };
  // Windows looks for a program in the current folder first: a git.exe lying in the repo must not be the one that runs.
  // Not for the stop hook, which runs the repo's own checks: those may count on it (`mvnw test`).
  // Nor may git fetch a missing object here, which can start a program named in the repo's git config.
  if (event !== "stop") Object.assign(process.env, { NoDefaultCurrentDirectoryInExePath: "1", GIT_NO_LAZY_FETCH: "1" });
  // Never fail the agent because of quietloop itself.
  try {
    const input = readStdin();
    const aside = stepsAside(event ?? "", input.cwd); // an older hook in the user's settings does this one
    if (event === "turn-start") {
      if (!aside) turnStart(input);
      const settingUp = /^\s*\/quietloop:setup\b/.test(String(input.prompt ?? "")); // no need to suggest it now
      const notice = settingUp ? null : pluginNotice(input.cwd, input.session_id);
      if (notice) print({ systemMessage: notice });
    } else if (aside) { /* nothing to do */ }
    else if (event === "pre-command") print(preCommand(input));
    else if (event === "stop") print(await stop(input));
  } catch (e) {
    console.error(`quietloop hook: ${e instanceof Error ? e.message : String(e)}`);
  }
  process.exit(0);
}
