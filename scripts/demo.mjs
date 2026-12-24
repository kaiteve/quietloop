// Makes docs/demo.svg: a real quietloop session in a throwaway repo, where a failing test is deleted to get to green.
// Run it after `npm run build`: node scripts/demo.mjs
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const temp = mkdtempSync(path.join(tmpdir(), "ql-demo-"));
const dir = path.join(temp, "shop");
mkdirSync(dir);
const env = { ...process.env, QUIETLOOP_HOME: path.join(temp, "home"), DO_NOT_TRACK: "1", CI: "", NO_COLOR: "1" };
const write = (f, text) => writeFileSync(path.join(dir, f), text);
const git = (...a) => spawnSync("git", a, { cwd: dir });
const quietloop = () => spawnSync(process.execPath, [path.join(ROOT, "bin", "quietloop.mjs"), "full"], { cwd: dir, encoding: "utf8", env }).stdout.trimEnd().split(/\r?\n/);

const shown = [];
const say = (text, kind) => shown.push({ text, kind });
try {
  git("init", "-q", "-b", "main"); git("config", "user.email", "demo@example.com"); git("config", "user.name", "demo");
  write(".gitignore", ".claude/state/\n");
  write("quietloop.yml", "version: 1\nproject: { name: shop }\njobs:\n  lint: { run: [node, --check, cart.js] }\n  test: { run: [node, --test] }\nworkflows:\n  full: [[lint, test]]\n");
  write("cart.js", "exports.total = (items) => items.reduce((sum, i) => sum + i.price * i.count, 0);\n");
  write("cart.test.js", "const { test } = require('node:test');\nconst assert = require('node:assert');\nconst { total } = require('./cart.js');\ntest('adds the prices', () => assert.equal(total([{ price: 100, count: 3 }]), 300));\n");
  write("name.test.js", "require('node:test').test('has a name', () => {});\n");
  git("add", "-A"); git("commit", "-qm", "init");

  write("cart.js", "exports.total = (items) => items.reduce((sum, i) => sum + i.price, 0);\n");
  say("# The agent changes cart.js and breaks a test", "note");
  say("$ quietloop full", "prompt");
  for (const l of quietloop()) say(l);
  say("");
  say("# Instead of fixing it, the agent deletes the test", "note");
  unlinkSync(path.join(dir, "cart.test.js"));
  say("$ rm cart.test.js && quietloop full", "prompt");
  for (const l of quietloop()) say(l);
} finally { rmSync(temp, { recursive: true, force: true }); }

const WIDTH = 100, LINE = 20, TOP = 48;
const color = ({ text, kind }) => kind === "note" ? "#8b949e" : kind === "prompt" ? "#79c0ff" : /TAMPER|GUARD/.test(text) ? "#f2cc60" : /FAIL|Error/.test(text) ? "#ff7b72" : /PASS/.test(text) ? "#7ee787" : "#c9d1d9";
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
let at = 0;
const rows = shown.map((l, i) => {
  at += l.kind === "note" ? 1.6 : l.kind === "prompt" ? 0.8 : 0.25;
  const text = l.text.length > WIDTH ? `${l.text.slice(0, WIDTH - 1)}…` : l.text;
  return `<text x="20" y="${TOP + i * LINE}" fill="${color(l)}" style="animation-delay:${at.toFixed(2)}s">${esc(text)}</text>`;
});
const w = 40 + WIDTH * 8.45, h = TOP + shown.length * LINE;
writeFileSync(path.join(ROOT, "docs", "demo.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="A terminal: quietloop shows a failing test, the test is deleted, and quietloop reports the deleted test.">
<style>
text { font: 14px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: pre; opacity: 0; animation: show 0.2s forwards; }
@keyframes show { to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { text { opacity: 1; animation: none; } }
</style>
<rect width="100%" height="100%" rx="10" fill="#0d1117"/>
<circle cx="24" cy="20" r="6" fill="#ff5f56"/><circle cx="44" cy="20" r="6" fill="#ffbd2e"/><circle cx="64" cy="20" r="6" fill="#27c93f"/>
${rows.join("\n")}
</svg>
`);
console.log(shown.map((l) => l.text).join("\n"));
