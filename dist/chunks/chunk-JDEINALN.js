// quietloop 0.24.0: built from src/ by scripts/build.mjs. Do not edit; edit src/ and run npm run build.
import { createRequire as __qlCreateRequire } from "node:module";
const require = __qlCreateRequire(import.meta.url);

// src/glob.ts
function expandBraces(glob) {
  const m = /\{([^{}]*)\}/.exec(glob);
  if (!m) return [glob];
  return m[1].split(",").flatMap((alt) => expandBraces(glob.slice(0, m.index) + alt + glob.slice(m.index + m[0].length)));
}
function globToRegExp(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      if (glob[i + 2] === "/") {
        re += "(?:.*/)?";
        i += 2;
      } else {
        re += ".*";
        i += 1;
      }
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}
function matcher(globs) {
  const list = globs?.length ? globs : ["**"];
  const inc = list.filter((g) => !g.startsWith("!")).flatMap(expandBraces).map(globToRegExp);
  const exc = list.filter((g) => g.startsWith("!")).map((g) => g.slice(1)).flatMap(expandBraces).map(globToRegExp);
  const includes = inc.length ? inc : [/^.*$/];
  return (p) => includes.some((re) => re.test(p)) && !exc.some((re) => re.test(p));
}

export {
  globToRegExp,
  matcher
};
