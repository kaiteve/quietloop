// quietloop 0.24.0: built from src/ by scripts/build.mjs. Do not edit; edit src/ and run npm run build.
import { createRequire as __qlCreateRequire } from "node:module";
const require = __qlCreateRequire(import.meta.url);
import {
  pluginNotice,
  stepsAside
} from "./chunk-ZKF6CMS6.js";
import {
  preCommand,
  readStdin,
  stop,
  turnStart
} from "./chunk-UBOX432N.js";

// src/hook-main.ts
async function hookCommand(event) {
  const print = (o) => {
    if (o) process.stdout.write(JSON.stringify(o));
  };
  if (event !== "stop") Object.assign(process.env, { NoDefaultCurrentDirectoryInExePath: "1", GIT_NO_LAZY_FETCH: "1" });
  try {
    const input = readStdin();
    const aside = stepsAside(event ?? "", input.cwd);
    if (event === "turn-start") {
      if (!aside) turnStart(input);
      const settingUp = /^\s*\/quietloop:setup\b/.test(String(input.prompt ?? ""));
      const notice = settingUp ? null : pluginNotice(input.cwd, input.session_id);
      if (notice) print({ systemMessage: notice });
    } else if (aside) {
    } else if (event === "pre-command") print(preCommand(input));
    else if (event === "stop") print(await stop(input));
  } catch (e) {
    console.error(`quietloop hook: ${e instanceof Error ? e.message : String(e)}`);
  }
  process.exit(0);
}

export {
  hookCommand
};
