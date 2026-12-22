// quietloop 0.24.0: built from src/ by scripts/build.mjs. Do not edit; edit src/ and run npm run build.
import { createRequire as __qlCreateRequire } from "node:module";
const require = __qlCreateRequire(import.meta.url);

// src/display.ts
var CSI = /^\x1b\[([0-?]*)[ -/]*([@-~])/;
var OSC = /^\x1b\][^\x07\x1b\n]*(?:\x07|\x1b\\)/;
var SHORT = /^\x1b[0-Z\\^-~]/;
var STRIP = new RegExp([CSI, OSC, SHORT].map((r) => r.source.slice(1)).join("|"), "g");
var NEEDS_TERMINAL = /\x08|\r(?!\n)|\x1b\[[0-?]*[ -/]*[A-HJKf]/;
var INVISIBLE = /[\x00-\x08\x0B-\x1F\x7F-\x9F\u00AD\u061C\u180E\u200B-\u200F\u2028-\u202E\u2060-\u2064\u2066-\u2069\uFE00-\uFE0E\uFEFF\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;
var DECORATION = /[\d\s\p{P}\p{S}]/gu;
var LONG_ROW = 4096;
var MAX_PAD = 256;
var hiddenNote = (bytes) => `[quietloop: ${bytes} bytes of erased output hidden]`;
var showInvisible = (s) => s.replace(INVISIBLE, (c) => `\\u{${c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}}`);
function terminal(input) {
  const rows = [[]];
  const origin = [0];
  const snapshots = /* @__PURE__ */ new Map();
  const long = /* @__PURE__ */ new Set();
  let row = 0, col = 0, newlines = 0, hidden = 0;
  let moved = true;
  const keep = (r = row) => {
    if (r === row) {
      if (!moved) return;
      moved = false;
    }
    const line = rows[r];
    if (line.length > LONG_ROW) {
      if (!long.has(r)) {
        long.add(r);
        hidden += line.length;
      }
      return;
    }
    const text = line.join("");
    snapshots.set(`${r}\0${text}`, { row: r, text });
  };
  const erase = (r) => {
    if (rows[r].length) {
      keep(r);
      rows[r].length = 0;
    }
  };
  const to = (c) => {
    col = Math.max(0, Math.min(c, rows[row].length + MAX_PAD));
    moved = true;
  };
  for (let i = 0; i < input.length; ) {
    const ch = String.fromCodePoint(input.codePointAt(i));
    if (ch === "\x1B") {
      const next = input.slice(i, i + LONG_ROW);
      const m = CSI.exec(next);
      if (m) {
        i += m[0].length;
        const n = Number.parseInt(m[1], 10) || 0;
        const line = rows[row];
        switch (m[2]) {
          case "K":
            if (n === 2) erase(row);
            else if (n === 1 && line.length) {
              keep();
              for (let k = 0; k <= col && k < line.length; k++) line[k] = " ";
            } else if (n === 0 && col < line.length) {
              keep();
              line.length = col;
            }
            break;
          case "J":
            if (n === 2 || n === 3) rows.forEach((_, r) => erase(r));
            else if (n === 0) {
              if (col < line.length) {
                keep();
                line.length = col;
              }
              for (let r = row + 1; r < rows.length; r++) erase(r);
            }
            break;
          case "A":
            row = Math.max(0, row - (n || 1));
            moved = true;
            break;
          case "C":
            to(col + (n || 1));
            break;
          case "D":
            to(col - (n || 1));
            break;
          case "G":
            to((n || 1) - 1);
            break;
        }
        continue;
      }
      const other = OSC.exec(next) ?? SHORT.exec(next);
      if (other) {
        i += other[0].length;
        continue;
      }
    }
    i += ch.length;
    if (ch === "\n") {
      newlines++;
      row++;
      col = 0;
      moved = true;
      if (row === rows.length) {
        rows.push([]);
        origin.push(newlines);
      }
    } else if (ch === "\r") {
      col = 0;
      moved = true;
    } else if (ch === "\b") {
      col = Math.max(0, col - 1);
      moved = true;
    } else {
      const line = rows[row];
      while (line.length < col) line.push(" ");
      if (col < line.length && line[col] !== ch) keep();
      line[col++] = ch;
    }
  }
  const finals = rows.map((r) => r.join(""));
  for (const s of snapshots.values()) {
    const gone = s.text.replace(DECORATION, "");
    if (gone && !finals[s.row].replace(DECORATION, "").includes(gone)) hidden += Buffer.byteLength(s.text);
  }
  const out = new Array(newlines + 1).fill("");
  finals.forEach((text, r) => {
    out[origin[r]] = text;
  });
  return { text: out.join("\n"), hidden: Math.min(hidden, Buffer.byteLength(input)) };
}
function cleanText(input) {
  const s = input.replace(/\x9b/g, "\x1B[");
  const r = NEEDS_TERMINAL.test(s) ? terminal(s) : { text: s.replace(STRIP, "").replace(/\r\n/g, "\n"), hidden: 0 };
  return { text: showInvisible(r.text), hidden: r.hidden };
}

export {
  hiddenNote,
  cleanText
};
