// Conversion of Zotero.PDFWorker.getRecognizerData() output into DocData,
// plus plain-text renderings used by regexes and the LLM prompt.

import type { DocData, Line, Page } from "./types";

/**
 * getRecognizerData returns { metadata, totalPages, pages } where each page is
 * [width, height, [[[[0,0,0,0, lines]]]]] and each line is [[word, word...]],
 * word = [xMin, yMin, xMax, yMax, fontSize, spaceAfter, baseline, rotation,
 *         underlined, bold, italic, colorIndex, fontIndex, text]
 * with y measured from the top of the page.
 */
export function fromRecognizerData(data: any, tailText = "", fileName?: string): DocData {
  const pages: Page[] = [];
  for (const p of data?.pages ?? []) {
    const [width, height, blocks] = p;
    const lines: Line[] = [];
    const rawLines = blocks?.[0]?.[0]?.[0]?.[4] ?? [];
    for (const rl of rawLines) {
      const words = rl?.[0] ?? [];
      if (!words.length) continue;
      let text = "";
      let sizes: number[] = [];
      let bold = 0;
      for (const w of words) {
        text += w[13] + (w[5] ? " " : "");
        sizes.push(w[4]);
        bold += w[9] ? 1 : 0;
      }
      lines.push({
        text: text.trim(),
        x0: Math.min(...words.map((w: any) => w[0])),
        x1: Math.max(...words.map((w: any) => w[2])),
        yTop: Math.min(...words.map((w: any) => w[1])),
        yBottom: Math.max(...words.map((w: any) => w[3])),
        size: median(sizes),
        bold: bold > words.length / 2,
      });
    }
    pages.push({ width, height, lines: mergeSameRow(lines) });
  }
  return {
    info: data?.metadata ?? {},
    totalPages: data?.totalPages ?? pages.length,
    pages,
    tailText,
    fileName,
  };
}

/** pdf.js sometimes splits one visual row into several "lines"; join those on the same baseline. */
function mergeSameRow(lines: Line[]): Line[] {
  const out: Line[] = [];
  for (const l of lines) {
    const prev = out[out.length - 1];
    if (
      prev &&
      Math.abs(prev.yTop - l.yTop) < 1.5 &&
      Math.abs(prev.size - l.size) < 0.6 &&
      l.x0 >= prev.x1 - 1 &&
      l.x0 - prev.x1 < 40
    ) {
      prev.text = (prev.text + " " + l.text).trim();
      prev.x1 = l.x1;
      prev.yBottom = Math.max(prev.yBottom, l.yBottom);
      continue;
    }
    out.push({ ...l });
  }
  return out;
}

export function median(a: number[]): number {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
}

/** Lines that sit in the top or bottom margin band (browser print headers/footers). */
export function marginLines(page: Page, band = 0.055): { header: Line[]; footer: Line[] } {
  const h = page.height;
  return {
    header: page.lines.filter((l) => l.yBottom <= h * band + 6),
    footer: page.lines.filter((l) => l.yTop >= h * (1 - band) - 6),
  };
}

export function pageText(page: Page, skipMargins = false): string {
  let lines = page.lines;
  if (skipMargins) {
    const { header, footer } = marginLines(page);
    const m = new Set([...header, ...footer]);
    lines = lines.filter((l) => !m.has(l));
  }
  return lines.map((l) => l.text).join("\n");
}

export function fullText(doc: DocData): string {
  return doc.pages.map((p) => pageText(p)).join("\n\n") + "\n\n" + doc.tailText;
}

/**
 * Text rendering for the LLM: headings are tagged with their font size so the
 * model can tell the title from body text.
 */
/** Typical body font size across the first pages (a cover page alone is all headings). */
export function bodySize(doc: DocData): number {
  const sizes: number[] = [];
  for (const p of doc.pages) for (const l of p.lines) for (let i = 0; i < Math.max(1, Math.round(l.text.length / 20)); i++) sizes.push(l.size);
  return median(sizes) || 10;
}

export function layoutText(doc: DocData, maxCharsPerPage = 3500, maxPages = 4): string {
  const out: string[] = [];
  const body = bodySize(doc);
  doc.pages.slice(0, maxPages).forEach((p, i) => {
    const bodySize = body;
    const rows = p.lines.map((l) => {
      const big = l.size >= bodySize * 1.25;
      const tag = big ? `[${Math.round(l.size)}pt${l.bold ? " bold" : ""}] ` : l.bold ? "[bold] " : "";
      return tag + l.text;
    });
    let t = rows.join("\n");
    if (t.length > maxCharsPerPage) t = t.slice(0, maxCharsPerPage) + "\n[…]";
    out.push(`=== Page ${i + 1} ===\n${t}`);
  });
  return out.join("\n\n");
}
