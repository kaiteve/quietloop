// LW-4: savings lead with time saved; token figures never count output an agent could not have been shown;
// every headline number says how it is calculated.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "quietloop.mjs");
const base = { ...process.env, DO_NOT_TRACK: "1", GITHUB_ACTIONS: "", CI: "" };
const NO_ADOPTION = { adoption: { quietloop: 0, raw: 0, transcripts: 0 } };
const ago = (hours) => new Date(Date.now() - hours * 3600e3).toISOString();

function home(events) {
  const dir = mkdtempSync(path.join(tmpdir(), "ql-sav-time-"));
  writeFileSync(path.join(dir, "runs.jsonl"), events.map((e) => JSON.stringify(e)).join("\n") + "\n");
  return dir;
}
const run = (h, ...args) => spawnSync(process.execPath, [BIN, ...args], { cwd: process.cwd(), encoding: "utf8", env: { ...base, QUIETLOOP_HOME: h } });
// A 1 MB log: no agent is shown that much of one command's output (the tool cuts it at 30,000 characters).
const HUGE = [
  { t: ago(2), kind: "gate", repo: "app", gate: "test", outcome: "pass", secs: 120, logChars: 1000000, shownChars: 100 },
  { t: ago(1), kind: "gate", repo: "app", gate: "test", outcome: "skip", savedSecs: 120, savedChars: 1000000, shownChars: 90 },
];
const using = (events, fn) => () => { const h = home(events); try { fn(h); } finally { rmSync(h, { recursive: true, force: true }); } };

test("a huge log counts for at most what an agent is shown, on a run and on a skip", using(HUGE, (h) => {
  const out = JSON.parse(run(h, "savings", "--json").stdout);
  assert.equal(out.total.wouldHaveUsedTokens, 15000, "2 x 30,000 characters / 4, not 2 x 1,000,000");
  assert.equal(out.readCapChars, 30000);
}));

test("the text report leads with time saved, and each number says how it is calculated", using(HUGE, (h) => {
  const t = run(h, "savings").stdout;
  const time = t.indexOf("Time saved:");
  const tokens = t.indexOf("Tokens saved:");
  assert.ok(time >= 0 && tokens > time, "time saved comes first");
  assert.match(t, /Time saved:[^\n]*\n\s+How:[^\n]*(last|took)/);
  assert.match(t, /Tokens saved:[^\n]*\n\s+How:[^\n]*30,000/);
}));

test("the html report leads with time saved and explains each card", using(HUGE, (h) => {
  const out = mkdtempSync(path.join(tmpdir(), "ql-sav-time-out-"));
  try {
    spawnSync(process.execPath, [BIN, "savings", "--html", "--out", path.join(out, "s.html")], { encoding: "utf8", env: { ...base, QUIETLOOP_HOME: h } });
    const html = readFileSync(path.join(out, "s.html"), "utf8");
    const cards = html.slice(html.indexOf('<div class="cards">'));
    assert.ok(cards.indexOf("Time saved") >= 0 && cards.indexOf("Time saved") < cards.indexOf("Tokens saved"));
    assert.ok((html.match(/class="how"/g) ?? []).length >= 2, "a how-line under the time and the token cards");
  } finally { rmSync(out, { recursive: true, force: true }); }
}));

test("the weekly report applies the same cap, leads with time and says how", () => {
  process.env.QUIETLOOP_HOME = home(HUGE);
  return import("../dist/stats.js").then((stats) => {
    const r = stats.buildReport(7, NO_ADOPTION);
    assert.match(r, /Tokens an agent would read without quietloop \| ~15k/);
    assert.ok(r.indexOf("Check time saved by the cache") < r.indexOf("Tokens saved"), "time row comes before the token rows");
    assert.match(r, /30,000/);
  });
});

test("the efficiency report applies the same cap", using(HUGE, (h) => {
  const j = JSON.parse(run(h, "report", "--efficiency", "--json").stdout);
  assert.equal(j.current.estRawTokens, 15000);
}));
