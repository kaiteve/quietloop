// A copy of the code as it was before the change, so a failing check can be run there too. It is a plain folder
// outside the repo (no worktree is registered and the index is not touched), with the installed packages linked in.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/** Runs `fn` in a checkout of `commit`. Null when the checkout can't be made. */
export async function atCommit<T>(root: string, commit: string, cwd: string | undefined, fn: (dir: string) => Promise<T>): Promise<T | null> {
  const temp = mkdtempSync(path.join(tmpdir(), "quietloop-before-"));
  const dir = path.join(temp, path.basename(root));
  const links: string[] = [];
  try {
    const env = { ...process.env, GIT_INDEX_FILE: path.join(temp, "index") };
    const git = (args: string[]): boolean => spawnSync("git", args, { cwd: root, env, stdio: "ignore" }).status === 0;
    if (!git(["read-tree", commit]) || !git(["checkout-index", "-a", `--prefix=${dir.replace(/\\/g, "/")}/`])) return null;
    for (const folder of new Set(["", cwd ?? ""])) {
      const from = path.join(root, folder, "node_modules");
      const to = path.join(dir, folder, "node_modules");
      if (existsSync(from) && existsSync(path.dirname(to)) && !existsSync(to)) { symlinkSync(from, to, "junction"); links.push(to); }
    }
    return await fn(dir);
  } finally {
    // The links go first: removing the folder must never reach into the real node_modules.
    let unlinked = true;
    for (const link of links) try { unlinkSync(link); } catch { unlinked = !existsSync(link) && unlinked; }
    if (unlinked) try { rmSync(temp, { recursive: true, force: true }); } catch { /* a process still holds it: left in the temp folder */ }
  }
}
