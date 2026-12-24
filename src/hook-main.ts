// `quietloop hook <event>`, called by Claude Code. Apart from cli.ts so that a hook loads only what it needs.
import { preCommand, readStdin, stop, turnStart } from "./hook.js";
import { pluginNotice, stepsAside } from "./plugin.js";

export async function hookCommand(event: string | undefined): Promise<void> {
  const print = (o: unknown): void => { if (o) process.stdout.write(JSON.stringify(o)); };
  // Never fail the agent because of quietloop itself.
  try {
    const input = readStdin();
    const aside = stepsAside(event ?? "", input.cwd); // an older hook in the user's settings does this one
    if (event === "turn-start") {
      if (!aside) turnStart(input);
      const notice = pluginNotice(input.cwd, input.session_id);
      if (notice) print({ systemMessage: notice });
    } else if (aside) { /* nothing to do */ }
    else if (event === "pre-command") print(preCommand(input));
    else if (event === "stop") print(await stop(input));
  } catch (e) {
    console.error(`quietloop hook: ${e instanceof Error ? e.message : String(e)}`);
  }
  process.exit(0);
}
