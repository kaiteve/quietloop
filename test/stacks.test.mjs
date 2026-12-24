// pnpm, yarn, bun, Go, Rust, Java and .NET: `init` and `setup` write the commands the repo uses, and the pre-command
// hook knows them. The tools are stand-ins on the PATH that note how they were called.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { detectConfig, detectYaml } from "../dist/init.js";
import { coveringJobs } from "../dist/redirect.js";
import { loadProject } from "../dist/config.js";

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "quietloop.mjs");
const win = process.platform === "win32";
const write = (dir, file, text) => { mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); writeFileSync(path.join(dir, file), text); };

const using = (files, fn) => {
  const dir = mkdtempSync(path.join(tmpdir(), "ql-stacks-"));
  try {
    spawnSync("git", ["init", "-q"], { cwd: dir });
    for (const [f, text] of Object.entries(files)) write(dir, f, text);
    return fn(dir);
  } finally { rmSync(dir, { recursive: true, force: true }); }
};

/** A program that appends its name and arguments to calls.txt beside it. */
function standIn(dir, name) {
  write(dir, `${name}.mjs`, `import { appendFileSync } from "node:fs";
appendFileSync(new URL("calls.txt", import.meta.url), ["${name}", ...process.argv.slice(2)].join(" ") + "\\n");`);
  if (win) write(dir, `${name}.cmd`, `@"${process.execPath}" "%~dp0${name}.mjs" %*\r\n`);
  else { write(dir, name, `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/${name}.mjs" "$@"\n`); chmodSync(path.join(dir, name), 0o755); }
}

const PKG = (more = {}) => JSON.stringify({ name: "n", devDependencies: { eslint: "9", vitest: "3" }, scripts: { typecheck: "vue-tsc", lint: "eslint .", test: "vitest run", build: "vite build" }, ...more });
const STACKS = {
  pnpm: { files: { "package.json": PKG(), "pnpm-lock.yaml": "" }, tool: "pnpm", calls: ["pnpm run typecheck", "pnpm run lint", "pnpm run test"] },
  yarn: { files: { "package.json": PKG(), "yarn.lock": "" }, tool: "yarn", calls: ["yarn run typecheck", "yarn run lint", "yarn run test"] },
  bun: { files: { "package.json": PKG(), "bun.lock": "" }, tool: "bun", calls: ["bun run typecheck", "bun run lint", "bun run test"] },
  go: { files: { "go.mod": "module x\n" }, tool: "go", calls: ["go vet ./...", "go test ./..."] },
  rust: { files: { "Cargo.toml": "[package]\n" }, tool: "cargo", calls: ["cargo test --workspace"] },
  maven: { files: { "pom.xml": "<project/>" }, tool: "mvn", calls: ["mvn -B test"] },
  gradle: { files: { "build.gradle.kts": "" }, tool: "gradle", calls: ["gradle test"] },
  dotnet: { files: { "App.sln": "" }, tool: "dotnet", calls: ["dotnet test --nologo"] },
};

for (const [name, s] of Object.entries(STACKS)) {
  test(`setup reaches a first pass in a ${name} repo`, () => using(s.files, (dir) => {
    const tools = mkdtempSync(path.join(tmpdir(), "ql-tools-"));
    try {
      standIn(tools, s.tool);
      const key = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH");
      const env = { ...process.env, [key]: `${tools}${path.delimiter}${process.env[key]}`, QUIETLOOP_HOME: path.join(tools, "home"), DO_NOT_TRACK: "1", CI: "", QUIETLOOP_MCP: "", QUIETLOOP_POLICY_SHA256: "" };
      const r = spawnSync(process.execPath, [BIN, "setup", "--yes", "--settings", path.join(tools, "settings.json")], { cwd: dir, encoding: "utf8", env });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.match(r.stdout, /first run: {2}PASS/);
      const calls = readFileSync(path.join(tools, "calls.txt"), "utf8").trim().split("\n");
      assert.deepEqual(calls.filter((c) => !/version$/.test(c)).sort(), [...s.calls].sort());
    } finally { rmSync(tools, { recursive: true, force: true }); }
  }));
}

test("the package manager: a lockfile first, then the packageManager field, then npm", () => {
  const cmd = (files) => using(files, (dir) => detectConfig(dir).gates.lint);
  assert.equal(cmd({ "package.json": PKG() }).cmd, "npm run lint");
  assert.equal(cmd({ "package.json": PKG({ packageManager: "pnpm@10.0.0" }) }).cmd, "pnpm run lint");
  assert.equal(cmd({ "package.json": PKG({ packageManager: "pnpm@10.0.0" }), "yarn.lock": "" }).cmd, "yarn run lint");
  assert.equal(cmd({ "package.json": PKG(), "pnpm-lock.yaml": "" }).changed, "pnpm exec eslint {files}");
  assert.equal(cmd({ "package.json": PKG(), "yarn.lock": "" }).changed, "yarn run eslint {files}");
  assert.equal(cmd({ "package.json": PKG(), "bun.lockb": "" }).changed, "bunx eslint {files}");
});

test("quietloop.yml: other package managers run in a shell, and Plug'n'Play does not get adapters that read node_modules", () => {
  const load = (files) => using(files, (dir) => { write(dir, "quietloop.yml", detectYaml(dir).text); return loadProject(dir).jobs; });
  const pnpm = load({ "package.json": PKG(), "pnpm-lock.yaml": "" });
  assert.deepEqual(pnpm.lint.exec, { kind: "shell", command: "pnpm run lint" });
  assert.equal(pnpm.lint.changed.command, "pnpm exec eslint {files}");
  assert.equal(pnpm.test.exec.adapter, "vitest");
  const pnp = load({ "package.json": PKG(), "yarn.lock": "", ".pnp.cjs": "" });
  assert.deepEqual(pnp.test.exec, { kind: "shell", command: "yarn run test" });
  assert.deepEqual(load({ "package.json": PKG() }).build.exec, { kind: "adapter", adapter: "npm-script", with: { script: "build" } });
  const both = load({ "package.json": PKG(), "go.mod": "", "Cargo.toml": "" });
  for (const n of ["node-test", "go-test", "rust-test"]) assert.ok(both[n], n);
});

test("a wrapper in the repo is used instead of the installed Maven or Gradle", () => {
  const cmd = (files) => using(files, (dir) => detectConfig(dir).gates.test.cmd);
  assert.equal(cmd({ "pom.xml": "", mvnw: "" }), win ? "mvnw.cmd -B test" : "./mvnw -B test");
  assert.equal(cmd({ "build.gradle": "", gradlew: "" }), win ? "gradlew.bat test" : "./gradlew test");
});

test("the hook's rules know each tool's raw commands, and only the same operation", () => {
  const covered = (files, stopped, allowed) => using(files, (dir) => {
    write(dir, "quietloop.yml", detectYaml(dir).text);
    const p = loadProject(dir);
    for (const [c, job] of Object.entries(stopped)) assert.deepEqual(coveringJobs(c, p, dir, ""), [job], c);
    for (const c of allowed) assert.deepEqual(coveringJobs(c, p, dir, ""), [], c);
  });
  covered(STACKS.pnpm.files,
    { "pnpm test": "test", "pnpm t": "test", "pnpm run lint": "lint", "pnpm lint": "lint", "pnpm exec vitest run": "test", "CI=1 pnpm test | tail": "test" },
    ["pnpm install", "pnpm add lint", "pnpm test src/a.test.ts", "pnpm -r test", "pnpm dlx vitest", "pnpm exec eslint --fix ."]);
  covered(STACKS.yarn.files, { "yarn test": "test", "yarn run build": "build", "yarn lint": "lint" }, ["yarn", "yarn install", "yarn t", "yarn test --watch"]);
  covered(STACKS.bun.files, { "bun run test": "test", "bunx vitest run": "test", "bun x vitest run": "test" }, ["bun test", "bun install", "bun run dev", "bun run test --watch"]);
  covered({ ...STACKS.bun.files, "package.json": JSON.stringify({ scripts: { test: "bun test" } }) }, { "bun test": "test" }, ["bun test a.test.ts"]);
  covered(STACKS.go.files, { "go test ./...": "test", "go test -v ./...": "test", "go vet ./...": "vet", "go build ./...": "build" },
    ["go test", "go test ./pkg", "go test -run X ./...", "go test -race ./...", "go run ./...", "go build -o x ./..."]);
  covered(STACKS.rust.files, { "cargo test": "test", "cargo test --workspace": "test", "cargo build": "build" }, ["cargo test parse", "cargo build --release", "cargo run", "cargo test -- --nocapture"]);
  covered(STACKS.maven.files, { "mvn test": "test", "mvn -B -q test": "test", "./mvnw test": "test", "mvnw.cmd test": "test" }, ["mvn clean test", "mvn test -Dtest=A", "mvn install", "mvn -q"]);
  covered(STACKS.gradle.files, { "gradle test": "test", "./gradlew test": "test" }, ["./gradlew test --tests A", "./gradlew clean", "./gradlew publish"]);
  covered(STACKS.dotnet.files, { "dotnet test": "test", "dotnet test --nologo": "test" }, ["dotnet test --filter X", "dotnet build", "dotnet run"]);
});

test("a job for one Cargo package does not cover the command for all of them", () => using({ "quietloop.yml": 'version: 1\njobs:\n  t:\n    run: ["cargo", "test"]\n' }, (dir) => {
  const p = loadProject(dir);
  assert.deepEqual(coveringJobs("cargo test", p, dir, ""), ["t"]);
  assert.deepEqual(coveringJobs("cargo test --workspace", p, dir, ""), []);
}));

test("the pre-command hook stops them in a real call", () => using({ "go.mod": "module x\n", "quietloop.yml": 'version: 1\njobs:\n  t:\n    run: ["go", "test", "./..."]\n' }, (dir) => {
  const ask = (command) => spawnSync(process.execPath, [BIN, "hook", "pre-command"], { cwd: dir, encoding: "utf8", env: { ...process.env, QUIETLOOP_HOME: path.join(dir, ".home") }, input: JSON.stringify({ cwd: dir, tool_name: "Bash", tool_input: { command } }) }).stdout;
  assert.match(ask("go test ./..."), /quietloop run t`/);
  assert.equal(ask("go test ./pkg"), "");
  assert.equal(existsSync(path.join(dir, ".claude")), false);
}));
