// Text from logs and test reports, cleaned before it is shown to a person or an agent: carriage returns, erase and
// relative cursor codes are applied, removed text is counted so the reader is told, and invisible characters are made
// visible. Not a full terminal emulator. Log files on disk are never changed.

const CSI = /^\x1b\[([0-?]*)[ -/]*([@-~])/;
const OSC = /^\x1b\][^\x07\x1b\n]*(?:\x07|\x1b\\)/; // window titles and links: never part of the visible text
const SHORT = /^\x1b[0-Z\\^-~]/; // two-character escapes such as ESC 7
const STRIP = new RegExp([CSI, OSC, SHORT].map((r) => r.source.slice(1)).join("|"), "g");
const NEEDS_TERMINAL = /\x08|\r(?!\n)|\x1b\[[0-?]*[ -/]*[A-HJKf]/;
// Controls other than tab and newline, and characters that take no visible space. U+FE0F (emoji style) is kept.
const INVISIBLE = /[\x00-\x08\x0B-\x1F\x7F-\x9F\u00AD\u061C\u180E\u200B-\u200F\u2028-\u202E\u2060-\u2064\u2066-\u2069\uFE00-\uFE0E\uFEFF\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;
// Redraws of a progress bar or spinner differ only in these, so they are not reported.
const DECORATION = /[\d\s\p{P}\p{S}]/gu;
const LONG_ROW = 4096;
const MAX_PAD = 256; // how far past the end of a row a cursor move can go

export const hiddenNote = (bytes: number): string => `[quietloop: ${bytes} bytes of erased output hidden]`;

const showInvisible = (s: string): string =>
  s.replace(INVISIBLE, (c) => `\\u{${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}}`);

function terminal(input: string): { text: string; hidden: number } {
  const rows: string[][] = [[]];
  const origin = [0]; // the input line each row first appeared on, so output line numbers match the input
  const snapshots = new Map<string, { row: number; text: string }>();
  const long = new Set<number>(); // very long rows are counted once instead of copied on every redraw
  let row = 0, col = 0, newlines = 0, hidden = 0;
  let moved = true; // the cursor jumped, so the next destructive change needs a snapshot of the row
  const keep = (r = row) => {
    if (r === row) { if (!moved) return; moved = false; }
    const line = rows[r];
    if (line.length > LONG_ROW) { if (!long.has(r)) { long.add(r); hidden += line.length; } return; }
    const text = line.join("");
    snapshots.set(`${r}\0${text}`, { row: r, text });
  };
  const erase = (r: number) => { if (rows[r].length) { keep(r); rows[r].length = 0; } };
  const to = (c: number) => { col = Math.max(0, Math.min(c, rows[row].length + MAX_PAD)); moved = true; };
  for (let i = 0; i < input.length;) {
    const ch = String.fromCodePoint(input.codePointAt(i)!);
    if (ch === "\x1b") {
      const next = input.slice(i, i + LONG_ROW);
      const m = CSI.exec(next);
      if (m) {
        i += m[0].length;
        const n = Number.parseInt(m[1], 10) || 0;
        const line = rows[row];
        switch (m[2]) {
          case "K":
            if (n === 2) erase(row);
            else if (n === 1 && line.length) { keep(); for (let k = 0; k <= col && k < line.length; k++) line[k] = " "; }
            else if (n === 0 && col < line.length) { keep(); line.length = col; }
            break;
          case "J":
            if (n === 2 || n === 3) rows.forEach((_, r) => erase(r));
            else if (n === 0) {
              if (col < line.length) { keep(); line.length = col; }
              for (let r = row + 1; r < rows.length; r++) erase(r);
            }
            break;
          case "A": row = Math.max(0, row - (n || 1)); moved = true; break;
          case "C": to(col + (n || 1)); break;
          case "D": to(col - (n || 1)); break;
          case "G": to((n || 1) - 1); break;
        }
        continue;
      }
      const other = OSC.exec(next) ?? SHORT.exec(next);
      if (other) { i += other[0].length; continue; }
    }
    i += ch.length;
    if (ch === "\n") {
      newlines++; row++; col = 0; moved = true;
      if (row === rows.length) { rows.push([]); origin.push(newlines); }
    } else if (ch === "\r") { col = 0; moved = true; }
    else if (ch === "\b") { col = Math.max(0, col - 1); moved = true; }
    else {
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
  const out = new Array<string>(newlines + 1).fill("");
  finals.forEach((text, r) => { out[origin[r]] = text; });
  return { text: out.join("\n"), hidden: Math.min(hidden, Buffer.byteLength(input)) };
}

/** The same number of lines as the input, so line numbers still match the log file. */
export function cleanText(input: string): { text: string; hidden: number } {
  const s = input.replace(/\x9b/g, "\x1b[");
  const r = NEEDS_TERMINAL.test(s) ? terminal(s) : { text: s.replace(STRIP, "").replace(/\r\n/g, "\n"), hidden: 0 };
  return { text: showInvisible(r.text), hidden: r.hidden };
}
