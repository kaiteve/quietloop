// Path globs, as the config and the guard use them.

/** "{a,b}" expansion, so globs like "**\/*.{ts,tsx}" work. */
function expandBraces(glob: string): string[] {
  const m = /\{([^{}]*)\}/.exec(glob);
  if (!m) return [glob];
  return m[1].split(",").flatMap((alt) => expandBraces(glob.slice(0, m.index) + alt + glob.slice(m.index + m[0].length)));
}

export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      if (glob[i + 2] === "/") { re += "(?:.*/)?"; i += 2; } else { re += ".*"; i += 1; }
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

/** A path filter from globs; "!glob" excludes. No include globs means "everything". */
export function matcher(globs?: string[]): (p: string) => boolean {
  const list = globs?.length ? globs : ["**"];
  const inc = list.filter((g) => !g.startsWith("!")).flatMap(expandBraces).map(globToRegExp);
  const exc = list.filter((g) => g.startsWith("!")).map((g) => g.slice(1)).flatMap(expandBraces).map(globToRegExp);
  const includes = inc.length ? inc : [/^.*$/];
  return (p) => includes.some((re) => re.test(p)) && !exc.some((re) => re.test(p));
}
