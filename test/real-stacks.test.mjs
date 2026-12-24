// `setup` with the real Go, Cargo, Maven, Gradle and .NET, on a small project of each: the first run and the full run
// pass, nothing runs twice, and a broken test turns the run red and is named. stacks.test.mjs covers the same commands
// with stand-ins. These tools are large, so only those listed in QUIETLOOP_REAL_TOOLS run (CI: once, on Linux), and a
// listed tool that is missing is a failure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "quietloop.mjs");
const wanted = new Set((process.env.QUIETLOOP_REAL_TOOLS ?? "").split(",").map((t) => t.trim()).filter(Boolean));

const JAVA = {
  "src/main/java/sample/Calc.java": "package sample;\npublic class Calc { public static int add(int a, int b) { return a + b; } }\n",
  "src/test/java/sample/CalcTest.java": "package sample;\nimport static org.junit.jupiter.api.Assertions.assertEquals;\nimport org.junit.jupiter.api.Test;\nclass CalcTest { @Test void addsNumbers() { assertEquals(3, Calc.add(1, 2)); } }\n",
};
const breakJava = ["src/main/java/sample/Calc.java", "a + b", "a - b"];

const STACKS = {
  go: { breaks: ["add.go", "a + b", "a - b"], names: /TestAdd/, files: () => ({
    ".gitignore": "",
    "go.mod": "module sample\n\ngo 1.20\n",
    "add.go": "package sample\n\nfunc Add(a, b int) int { return a + b }\n",
    "add_test.go": 'package sample\n\nimport "testing"\n\nfunc TestAdd(t *testing.T) {\n\tif Add(1, 2) != 3 {\n\t\tt.Fatalf("got %d", Add(1, 2))\n\t}\n}\n',
  }) },
  cargo: { breaks: ["src/lib.rs", "a + b", "a - b"], names: /adds_numbers/, files: () => ({
    ".gitignore": "target/\nCargo.lock\n",
    "Cargo.toml": '[package]\nname = "sample"\nversion = "0.1.0"\nedition = "2021"\n',
    "src/lib.rs": "pub fn add(a: i32, b: i32) -> i32 { a + b }\n\n#[test]\nfn adds_numbers() { assert_eq!(add(1, 2), 3); }\n",
  }) },
  mvn: { breaks: breakJava, names: /CalcTest/, files: () => ({
    ".gitignore": "target/\n", ...JAVA,
    "pom.xml": `<project xmlns="http://maven.apache.org/POM/4.0.0"><modelVersion>4.0.0</modelVersion>
<groupId>sample</groupId><artifactId>sample</artifactId><version>1</version>
<properties><maven.compiler.release>11</maven.compiler.release><project.build.sourceEncoding>UTF-8</project.build.sourceEncoding></properties>
<dependencies><dependency><groupId>org.junit.jupiter</groupId><artifactId>junit-jupiter</artifactId><version>5.10.2</version><scope>test</scope></dependency></dependencies>
<build><plugins>
<plugin><artifactId>maven-compiler-plugin</artifactId><version>3.13.0</version></plugin>
<plugin><artifactId>maven-surefire-plugin</artifactId><version>3.2.5</version></plugin>
</plugins></build></project>\n`,
  }) },
  gradle: { breaks: breakJava, names: /CalcTest/, files: () => ({
    ".gitignore": "build/\n.gradle/\n", ...JAVA,
    "settings.gradle.kts": 'rootProject.name = "sample"\n',
    "build.gradle.kts": 'plugins { java }\nrepositories { mavenCentral() }\ndependencies {\n  testImplementation("org.junit.jupiter:junit-jupiter:5.10.2")\n  testRuntimeOnly("org.junit.platform:junit-platform-launcher:1.10.2")\n}\ntasks.test { useJUnitPlatform() }\n',
  }) },
  dotnet: { breaks: ["Calc.cs", "a + b", "a - b"], names: /AddsNumbers/, files: () => {
    const major = spawnSync("dotnet", ["--version"], { encoding: "utf8" }).stdout.split(".")[0];
    return {
      ".gitignore": "bin/\nobj/\n",
      "Sample.csproj": `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net${major}.0</TargetFramework><IsPackable>false</IsPackable></PropertyGroup><ItemGroup>
<PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.8.0" /><PackageReference Include="xunit" Version="2.6.6" /><PackageReference Include="xunit.runner.visualstudio" Version="2.5.6" /></ItemGroup></Project>\n`,
      "Calc.cs": "public static class Calc { public static int Add(int a, int b) => a + b; }\n",
      "CalcTest.cs": "using Xunit;\npublic class CalcTest { [Fact] public void AddsNumbers() => Assert.Equal(3, Calc.Add(1, 2)); }\n",
    };
  } },
};

for (const [tool, s] of Object.entries(STACKS)) {
  test(`setup, full run and a broken test with the real ${tool}`, { skip: !wanted.has(tool) && `${tool} is not in QUIETLOOP_REAL_TOOLS` }, () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ql-real-"));
    const home = mkdtempSync(path.join(tmpdir(), "ql-home-"));
    try {
      const git = (...a) => assert.equal(spawnSync("git", a, { cwd: dir }).status, 0, `git ${a.join(" ")}`);
      const env = { ...process.env, QUIETLOOP_HOME: home, DO_NOT_TRACK: "1", CI: "", GITHUB_ACTIONS: "", QUIETLOOP_MCP: "", QUIETLOOP_POLICY_SHA256: "", DOTNET_CLI_TELEMETRY_OPTOUT: "1", DOTNET_NOLOGO: "1" };
      const ql = (...a) => { const r = spawnSync(process.execPath, [BIN, ...a], { cwd: dir, encoding: "utf8", env }); return { status: r.status, text: r.stdout + r.stderr }; };
      for (const [f, text] of Object.entries(s.files())) { mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); writeFileSync(path.join(dir, f), text); }
      git("init", "-q", "-b", "main"); git("config", "user.email", "t@example.com"); git("config", "user.name", "t");
      git("add", "-A"); git("commit", "-qm", "init");

      const setup = ql("setup", "--yes", "--settings", path.join(home, "settings.json"));
      assert.equal(setup.status, 0, setup.text);
      assert.match(setup.text, /first run: {2}PASS/);
      const full = ql("full");
      assert.equal(full.status, 0, full.text);
      assert.doesNotMatch(full.text, /files changed while|still changing/, "build output is not an input");
      const again = ql("full");
      assert.equal(again.status, 0, again.text);
      assert.doesNotMatch(again.text, /^ {2}\S+ +PASS/m, "everything is skipped the second time");

      const [file, from, to] = s.breaks;
      const code = readFileSync(path.join(dir, file), "utf8");
      assert.ok(code.includes(from));
      writeFileSync(path.join(dir, file), code.replace(from, to));
      const broken = ql("full");
      assert.equal(broken.status, 1, broken.text);
      assert.match(broken.text, s.names, "the summary names the failing test");
    } finally { for (const d of [dir, home]) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); }
  });
}
