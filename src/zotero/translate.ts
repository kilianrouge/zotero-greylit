// Reuse Zotero's own translators (DOI/ISBN search, site translators) without
// saving: results come back as JSON and go through the merge step.

import type { DocData, Line } from "../core/types";
import { Z, log } from "./env";

export interface Translated {
  json: any;
  translatorName: string;
  /** true for catalogue lookups that may not know the document type (ISBN) */
  weak?: boolean;
}

export async function translateIdentifier(identifier: Record<string, string>): Promise<Translated | null> {
  const Zotero = Z();
  const translate = new Zotero.Translate.Search();
  translate.setIdentifier(identifier);
  const translators = await translate.getTranslators();
  if (!translators.length) return null;
  translate.setTranslator(translators);
  translate.setHandler("select", (_t: any, items: any, cb: any) => {
    for (const k in items) return cb({ [k]: items[k] });
  });
  try {
    const items = await translate.translate({ libraryID: false, saveAttachments: false });
    if (!items?.length) return null;
    const key = Object.keys(identifier)[0];
    return { json: items[0], translatorName: `search:${key}`, weak: key === "ISBN" };
  } catch (e) {
    log(`Identifier lookup failed for ${JSON.stringify(identifier)}: ${e}`);
    return null;
  }
}

export interface WebResult {
  translated: Translated | null;
  doc: Document | null;
  finalURL: string;
}

/** Fetch a page and run the best web translator on it. */
export async function translateURL(url: string): Promise<WebResult> {
  const Zotero = Z();
  let out: WebResult = { translated: null, doc: null, finalURL: url };
  try {
    await Zotero.HTTP.processDocuments([url], async (doc: Document, finalURL: string) => {
      out.doc = doc;
      out.finalURL = finalURL || url;
      const translate = new Zotero.Translate.Web();
      translate.setDocument(doc);
      const translators = await translate.getTranslators();
      for (const t of translators.slice(0, 3)) {
        try {
          translate.setTranslator(t);
          translate.setHandler("select", (_t: any, items: any, cb: any) => {
            for (const k in items) return cb({ [k]: items[k] });
          });
          const items = await translate.translate({ libraryID: false, saveAttachments: false });
          if (items?.length) {
            out.translated = { json: items[0], translatorName: t.label };
            return;
          }
        } catch (e) {
          log(`Translator ${t.label} failed on ${url}: ${e}`);
        }
      }
    });
  } catch (e) {
    log(`Could not load ${url}: ${e}`);
  }
  return out;
}

/** Find a PDF link on a landing page (citation_pdf_url or the most likely <a href=...pdf>). */
export function findPDFLink(doc: Document, baseURL: string): string | undefined {
  const meta = doc.querySelector('meta[name="citation_pdf_url"]')?.getAttribute("content");
  if (meta) return new URL(meta, baseURL).href;
  const links = Array.from(doc.querySelectorAll("a[href]")) as HTMLAnchorElement[];
  const scored = links
    .map((a) => {
      const href = a.getAttribute("href") || "";
      const text = (a.textContent || "").toLowerCase();
      let s = 0;
      if (/\.pdf(\?|#|$)/i.test(href)) s += 3;
      if (/t[ée]l[ée]charger|download|rapport|report|pdf/.test(text)) s += 2;
      if (/synth[eè]se|summary|annexe|résumé/.test(text)) s -= 1;
      return { href, s };
    })
    .filter((x) => x.s >= 3)
    .sort((a, b) => b.s - a.s);
  if (!scored.length) return undefined;
  try {
    return new URL(scored[0].href, baseURL).href;
  } catch {
    return undefined;
  }
}

/** Turn an HTML page into DocData so the LLM step can read it like a PDF. */
export function docFromHTML(doc: Document, url: string): DocData {
  const info: Record<string, string> = {};
  const metaNames = ["description", "author", "dc.title", "dc.creator", "dc.publisher", "dc.date", "og:title", "og:site_name", "article:published_time", "article:author", "citation_title", "citation_publisher", "citation_date"];
  for (const n of metaNames) {
    const v = doc.querySelector(`meta[name="${n}"], meta[property="${n}"]`)?.getAttribute("content");
    if (v) info[n] = v;
  }
  info.Title = doc.title || "";
  info.URL = url;
  const root = (doc.querySelector("article, main, [role=main]") || doc.body) as HTMLElement | null;
  const raw = (root?.textContent || "").replace(/\n\s*\n+/g, "\n").trim();
  const lines: Line[] = [];
  const h1 = doc.querySelector("h1")?.textContent?.trim();
  if (h1) lines.push({ text: h1, yTop: 0, yBottom: 20, x0: 0, x1: 500, size: 24, bold: true });
  let y = 30;
  for (const t of raw.split("\n").map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean)) {
    lines.push({ text: t, yTop: y, yBottom: y + 10, x0: 0, x1: 500, size: 10, bold: false });
    y += 12;
    if (y > 12 * 400) break;
  }
  return { info, totalPages: 1, pages: [{ width: 600, height: 1e6, lines }], tailText: "", fileName: url };
}
