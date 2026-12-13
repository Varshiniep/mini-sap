import "server-only";
import { deflateSync } from "node:zlib";

/**
 * A small PDF writer for the portal's reports (no extra packages): A4 pages, Helvetica,
 * headings, text, label/value grids and tables with wrapped cells, cell colours, a
 * repeated table header on every page, and "Page x of y" footers.
 */

export type RGB = [number, number, number];
export type Cell = string | number | null | undefined | { text: string | number | null | undefined; fill?: RGB; color?: RGB; bold?: boolean; align?: Align };
export type Column = { label: string; width: number; align?: Align };
type Align = "left" | "right" | "center";

export const PDF_COLOURS: Record<string, RGB> = {
  RED: [0.86, 0.15, 0.15], ORANGE: [0.98, 0.45, 0.09], YELLOW: [0.99, 0.83, 0.3], GREEN: [0.06, 0.73, 0.51],
  LIGHT_RED: [1, 0.89, 0.89], LIGHT_AMBER: [1, 0.97, 0.86], LIGHT_GREEN: [0.92, 0.98, 0.94], LIGHT_GREY: [0.95, 0.96, 0.97],
  HEAD: [0.93, 0.94, 0.96], BRAND: [0.12, 0.23, 0.47], WHITE: [1, 1, 1], TEXT: [0.12, 0.16, 0.22], MUTED: [0.4, 0.45, 0.52],
};

// Helvetica glyph widths (1/1000 em) for characters 32..126.
const W = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];

const clean = (s: string) => s
  .replace(/[→⇒]/g, "->").replace(/[–—]/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/✓/g, "Yes").replace(/✗/g, "No")
  .replace(/₹/g, "Rs ").replace(/…/g, "...").replace(/ /g, " ").replace(/[^\x20-\x7e\xa0-\xff\n]/g, "?");
const textWidth = (s: string, size: number, bold = false) => {
  let w = 0;
  for (const ch of s) { const c = ch.charCodeAt(0); w += c >= 32 && c <= 126 ? W[c - 32] : 556; }
  return (w * size * (bold ? 1.06 : 1)) / 1000;
};
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
const f = (v: number) => (Math.round(v * 100) / 100).toString();
const rgb = (c: RGB) => c.map(f).join(" ");

function wrap(text: string, width: number, size: number, bold = false): string[] {
  const out: string[] = [];
  for (const para of clean(text).split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const tryLine = line ? `${line} ${word}` : word;
      if (textWidth(tryLine, size, bold) <= width) { line = tryLine; continue; }
      if (line) out.push(line);
      let w = word;
      while (textWidth(w, size, bold) > width && w.length > 1) {
        let k = w.length - 1;
        while (k > 1 && textWidth(w.slice(0, k), size, bold) > width) k--;
        out.push(w.slice(0, k)); w = w.slice(k);
      }
      line = w;
    }
    out.push(line);
  }
  return out.length ? out : [""];
}

export class PdfDoc {
  private pages: string[][] = [];
  private ops: string[] = [];
  private y = 0;
  readonly W: number; readonly H: number;
  private readonly m = 32;
  constructor(private opts: { title: string; subtitle?: string; landscape?: boolean; footer?: string }) {
    [this.W, this.H] = opts.landscape === false ? [595, 842] : [842, 595];
    this.newPage(true);
  }
  get contentWidth() { return this.W - 2 * this.m; }

  private newPage(first = false) {
    this.ops = []; this.pages.push(this.ops);
    this.y = this.H - this.m;
    if (first) {
      this.write(this.opts.title, this.m, this.y - 14, 15, true, PDF_COLOURS.BRAND);
      this.y -= 22;
      if (this.opts.subtitle) for (const l of wrap(this.opts.subtitle, this.contentWidth, 9)) { this.write(l, this.m, this.y - 10, 9, false, PDF_COLOURS.MUTED); this.y -= 12; }
      this.y -= 4;
      this.line(this.m, this.y, this.W - this.m, this.y, PDF_COLOURS.BRAND, 1);
      this.y -= 10;
    } else {
      this.write(clean(this.opts.title), this.m, this.y - 9, 8, true, PDF_COLOURS.MUTED);
      this.y -= 16;
    }
  }
  private ensure(h: number) { if (this.y - h < this.m + 18) { this.newPage(); return true; } return false; }
  private write(s: string, x: number, y: number, size: number, bold = false, color: RGB = PDF_COLOURS.TEXT) {
    this.ops.push(`BT ${rgb(color)} rg /${bold ? "F2" : "F1"} ${f(size)} Tf ${f(x)} ${f(y)} Td (${esc(clean(s))}) Tj ET`);
  }
  private rect(x: number, y: number, w: number, h: number, fill?: RGB, stroke?: RGB) {
    if (fill) this.ops.push(`${rgb(fill)} rg ${f(x)} ${f(y)} ${f(w)} ${f(h)} re f`);
    if (stroke) this.ops.push(`0.5 w ${rgb(stroke)} RG ${f(x)} ${f(y)} ${f(w)} ${f(h)} re S`);
  }
  private line(x1: number, y1: number, x2: number, y2: number, c: RGB, w = 0.5) {
    this.ops.push(`${f(w)} w ${rgb(c)} RG ${f(x1)} ${f(y1)} m ${f(x2)} ${f(y2)} l S`);
  }

  heading(text: string) {
    this.ensure(110); // keep a heading with the start of what follows
    this.y -= 6;
    this.write(text, this.m, this.y - 11, 11.5, true, PDF_COLOURS.BRAND);
    this.y -= 18;
  }
  text(text: string, opts: { size?: number; bold?: boolean; color?: RGB } = {}) {
    const size = opts.size ?? 9;
    for (const l of wrap(text, this.contentWidth, size, opts.bold)) {
      this.ensure(size + 3);
      this.write(l, this.m, this.y - size, size, opts.bold, opts.color);
      this.y -= size + 3;
    }
    this.y -= 3;
  }
  /** Label / value boxes, `cols` per row (KPI tiles). */
  kv(items: [string, string | number][], cols = 6, fills?: (RGB | undefined)[]) {
    const gap = 6, w = (this.contentWidth - gap * (cols - 1)) / cols, h = 34;
    for (let i = 0; i < items.length; i += cols) {
      this.ensure(h + gap);
      items.slice(i, i + cols).forEach(([label, value], j) => {
        const x = this.m + j * (w + gap);
        this.rect(x, this.y - h, w, h, fills?.[i + j] ?? PDF_COLOURS.LIGHT_GREY, PDF_COLOURS.HEAD);
        this.write(wrap(label.toUpperCase(), w - 8, 6.5)[0], x + 4, this.y - 10, 6.5, true, PDF_COLOURS.MUTED);
        this.write(wrap(String(value), w - 8, 12, true)[0], x + 4, this.y - 27, 12, true);
      });
      this.y -= h + gap;
    }
    this.y -= 2;
  }
  /** A table; column widths are relative weights. Long cells wrap; the header repeats on each page. */
  table(columns: Column[], rows: Cell[][], opts: { size?: number; headFill?: RGB } = {}) {
    const size = opts.size ?? 7.5, lh = size + 2, pad = 3;
    const total = columns.reduce((a, c) => a + c.width, 0);
    const ws = columns.map((c) => (c.width / total) * this.contentWidth);
    const xs = ws.map((_, i) => this.m + ws.slice(0, i).reduce((a, b) => a + b, 0));
    const measure = (cells: Cell[], head: boolean) => {
      const norm = cells.map((c) => (c !== null && typeof c === "object" ? c : { text: c }));
      const lines = norm.map((c, i) => wrap(c.text === null || c.text === undefined ? "" : String(c.text), ws[i] - 2 * pad, size, head || c.bold));
      return { norm, lines, h: Math.max(...lines.map((l) => l.length)) * lh + 2 * pad - 1 };
    };
    const headCells = columns.map((c) => c.label);
    const drawRow = (cells: Cell[], head: boolean) => {
      const { norm, lines, h } = measure(cells, head);
      if (this.ensure(h) && !head) drawRow(headCells, true);
      norm.forEach((c, i) => {
        this.rect(xs[i], this.y - h, ws[i], h, head ? (opts.headFill ?? PDF_COLOURS.HEAD) : c.fill, [0.75, 0.78, 0.82]);
        const align = c.align ?? (head ? "left" : columns[i].align ?? "left");
        lines[i].forEach((l, k) => {
          const tw = textWidth(l, size, head || c.bold);
          const x = align === "right" ? xs[i] + ws[i] - pad - tw : align === "center" ? xs[i] + (ws[i] - tw) / 2 : xs[i] + pad;
          this.write(l, x, this.y - pad - (k + 1) * lh + 2, size, head || !!c.bold, c.color);
        });
      });
      this.y -= h;
    };
    // Keep the header with the first row.
    this.ensure(measure(headCells, true).h + (rows.length ? measure(rows[0], false).h : 0));
    drawRow(headCells, true);
    for (const r of rows) drawRow(r, false);
    this.y -= 8;
  }
  /** Empty sign-off grid (Prepared / Checked / SDH-DH). */
  signoff(heads: string[], rowsLabels: string[]) {
    const cols = [{ label: "", width: 1 }, ...heads.map((h) => ({ label: h, width: 2 }))];
    this.ensure(70);
    this.table(cols, rowsLabels.map((r) => [{ text: `${r}\n `, bold: true }, ...heads.map(() => "")]), { size: 9 });
  }

  toBuffer(): Buffer {
    const n = this.pages.length;
    const stamp = this.opts.footer ?? "";
    this.pages.forEach((ops, i) => {
      ops.push(`BT ${rgb(PDF_COLOURS.MUTED)} rg /F1 7 Tf ${f(this.m)} ${f(this.m - 14)} Td (${esc(clean(stamp))}) Tj ET`);
      const label = `Page ${i + 1} of ${n}`;
      ops.push(`BT ${rgb(PDF_COLOURS.MUTED)} rg /F1 7 Tf ${f(this.W - this.m - textWidth(label, 7))} ${f(this.m - 14)} Td (${label}) Tj ET`);
    });
    const objs: Buffer[] = [];
    const add = (b: Buffer | string) => { objs.push(typeof b === "string" ? Buffer.from(b, "latin1") : b); return objs.length; };
    add("<< /Type /Catalog /Pages 2 0 R >>");
    add(""); // pages, filled below
    add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    const kids: number[] = [];
    for (const ops of this.pages) {
      const data = deflateSync(Buffer.from(ops.join("\n"), "latin1"));
      const c = add(Buffer.concat([Buffer.from(`<< /Length ${data.length} /Filter /FlateDecode >>\nstream\n`, "latin1"), data, Buffer.from("\nendstream", "latin1")]));
      kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.W} ${this.H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${c} 0 R >>`));
    }
    objs[1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`, "latin1");
    const parts: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
    const offsets: number[] = [];
    let pos = parts[0].length;
    objs.forEach((o, i) => {
      const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, "latin1"), o, Buffer.from("\nendobj\n", "latin1")]);
      offsets.push(pos); parts.push(b); pos += b.length;
    });
    const xref = [`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)].join("");
    parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info << /Title (${esc(clean(this.opts.title))}) /Producer (HMIL Mini-SAP) >> >>\nstartxref\n${pos}\n%%EOF\n`, "latin1"));
    return Buffer.concat(parts);
  }
}

export function pdfResponse(buf: Buffer, fileName: string) {
  return new Response(new Uint8Array(buf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${fileName.replace(/[^\w.-]/g, "_")}"`, "Cache-Control": "no-store" },
  });
}
