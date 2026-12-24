// quietloop 0.24.0: built from src/ by scripts/build.mjs. Do not edit; edit src/ and run npm run build.
import { createRequire as __qlCreateRequire } from "node:module";
const require = __qlCreateRequire(import.meta.url);
import {
  writeAgentRules
} from "./chunk-L22OLKFO.js";
import {
  configFile,
  require_dist
} from "./chunk-XML63HOA.js";
import {
  __toESM
} from "./chunk-3JE7TMUH.js";

// src/init.ts
var import_yaml = __toESM(require_dist(), 1);
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync, appendFileSync } from "node:fs";
import path from "node:path";
var DEFAULT_TRIGGERS = [
  "src/app/api/**",
  "**/actions/**",
  "**/actions.ts",
  "**/models/**",
  "**/migrations/**",
  "**/*auth*",
  "**/permissions*",
  "**/proxy.ts",
  "**/middleware.ts"
];
var CODE_INPUTS = ["**", "!**/*.md", "!docs/**", "!.claude/**"];
var BUILD_INPUTS = ["**", "!.claude/**"];
var JS_FILES = ["**/*.{ts,tsx,js,jsx,mjs,cjs}"];
function packageManager(root, pkg = {}) {
  const has = (f) => existsSync(path.join(root, f));
  if (has("pnpm-lock.yaml")) return "pnpm";
  if (has("yarn.lock")) return "yarn";
  if (has("bun.lock") || has("bun.lockb")) return "bun";
  if (has("package-lock.json")) return "npm";
  return /^(pnpm|yarn|bun)@/.exec(pkg.packageManager ?? "")?.[1] ?? "npm";
}
var EXEC = { npm: "npx", pnpm: "pnpm exec", yarn: "yarn run", bun: "bunx" };
function realScripts(pkg) {
  const scripts = { ...pkg.scripts };
  if (/^\s*echo\b.*no test specified.*&&\s*exit 1\s*$/.test(scripts.test ?? "")) delete scripts.test;
  return scripts;
}
function detectConfig(root) {
  const gates = {};
  const fast = [];
  const slow = [];
  const pkgFile = path.join(root, "package.json");
  if (existsSync(pkgFile)) {
    const pkg = JSON.parse(readFileSync(pkgFile, "utf8"));
    const scripts = realScripts(pkg);
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    const pm = packageManager(root, pkg);
    const pick = (name, candidates, list, extra) => {
      const s = candidates.find((c) => scripts[c]);
      if (!s) return;
      gates[name] = { cmd: `${pm} run ${s}`, inputs: name === "type-check" || name === "lint" ? CODE_INPUTS : BUILD_INPUTS, ...extra(s) };
      list.push(name);
    };
    const usesEslint = (s) => deps.eslint && /^\s*eslint\b/.test(scripts[s]);
    const usesVitest = (s) => deps.vitest && /^\s*vitest\b/.test(scripts[s]);
    pick("type-check", ["type-check", "typecheck", "tsc"], fast, () => ({}));
    pick("lint", ["lint"], fast, (s) => usesEslint(s) ? { changed: `${EXEC[pm]} eslint {files}`, changedMatch: JS_FILES } : {});
    pick("test", ["test", "test:unit"], fast, (s) => usesVitest(s) ? { changed: `${EXEC[pm]} vitest related --run --passWithNoTests {files}`, changedMatch: JS_FILES } : {});
    pick("component", ["test:component"], slow, () => ({}));
    pick("integration", ["test:integration"], slow, () => ({}));
    pick("build", ["build"], slow, () => ({}));
  } else if (existsSync(path.join(root, "pyproject.toml"))) {
    const run = existsSync(path.join(root, "uv.lock")) ? "uv run " : "";
    gates["lint"] = { cmd: `${run}ruff check .`, inputs: CODE_INPUTS, changed: `${run}ruff check {files}`, changedMatch: ["**/*.py"] };
    gates["format"] = { cmd: `${run}ruff format --check .`, inputs: CODE_INPUTS, changed: `${run}ruff format --check {files}`, changedMatch: ["**/*.py"] };
    gates["test"] = { cmd: `${run}pytest -q`, inputs: BUILD_INPUTS };
    fast.push("lint", "format", "test");
  }
  if (!fast.length && !slow.length) {
    const found = [detectGo, detectRust, detectJava, detectDotnet].map((detect) => detect(root)).find((d) => d);
    for (const [name, job] of Object.entries(found?.jobs ?? {})) {
      gates[name] = { cmd: job.shell ?? job.run.join(" "), inputs: job.inputs };
    }
    fast.push(...found?.fast ?? []);
    slow.push(...found?.slow ?? []);
  }
  if (fast.length + slow.length === 0) return null;
  return {
    gates,
    profiles: { quick: fast.length ? [fast] : [...slow], full: fast.length ? [fast, ...slow] : [...slow] },
    reviewTriggers: DEFAULT_TRIGGERS
  };
}
function init(root, args = []) {
  if (args.includes("--yaml")) return initYaml(root, args);
  if (args.includes("--agents")) {
    const done = writeAgentRules(root);
    console.log(done.length ? `Agent rules: ${done.join(", ")}.` : "Agent rules already up to date in AGENTS.md.");
    if (existsSync(path.join(root, ".claude", "gates.json"))) return;
  }
  const file = path.join(root, ".claude", "gates.json");
  const existing = configFile(root);
  if (existing && !args.includes("--force")) {
    console.log(existsSync(file) ? ".claude/gates.json already exists (use --force to overwrite)." : `${existing} already exists (use --force to write .claude/gates.json anyway; ${existing} is used before it).`);
  } else {
    const config = detectConfig(root);
    if (!config) {
      console.error("No package.json scripts, pyproject.toml, go.mod, Cargo.toml, pom.xml, Gradle build or .NET project found. Write .claude/gates.json by hand:");
      console.error('{ "gates": { "test": "npm test" }, "profiles": { "quick": ["test"], "full": ["test"] }, "reviewTriggers": [] }');
      process.exit(2);
    }
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(config, null, 2) + "\n");
    const show = (p) => p.map((x) => Array.isArray(x) ? `[${x.join(" | ")}]` : x).join(" \u2192 ");
    console.log(`Wrote .claude/gates.json: quick = ${show(config.profiles.quick)}; full = ${show(config.profiles.full)}`);
    console.log("Gates in [ ] run in parallel. Check the inputs and reviewTriggers globs fit this repo.");
  }
  ignoreState(root);
}
function ignoreState(root) {
  const gi = path.join(root, ".gitignore");
  const current = existsSync(gi) ? readFileSync(gi, "utf8") : "";
  if (!/^\/?\.claude\/state\/?\s*$/m.test(current)) {
    appendFileSync(gi, `${current && !current.endsWith("\n") ? "\n" : ""}
# quietloop state
.claude/state/
`);
    console.log("Added .claude/state/ to .gitignore.");
  }
}
function detectNode(root) {
  const pkgFile = path.join(root, "package.json");
  if (!existsSync(pkgFile)) return null;
  const pkg = JSON.parse(readFileSync(pkgFile, "utf8"));
  const scripts = realScripts(pkg);
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const find = (c) => c.find((s) => scripts[s]);
  const plain = (s, tool) => new RegExp(`^\\s*${tool}(\\s+run)?\\s*$`).test(scripts[s]);
  const pm = packageManager(root, pkg);
  const script = (s) => pm === "npm" ? { adapter: "npm-script", with: { script: s } } : { shell: `${pm} run ${s}` };
  const installed = !existsSync(path.join(root, ".pnp.cjs"));
  const jobs = {};
  const fast = [];
  const slow = [];
  const tc = find(["type-check", "typecheck", "tsc"]);
  if (tc) {
    jobs["type-check"] = /^\s*tsc(\s+--noEmit)?\s*$/.test(scripts[tc]) && deps.typescript && installed ? { adapter: "tsc", inputs: CODE_INPUTS } : { ...script(tc), inputs: CODE_INPUTS };
    fast.push("type-check");
  }
  const lint = find(["lint"]);
  if (lint) {
    jobs.lint = deps.eslint && /^\s*eslint\b/.test(scripts[lint]) ? pm === "npm" ? { run: ["npm", "run", lint], inputs: CODE_INPUTS, changed: { run: ["npx", "eslint", "{files}"], match: JS_FILES } } : { ...script(lint), inputs: CODE_INPUTS, changed: { shell: `${EXEC[pm]} eslint {files}`, match: JS_FILES } } : { ...script(lint), inputs: CODE_INPUTS };
    fast.push("lint");
  }
  const test = find(["test", "test:unit"]);
  if (test) {
    if (deps.vitest && installed && plain(test, "vitest")) jobs.test = { adapter: "vitest", inputs: BUILD_INPUTS, changed: true };
    else if (deps.jest && installed && plain(test, "jest")) jobs.test = { adapter: "jest", inputs: BUILD_INPUTS, changed: true };
    else jobs.test = { ...script(test), inputs: BUILD_INPUTS };
    fast.push("test");
  }
  for (const [name, s] of [["component", "test:component"], ["integration", "test:integration"]]) {
    if (scripts[s]) {
      jobs[name] = { ...script(s), inputs: BUILD_INPUTS };
      slow.push(name);
    }
  }
  if (scripts.build) {
    jobs.build = { ...script("build"), inputs: BUILD_INPUTS, timeout: "30m" };
    slow.push("build");
  }
  if (!fast.length && !slow.length) return null;
  return { jobs, fast, slow };
}
function detectPython(root) {
  const pyproject = path.join(root, "pyproject.toml");
  const requirements = path.join(root, "requirements.txt");
  if (!existsSync(pyproject) && !existsSync(requirements)) return null;
  const text = [pyproject, requirements].filter(existsSync).map((f) => readFileSync(f, "utf8")).join("\n");
  const uses = (tool) => new RegExp(`\\b${tool}\\b`, "i").test(text);
  const prefix = existsSync(path.join(root, "uv.lock")) ? ["uv", "run"] : existsSync(path.join(root, "poetry.lock")) ? ["poetry", "run"] : [];
  const jobs = {};
  const fast = [];
  if (uses("ruff")) {
    jobs.lint = { run: [...prefix, "ruff", "check", "."], inputs: CODE_INPUTS, changed: { run: [...prefix, "ruff", "check", "{files}"], match: ["**/*.py"] } };
    jobs.format = { run: [...prefix, "ruff", "format", "--check", "."], inputs: CODE_INPUTS, changed: { run: [...prefix, "ruff", "format", "--check", "{files}"], match: ["**/*.py"] } };
    fast.push("lint", "format");
  }
  if (uses("mypy")) {
    jobs.typecheck = { run: [...prefix, "mypy", "."], inputs: CODE_INPUTS };
    fast.push("typecheck");
  }
  if (uses("pytest") || existsSync(path.join(root, "tests"))) {
    jobs.test = { adapter: "junit", with: { run: [...prefix, "pytest", "-q", "--junitxml=.claude/state/pytest.xml"], report: ".claude/state/pytest.xml" }, inputs: BUILD_INPUTS };
    fast.push("test");
  }
  return fast.length ? { jobs, fast, slow: [] } : null;
}
function detectGo(root) {
  if (!existsSync(path.join(root, "go.mod"))) return null;
  return { jobs: {
    vet: { run: ["go", "vet", "./..."], inputs: CODE_INPUTS },
    test: { run: ["go", "test", "./..."], inputs: BUILD_INPUTS },
    build: { run: ["go", "build", "./..."], inputs: BUILD_INPUTS }
  }, fast: ["vet", "test"], slow: ["build"] };
}
function detectRust(root) {
  if (!existsSync(path.join(root, "Cargo.toml"))) return null;
  return { jobs: {
    test: { run: ["cargo", "test", "--workspace"], inputs: BUILD_INPUTS, timeout: "30m" },
    build: { run: ["cargo", "build", "--workspace"], inputs: BUILD_INPUTS, timeout: "30m" }
  }, fast: ["test"], slow: ["build"] };
}
function detectJava(root) {
  const has = (f) => existsSync(path.join(root, f));
  const program = (wrapper, ext, name) => !has(wrapper) ? name : process.platform === "win32" ? `${wrapper}${ext}` : `./${wrapper}`;
  const jobs = (test, build) => ({ jobs: {
    test: { shell: test, inputs: BUILD_INPUTS, timeout: "30m" },
    build: { shell: build, inputs: BUILD_INPUTS, timeout: "30m" }
  }, fast: ["test"], slow: ["build"] });
  if (has("pom.xml")) {
    const mvn = program("mvnw", ".cmd", "mvn");
    return jobs(`${mvn} -B test`, `${mvn} -B package -DskipTests`);
  }
  if (has("build.gradle") || has("build.gradle.kts")) {
    const gradle = program("gradlew", ".bat", "gradle");
    return jobs(`${gradle} test`, `${gradle} assemble`);
  }
  return null;
}
function detectDotnet(root) {
  const has = (dir) => existsSync(dir) && readdirSync(dir, { withFileTypes: true }).some((e) => e.isFile() && /\.(sln|slnx|csproj|fsproj|vbproj)$/i.test(e.name));
  const dirs = [root];
  for (const e of existsSync(root) ? readdirSync(root, { withFileTypes: true }) : []) {
    if (!e.isDirectory() || /^(node_modules|bin|obj|\.git|\.claude)$/i.test(e.name)) continue;
    dirs.push(path.join(root, e.name));
    for (const f of readdirSync(path.join(root, e.name), { withFileTypes: true })) if (f.isDirectory() && !/^(bin|obj|node_modules)$/i.test(f.name)) dirs.push(path.join(root, e.name, f.name));
  }
  if (!dirs.some(has)) return null;
  const jobs = {
    test: { run: ["dotnet", "test", "--nologo"], inputs: BUILD_INPUTS, timeout: "30m" },
    build: { run: ["dotnet", "build", "--nologo", "-c", "Release", "-v", "q"], inputs: BUILD_INPUTS, timeout: "30m" }
  };
  return { jobs, fast: ["test"], slow: ["build"] };
}
function detectYaml(root) {
  const found = [];
  for (const [stack, detect] of [["node", detectNode], ["py", detectPython], ["go", detectGo], ["rust", detectRust], ["java", detectJava], ["dotnet", detectDotnet]]) {
    const d = detect(root);
    if (d) found.push([stack, d]);
  }
  if (!found.length) return null;
  const name = (stack, n) => found.length > 1 ? `${stack}-${n}` : n;
  const jobs = {};
  const fastAll = [];
  const slowAll = [];
  for (const [stack, d] of found) {
    for (const [n, j] of Object.entries(d.jobs)) jobs[name(stack, n)] = j;
    fastAll.push(...d.fast.map((n) => name(stack, n)));
    slowAll.push(...d.slow.map((n) => name(stack, n)));
  }
  const fast = fastAll;
  const slow = slowAll;
  const quick = fast.length ? fast : slow;
  const full = [...fast.length ? [fast] : [], ...slow.map((s) => [s])];
  const doc = {
    version: 1,
    project: { name: path.basename(root) },
    defaults: { timeout: "20m" },
    jobs,
    workflows: { quick: { description: "While working: fast checks", jobs: [quick] }, full: { description: "Before a commit: everything", jobs: full } },
    reviewTriggers: DEFAULT_TRIGGERS
  };
  const text = "# quietloop check config. Docs: https://github.com/litsense-labs/quietloop/blob/main/docs/config.md\n# A step's jobs (one list) run in parallel; steps run in order. Check that inputs and reviewTriggers fit this repo.\n" + (0, import_yaml.stringify)(doc, { lineWidth: 0 });
  return { text, quick, full };
}
function initYaml(root, args) {
  const existing = configFile(root);
  const file = path.join(root, "quietloop.yml");
  if (existing && !args.includes("--force")) {
    console.log(`${existing} already exists (use --force to write quietloop.yml anyway; quietloop.yml is used before .claude/gates.json).`);
  } else {
    const d = detectYaml(root);
    if (!d) {
      console.error("No package.json scripts, pyproject.toml / requirements.txt, go.mod, Cargo.toml, pom.xml, Gradle build or .NET solution found. Write quietloop.yml by hand; see docs/config.md.");
      process.exit(2);
    }
    writeFileSync(file, d.text);
    console.log(`Wrote quietloop.yml: quick = [${d.quick.join(" | ")}]; full = ${d.full.map((s) => `[${s.join(" | ")}]`).join(" \u2192 ")}`);
    console.log("Check it with: quietloop validate");
  }
  if (args.includes("--agents")) {
    const done = writeAgentRules(root);
    console.log(done.length ? `Agent rules: ${done.join(", ")}.` : "Agent rules already up to date in AGENTS.md.");
  }
  ignoreState(root);
}

export {
  CODE_INPUTS,
  BUILD_INPUTS,
  JS_FILES,
  packageManager,
  detectConfig,
  init,
  detectYaml
};
