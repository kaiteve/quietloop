// quietloop 0.24.0: built from src/ by scripts/build.mjs. Do not edit; edit src/ and run npm run build.
import { createRequire as __qlCreateRequire } from "node:module";
const require = __qlCreateRequire(import.meta.url);

// src/before.ts
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
async function atCommit(root, commit, cwd, fn) {
  const temp = mkdtempSync(path.join(tmpdir(), "quietloop-before-"));
  const dir = path.join(temp, path.basename(root));
  const links = [];
  try {
    const env = { ...process.env, GIT_INDEX_FILE: path.join(temp, "index") };
    const git = (args) => spawnSync("git", args, { cwd: root, env, stdio: "ignore" }).status === 0;
    if (!git(["read-tree", commit]) || !git(["checkout-index", "-a", `--prefix=${dir.replace(/\\/g, "/")}/`])) return null;
    for (const folder of /* @__PURE__ */ new Set(["", cwd ?? ""])) {
      const from = path.join(root, folder, "node_modules");
      const to = path.join(dir, folder, "node_modules");
      if (existsSync(from) && existsSync(path.dirname(to)) && !existsSync(to)) {
        symlinkSync(from, to, "junction");
        links.push(to);
      }
    }
    return await fn(dir);
  } finally {
    let unlinked = true;
    for (const link of links) try {
      unlinkSync(link);
    } catch {
      unlinked = !existsSync(link) && unlinked;
    }
    if (unlinked) try {
      rmSync(temp, { recursive: true, force: true });
    } catch {
    }
  }
}

export {
  atCommit
};
