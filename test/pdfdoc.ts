// Test helper: emulate Zotero.PDFWorker.getRecognizerData with pdfjs-dist.
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { readFileSync } from "node:fs";
import { fromRecognizerData } from "../src/core/docdata";
import type { DocData } from "../src/core/types";

export async function recognizerData(path: string) {
  const pdf = await getDocument({ data: new Uint8Array(readFileSync(path)), useSystemFonts: false }).promise;
  const meta = await pdf.getMetadata();
  const info: Record<string, string> = {};
  for (const [k, v] of Object.entries(meta.info as any)) if (typeof v === "string") info[k] = v;
  const pages: any[] = [];
  let allText: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const [, , w, h] = page.view;
    const tc = await page.getTextContent();
    // lines in content-stream order (as pdf.js / Zotero's worker read them): new line when y changes
    const lines: any[] = [];
    let cur: any[] = [];
    let prevY: number | null = null;
    let prevX1 = 0;
    for (const it of tc.items as any[]) {
      if (!it.str?.trim()) {
        if (it.hasEOL && cur.length) { lines.push([cur]); cur = []; prevY = null; }
        continue;
      }
      const y = it.transform[5];
      const size = it.height || Math.hypot(it.transform[2], it.transform[3]);
      if (prevY !== null && (Math.abs(y - prevY) > 2 || it.transform[4] < prevX1 - 5)) { lines.push([cur]); cur = []; }
      const words = it.str.split(/\s+/).filter(Boolean);
      let x = it.transform[4];
      const cw = it.width / Math.max(1, it.str.length);
      for (const wd of words) {
        const x1 = x + cw * wd.length;
        cur.push([x, h - y - size, x1, h - y, size, 1, h - y, 0, 0, /Bold/.test(it.fontName) ? 1 : 0, 0, 0, 0, wd]);
        x = x1 + cw;
      }
      prevY = y; prevX1 = x;
      if (it.hasEOL) { lines.push([cur]); cur = []; prevY = null; }
    }
    if (cur.length) lines.push([cur]);
    allText.push(lines.map((l: any) => l[0].map((w: any) => w[13]).join(" ")).join("\n"));
    if (i <= 5) pages.push([w, h, [[[[0, 0, 0, 0, lines]]]]]);
  }
  return { data: { metadata: info, totalPages: pdf.numPages, pages }, allText };
}

export async function pdfDoc(path: string): Promise<DocData> {
  const { data, allText } = await recognizerData(path);
  const tail = data.totalPages > data.pages.length ? allText.slice(-3).join("\n") : "";
  return fromRecognizerData(data, tail, path.split("/").pop());
}

/** Plain text -> DocData (one page per \f), for text-only fixtures. */
export function textDoc(text: string, info: Record<string, string> = {}): DocData {
  const pages = text.split("\f").map((t) => ({
    width: 595, height: 100000,
    lines: t.split("\n").filter((l) => l.trim()).map((l, i) => ({ text: l.trim(), yTop: 100 + i * 12, yBottom: 110 + i * 12, x0: 50, x1: 500, size: 10, bold: false })),
  }));
  return { info, totalPages: pages.length, pages, tailText: "" };
}
