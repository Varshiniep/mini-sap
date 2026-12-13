"use client";

import type { ClipboardEvent, KeyboardEvent, ReactNode } from "react";

/**
 * Wraps an entry table so it works like a spreadsheet:
 *  - Enter / Arrow Down moves to the cell below, Shift+Enter / Arrow Up to the cell above
 *  - Arrow Right / Left move to the next / previous cell when the cursor is at the end / start of the text
 *  - Tab moves right as usual, and a cell's text is selected when you land on it, so typing replaces it
 *  - Pasting a block copied from Excel fills the cells to the right and below
 */
const EDITABLE = "input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([readonly]):not([disabled]), select, textarea";

function cellInputs(td: Element | null | undefined) {
  return td ? (Array.from(td.querySelectorAll(EDITABLE)) as HTMLElement[]) : [];
}
function rowInputs(tr: Element) {
  return Array.from(tr.querySelectorAll(EDITABLE)) as HTMLElement[];
}
function focusCell(el: HTMLElement | undefined) {
  if (!el) return false;
  el.focus();
  if (el instanceof HTMLInputElement && el.type !== "date") el.select();
  return true;
}
/** The first editable cell in the same column, `dir` rows away (skipping rows with nothing to type there). */
function vertical(from: HTMLElement, dir: 1 | -1) {
  const td = from.closest("td") as HTMLTableCellElement | null;
  const tr = from.closest("tr") as HTMLTableRowElement | null;
  if (!td || !tr) return undefined;
  const col = td.cellIndex;
  const within = cellInputs(td).indexOf(from);
  let row: Element | null = dir === 1 ? tr.nextElementSibling : tr.previousElementSibling;
  while (row) {
    const inputs = cellInputs((row as HTMLTableRowElement).cells?.[col]);
    if (inputs.length) return inputs[Math.min(Math.max(within, 0), inputs.length - 1)];
    row = dir === 1 ? row.nextElementSibling : row.previousElementSibling;
  }
  return undefined;
}
function horizontal(from: HTMLElement, dir: 1 | -1) {
  const tr = from.closest("tr");
  if (!tr) return undefined;
  const inputs = rowInputs(tr);
  return inputs[inputs.indexOf(from) + dir];
}
/** Sets a value the way typing would, so React's onChange runs. */
function setValue(el: HTMLElement, value: string) {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
  const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
/** dd/mm/yyyy or dd-mm-yyyy from Excel -> yyyy-mm-dd for date inputs. */
function toIsoDate(v: string) {
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v.trim());
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : v.trim();
}

export function ExcelGrid({ children, className = "" }: { children: ReactNode; className?: string }) {
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const t = e.target as HTMLElement;
    if (!t.matches(EDITABLE) || t.tagName === "SELECT" || e.altKey || e.ctrlKey || e.metaKey) return;
    const isDate = t instanceof HTMLInputElement && t.type === "date";
    let next: HTMLElement | undefined;
    if (e.key === "Enter") next = vertical(t, e.shiftKey ? -1 : 1);
    else if (isDate) return;                                     // date pickers keep their own arrow keys
    else if (e.key === "ArrowDown") next = vertical(t, 1);
    else if (e.key === "ArrowUp") next = vertical(t, -1);
    else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      const inp = t as HTMLInputElement;
      const atEnd = inp.selectionStart === inp.value.length && inp.selectionEnd === inp.value.length;
      const atStart = inp.selectionStart === 0 && inp.selectionEnd === 0;
      const all = inp.selectionStart === 0 && inp.selectionEnd === inp.value.length;
      if (e.key === "ArrowRight" && (atEnd || all)) next = horizontal(t, 1);
      if (e.key === "ArrowLeft" && (atStart || all)) next = horizontal(t, -1);
      if (!next) return;
    } else return;
    e.preventDefault();                                          // Enter never submits the form from a grid cell
    focusCell(next);
  }

  function onPaste(e: ClipboardEvent<HTMLDivElement>) {
    const t = e.target as HTMLElement;
    if (!t.matches(EDITABLE)) return;
    const text = e.clipboardData.getData("text/plain").replace(/\r/g, "").replace(/\n$/, "");
    if (!text.includes("\t") && !text.includes("\n")) return;   // a single value pastes normally
    e.preventDefault();
    const rows = text.split("\n").map((l) => l.split("\t"));
    let rowStart: HTMLElement | undefined = t;
    for (const values of rows) {
      if (!rowStart) break;
      let cell: HTMLElement | undefined = rowStart;
      for (const v of values) {
        if (!cell) break;
        setValue(cell, cell instanceof HTMLInputElement && cell.type === "date" ? toIsoDate(v) : v.trim());
        cell = horizontal(cell, 1);
      }
      rowStart = vertical(rowStart, 1);
    }
  }

  return (
    <div className={`xl-grid overflow-x-auto rounded-lg border border-slate-300 bg-white ${className}`} onKeyDown={onKeyDown} onPaste={onPaste}
      onFocus={(e) => { const t = e.target; if (t instanceof HTMLInputElement && t.matches(EDITABLE) && t.type !== "date") t.select(); }}>
      {children}
    </div>
  );
}
