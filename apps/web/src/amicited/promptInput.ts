const promptKey = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

/** Trimmed, non-empty prompts in order, without repeats or prompts already in `existing`. */
export function newPrompts(candidates: readonly string[], existing: readonly string[]) {
  const seen = new Set(existing.map(promptKey));
  return candidates.flatMap((candidate) => {
    const text = candidate.trim().replace(/\s+/g, " ");
    const key = promptKey(text);
    if (!key || seen.has(key)) return [];
    seen.add(key);
    return [text];
  });
}

export function parsePastedPrompts(text: string, existing: readonly string[]) {
  return newPrompts(text.split(/\r?\n/), existing);
}

function csvRows(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const source = text.replace(/^﻿/, "");
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += char;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}

/** The `prompt` column (header matched case-insensitively), or the first column when no header names it. */
export function parseCsvPrompts(text: string, existing: readonly string[]) {
  const rows = csvRows(text);
  const header = (rows[0] ?? []).findIndex((cell) => /^prompts?$/i.test(cell.trim()));
  const column = Math.max(header, 0);
  return newPrompts(
    (header >= 0 ? rows.slice(1) : rows).map((row) => row[column] ?? ""),
    existing,
  );
}
