// quietloop 0.24.0: built from src/ by scripts/build.mjs. Do not edit; edit src/ and run npm run build.
import { createRequire as __qlCreateRequire } from "node:module";
const require = __qlCreateRequire(import.meta.url);
import {
  runnableText
} from "./chunk-OOJFQNHP.js";

// src/redirect.ts
import { readFileSync } from "node:fs";
import path from "node:path";
var only = (args, allowed) => args.every((a) => allowed.test(a));
var PM_COMMAND = /^(add|audit|config|create|dlx|exec|help|i|import|info|init|install|licenses|link|list|ls|outdated|pack|patch|prune|publish|rebuild|remove|rm|store|un|uninstall|unlink|up|update|upgrade|why|x)$/;
var withoutDefaultProject = (args) => {
  const i = args.findIndex((a) => a === "-p" || a === "--project");
  return i >= 0 && /^(\.|(\.\/)?tsconfig\.json)$/.test(args[i + 1] ?? "") ? args.toSpliced(i, 2) : args;
};
var CD_BASH = /^\s*(?:cd|pushd)\s+(?:"([^"`$]+)"|'([^']+)'|((?![-~])[^\s"'`$;&|<>()*?{}[\]\\]+))[ \t]*(?:&&|;|\r?\n)\s*/;
var CD_POWERSHELL = /^\s*(?:cd|pushd|set-location)\s+(?:"([^"`$]+)"|'([^']+)'|((?![-~])[^\s"'`$;&|<>()*?{}[\]]+))[ \t]*(?:&&|;|\r?\n)\s*/i;
function vitestKey(args) {
  const m = /^(?:run ?)?(?:(?:--config|-c)[= ]([^\s"]+))?(?: run)?$/.exec(args.join(" "));
  return m ? `tool:vitest${m[1] ? ` ${folder(m[1])}` : ""}` : null;
}
function leadingCd(command, powershell = false) {
  const m = (powershell ? CD_POWERSHELL : CD_BASH).exec(command);
  if (!m) return null;
  let dir = m[1] ?? m[2] ?? m[3];
  if (process.platform === "win32" && !powershell) dir = dir.replace(/^\/([A-Za-z])(\/|$)/, "$1:/");
  return { dir, rest: command.slice(m[0].length), text: `${m[0].trim()} ` };
}
function keyOf(words) {
  let w = words.slice();
  while (w.length && /^(\w+=\S*|export|command|exec|time)$/.test(w[0])) w.shift();
  if (w[0] === "timeout") w = w.slice(2);
  if (/^(uv|poetry|pdm)$/.test(w[0] ?? "") && w[1] === "run") w = w.slice(2);
  if (/^(python3?|py)$/.test(w[0] ?? "") && w[1] === "-m") w = w.slice(2);
  if (w[0] === "npx") w = w.slice(w[1] === "-y" ? 2 : 1);
  if (/^(pnpm|yarn)$/.test(w[0] ?? "") && w[1] === "exec" || w[0] === "bun" && w[1] === "x") w = w.slice(2);
  if (w[0] === "bunx") w = w.slice(1);
  const [first, ...args] = w;
  const tool = first?.replace(/^\.[\\/](?=mvnw|gradlew)/, "").replace(/\.(cmd|bat)$/i, "");
  if (tool === "npm") {
    if (args.length === 1 && (args[0] === "test" || args[0] === "t")) return "script:test";
    return args.length === 2 && args[0] === "run" ? `script:${args[1]}` : null;
  }
  if (tool === "pnpm" || tool === "yarn") {
    if (args.length === 2 && args[0] === "run") return `script:${args[1]}`;
    if (args.length !== 1 || !/^[A-Za-z]/.test(args[0]) || PM_COMMAND.test(args[0])) return null;
    return `script:${tool === "pnpm" && args[0] === "t" ? "test" : args[0]}`;
  }
  if (tool === "bun") return args.length === 2 && args[0] === "run" ? `script:${args[1]}` : args.length === 1 && args[0] === "test" ? "tool:bun-test" : null;
  if (tool === "go") return /^(test|vet|build)$/.test(args[0] ?? "") && args.includes("./...") && only(args.slice(1), /^(\.\/\.\.\.|-v)$/) ? `tool:go-${args[0]}` : null;
  if (tool === "cargo") {
    if (!/^(test|build|check)$/.test(args[0] ?? "") || !only(args.slice(1), /^(--workspace|--all|-q|--quiet)$/)) return null;
    return `tool:cargo-${args[0]}${args.some((a) => /^--(workspace|all)$/.test(a)) ? ALL : ""}`;
  }
  if (tool === "dotnet") return args[0] === "test" && only(args.slice(1), /^--nologo$/) ? "tool:dotnet-test" : null;
  if (tool === "mvn" || tool === "mvnw") return args.includes("test") && only(args, /^(test|-B|--batch-mode|-q|--quiet|-ntp|--no-transfer-progress)$/) ? "tool:mvn-test" : null;
  if (tool === "gradle" || tool === "gradlew") return args.includes("test") && only(args, /^(test|-q|--quiet|--console=plain)$/) ? "tool:gradle-test" : null;
  if (tool === "tsc") return args.includes("--noEmit") && only(withoutDefaultProject(args), /^(--noEmit|--pretty|false)$/) ? "tool:tsc" : null;
  if (tool === "vitest") return vitestKey(args);
  if (tool === "jest") return only(args, /^--ci$/) ? "tool:jest" : null;
  if (tool === "eslint") return only(args, /^\.$/) ? "tool:eslint" : null;
  if (tool === "pytest") return only(args, /^(-q|--junitxml=\S+)$/) ? "tool:pytest" : null;
  if (tool === "ruff" && args[0] === "check") return only(args.slice(1), /^\.$/) ? "tool:ruff-check" : null;
  if (tool === "ruff" && args[0] === "format") return args.includes("--check") && only(args.slice(1), /^(\.|--check)$/) ? "tool:ruff-format" : null;
  return null;
}
var segments = (command) => runnableText(command).split(/&&|\|\||[;|\n(]|\$\(/).map((s) => s.trim().split(/\s+/).filter(Boolean)).filter((w) => w.length);
function expand(key, dir) {
  if (!key) return [];
  if (!key.startsWith("script:")) return [key];
  try {
    const script = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")).scripts?.[key.slice(7)];
    const parts = typeof script === "string" ? segments(script) : [];
    const inner = parts.length === 1 ? keyOf(parts[0]) : null;
    return inner && !inner.startsWith("script:") ? [key, inner] : [key];
  } catch {
    return [key];
  }
}
var ALL = "-all";
var withPlain = (keys) => keys.flatMap((k) => k?.startsWith("tool:cargo-") && k.endsWith(ALL) ? [k, k.slice(0, -ALL.length)] : [k]);
function withoutShard(words) {
  const i = words.findIndex((w) => /^--shard(=|$)/.test(w));
  if (i < 0) return { words, part: false };
  const rest = words.toSpliced(i, words[i] === "--shard" ? 2 : 1);
  return { words: rest.at(-1) === "--" ? rest.slice(0, -1) : rest, part: true };
}
function jobKeys(job) {
  const e = job.exec;
  const key = (words) => keyOf(job.shard ? withoutShard(words).words : words);
  if (e.kind === "argv") return withPlain([key(e.argv)]);
  if (e.kind === "shell") return withPlain(segments(e.command).map(key));
  const o = { ...e.with };
  if (job.shard && o.args) {
    o.args = withoutShard(o.args).words;
    if (!o.args.length) delete o.args;
  }
  if (e.adapter === "vitest" && Object.keys(o).every((k) => k === "config")) return [vitestKey(o.config ? ["--config", o.config] : [])];
  if (e.adapter === "junit") return [keyOf(o.run ?? [])];
  if (e.adapter === "npm-script" || e.adapter === "build") return o.args?.length ? [] : [`script:${o.script ?? "build"}`];
  return Object.keys(o).length ? [] : [`tool:${e.adapter}`];
}
var folder = (p) => (p ?? "").replace(/\\/g, "/").replace(/^\.(\/|$)/, "").replace(/\/$/, "");
var BUILDS = /^(script:build(:.*)?|tool:(go|cargo)-build(-all)?)$/;
var LOOKS = /^(tail|head|grep|rg|sed|awk|cut|sort|uniq|wc|tee|cat|echo|printf|true|exit|select-object|select-string|out-null|write-output|write-host)$/i;
function coveringJobs(command, project, root, cwd) {
  if (command.includes("QUIETLOOP_RAW")) return [];
  const parts = segments(command);
  if (parts.some((w) => /^((do|then|else|\{|!) )*(cd|pushd|set-location)( |$)/i.test(w.join(" ")))) return [];
  const dir = path.join(root, folder(cwd));
  const here = Object.values(project.jobs).filter((j) => folder(j.cwd) === folder(cwd)).map((j) => ({ name: j.shard?.of ?? j.name, split: !!j.shard, keys: new Set(jobKeys(j).flatMap((k) => expand(k, dir))) }));
  const covering = parts.map((raw) => {
    const { words, part } = withoutShard(raw);
    const keys = expand(keyOf(words), dir);
    return here.find((j) => (j.split || !part) && keys.some((k) => j.keys.has(k)))?.name;
  });
  const outputUsed = (i) => BUILDS.test(keyOf(parts[i]) ?? "") && parts.some((w, k) => k > i && !covering[k] && !LOOKS.test(w[0]));
  return [...new Set(covering.filter((name, i) => name !== void 0 && !outputUsed(i)))];
}

export {
  leadingCd,
  coveringJobs
};
