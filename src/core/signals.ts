// Cheap deterministic signals extracted from a PDF before any network call.

import type { DocData, PrintMargins, Signals } from "./types";
import { bodySize, fullText, marginLines } from "./docdata";
import { parseDate } from "./dates";
import { findIdentifiers } from "./identifiers";
import { NEWS_SITES, newsNameForURL } from "./news";
import { ORG_WORDS, collapse, fixOrgCase, stripAccents } from "./text";
import { splitPerson } from "./europresse";

const URL_RE = /\bhttps?:\/\/[^\s"<>]+/g;

export function detectBrowser(info: Record<string, string>): PrintMargins["browser"] | undefined {
  const creator = info.Creator ?? "";
  const producer = info.Producer ?? "";
  if (/Edg\//.test(creator)) return "edge";
  if (/Chrome\//.test(creator) || /^Skia\/PDF/i.test(producer)) return "chrome";
  if (/Firefox|Gecko/i.test(creator) || /cairo/i.test(producer)) return "firefox";
  if (/Safari/i.test(creator) || (/Quartz PDFContext/i.test(producer) && /Safari|WebKit/i.test(creator))) return "safari";
  return undefined;
}

function cleanURL(u: string): { url: string; truncated: boolean } {
  let url = u.replace(/[),.;]+$/, "");
  const truncated = /(…|\.\.\.)$/.test(url);
  url = url.replace(/(…|\.\.\.)$/, "");
  return { url, truncated };
}

/** Browser "Print to PDF" puts URL, date, title and page counter in the margins. */
export function readPrintMargins(doc: DocData): PrintMargins {
  const res: PrintMargins = {};
  const urlCounts = new Map<string, number>();
  const dateCounts = new Map<string, number>();
  const titleCounts = new Map<string, number>();
  for (const page of doc.pages) {
    const { header, footer } = marginLines(page);
    for (const l of [...header, ...footer]) {
      const t = l.text;
      const urls = t.match(URL_RE);
      if (urls) {
        for (const u of urls) {
          const { url } = cleanURL(u);
          urlCounts.set(url, (urlCounts.get(url) ?? 0) + 1);
        }
        continue;
      }
      // Page counter "1/5", "Page 1 of 5", "1 sur 5"
      const rest = collapse(t.replace(/(?<![\d\/.])\b(page\s*)?\d{1,4}\s*(\/|of|sur)\s*\d{1,4}\b(?![\/.]\d)/gi, ""));
      // en-US Chrome prints "12/3/26, 2:22 PM": month first
      const dayFirst = !/\d\s*[AP]M\b/i.test(rest);
      const d = /\d{1,2}[\/.]\d{1,2}[\/.]\d{2,4}|\d{4}-\d{2}-\d{2}/.test(rest) ? parseDate(rest, dayFirst) : null;
      if (d) {
        dateCounts.set(d, (dateCounts.get(d) ?? 0) + 1);
        const leftover = collapse(rest.replace(/\d{1,2}[\/.]\d{1,2}[\/.]\d{2,4}(,?\s*\d{1,2}:\d{2}(\s*[AP]M)?)?|\d{4}-\d{2}-\d{2}/i, ""));
        if (leftover.length > 8) titleCounts.set(leftover, (titleCounts.get(leftover) ?? 0) + 1);
      } else if (rest.length > 8 && !/^\d+$/.test(rest)) {
        titleCounts.set(rest, (titleCounts.get(rest) ?? 0) + 1);
      }
    }
  }
  const minRepeat = doc.pages.length > 1 ? 2 : 1;
  const best = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])[0];
  const u = best(urlCounts);
  if (u && u[1] >= minRepeat) res.url = u[0];
  const d = best(dateCounts);
  if (d && d[1] >= minRepeat) res.accessDate = d[0];
  const t = best(titleCounts);
  if (t && t[1] >= minRepeat) res.headerTitle = t[0];
  res.browser = detectBrowser(doc.info);
  return res;
}

export function titleCandidate(doc: DocData): Signals["titleCandidate"] {
  const body = bodySize(doc);
  for (let pi = 0; pi < Math.min(2, doc.pages.length); pi++) {
    const p = doc.pages[pi];
    const { header, footer } = marginLines(p);
    const margins = new Set([...header, ...footer]);
    const lines = p.lines.filter((l) => !margins.has(l) && l.text.length > 2);
    if (!lines.length) continue;
    const maxSize = Math.max(...lines.map((l) => l.size));
    if (maxSize < body * 1.3) continue;
    // take the contiguous block of lines whose size is close to the max
    const idx = lines.findIndex((l) => l.size >= maxSize * 0.85);
    const block = [lines[idx]];
    for (let i = idx + 1; i < lines.length; i++) {
      const l = lines[i];
      if (l.size >= maxSize * 0.85 && l.yTop - block[block.length - 1].yBottom < l.size * 1.2) block.push(l);
      else break;
    }
    const value = collapse(block.map((l) => l.text).join(" "));
    if (value.length >= 4) return { value, page: pi + 1 };
  }
  return undefined;
}

const FR_WORDS = /\b(le|la|les|des|du|une|et|est|dans|pour|sur|par|avec|qui|que|pas|au|aux|ce|cette|sont)\b/g;
const EN_WORDS = /\b(the|of|and|to|in|is|for|on|with|that|by|this|are|from|as|be|an|which)\b/g;
const DE_WORDS = /\b(der|die|das|und|ist|nicht|mit|für|auf|von|zu|den|im)\b/g;

export function detectLanguage(text: string): string | undefined {
  const t = stripAccents(text.toLowerCase()).slice(0, 20000);
  const fr = (t.match(FR_WORDS) ?? []).length;
  const en = (t.match(EN_WORDS) ?? []).length;
  const de = (t.match(DE_WORDS) ?? []).length;
  const max = Math.max(fr, en, de);
  if (max < 15) return undefined;
  if (max === fr) return "fr";
  if (max === en) return "en";
  return "de";
}

const MASTHEADS: Record<string, string> = Object.fromEntries(
  Object.values(NEWS_SITES).map((n) => [n.toLowerCase(), n]),
);

export function detectNews(doc: DocData, text: string, margins: PrintMargins, urls: string[]): Signals["newsSource"] {
  if (/europresse|news·\d{8}·|Ce document est réservé à l'usage exclusif|Le présent document est protégé par les lois/i.test(text)) {
    const cp = text.match(/©\s*(?:\d{4}\s+)?([^.\n]{2,60}?)\.?\s*Tous droits réservés/i);
    return { kind: "europresse", publication: cp ? collapse(cp[1]) : undefined };
  }
  // Newspaper page PDFs (e.g. Europresse "PDF de la page"): masthead + full weekday date at the top
  const firstLines = (doc.pages[0]?.lines ?? []).slice(0, 15).map((l) => l.text.trim());
  const masthead = firstLines.find((l) => /^(?:\d+\s*\|\s*)?0123(?:\s*\|\s*\d+)?$/.test(l)) ? "Le Monde" : firstLines.map((l) => MASTHEADS[l.toLowerCase()]).find(Boolean);
  const weekdayDate = firstLines.some((l) => /^(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\s+\d{1,2}(er)?\s+\p{L}+\s+\d{4}$/iu.test(l));
  if (masthead && (weekdayDate || masthead === "Le Monde")) return { kind: "site-export", publication: masthead };

  const candidates = [margins.url, ...urls].filter(Boolean) as string[];
  for (const u of candidates) {
    const pub = newsNameForURL(u);
    if (pub && /\/\d{4}\/|\/article|\/journal\/|\d{6,}|[a-z]+-[a-z]+-[a-z]+/.test(u)) {
      return { kind: "site-export", publication: pub, url: u };
    }
  }
  return undefined;
}

/** "RABIER Louise;TACONET Nicolas" -> persons. Ignores tool names and single words. */
export function parseInfoAuthors(author: string | undefined): Signals["infoAuthors"] {
  if (!author) return [];
  const parts = author.split(/\s*[;\n]\s*|\s*,\s*(?=[A-ZÉ][A-ZÉ]+\s)/).map((s) => s.trim()).filter(Boolean);
  return parts
    .filter((p) => p.split(/\s+/).length >= 2 && p.length < 60 && !/\d|microsoft|adobe|user|admin|utilisateur|@/i.test(p))
    .map(splitPerson);
}

export function coverDate(doc: DocData): Signals["coverDate"] {
  const p = doc.pages[0];
  if (!p) return undefined;
  const { header, footer } = marginLines(p);
  const m = new Set([...header, ...footer]);
  for (const l of p.lines) {
    if (m.has(l) || l.text.length > 32) continue;
    // the line must be (almost) only a date: "Décembre 2026", "Mai 2014", "12 mars 2024"
    if (!/^[\p{L}\d\s.,/-]+$/u.test(l.text) || !/\d{2}/.test(l.text)) continue;
    const d = parseDate(l.text);
    if (d && d.length >= 7 && l.text.replace(/[\d\s./-]/g, "").length <= 12) return { value: d, evidence: l.text };
  }
  return undefined;
}

/**
 * Organisation names on the cover page. Short consecutive lines are joined first
 * ("Direction générale" + "du Trésor"); the title block and sentences are ignored.
 */
export function coverOrgs(doc: DocData, title?: string): Signals["coverOrgs"] {
  const p = doc.pages[0];
  if (!p) return [];
  // cover logos and directorate names often sit in the top margin band: keep them,
  // only drop browser-print furniture (URLs, page counters, print dates)
  const isCover = p.lines.length <= 30;
  const lines = p.lines.filter((l) => !/https?:\/\/|^\d+\s*\/\s*\d+$|\d{1,2}[\/.]\d{1,2}[\/.]\d{2,4}/.test(l.text) && (isCover || l.yTop < p.height * 0.35));
  const titleKey = title ? collapse(title).toLowerCase() : "";
  // group lines into blocks: same font size, vertically adjacent, short
  const blocks: { text: string; lines: typeof lines }[] = [];
  for (const l of lines) {
    const prev = blocks[blocks.length - 1];
    const last = prev?.lines[prev.lines.length - 1];
    if (last && Math.abs(last.size - l.size) < 1 && l.yTop - last.yBottom < l.size * 1.1 && Math.abs(last.x0 - l.x0) < 60 && prev.text.length < 160) {
      prev.lines.push(l);
      prev.text = collapse(prev.text + " " + l.text);
    } else blocks.push({ text: l.text, lines: [l] });
  }
  const out: Signals["coverOrgs"] = [];
  for (const b of blocks) {
    const t = b.text.replace(/\s*[|•–-]\s*$/, "").trim();
    if (t.length < 6 || t.length > 160) continue;
    if (titleKey && (titleKey.includes(t.toLowerCase()) || t.toLowerCase().includes(titleKey))) continue;
    if (/[.!?;:]$/.test(t) && !/\.$/.test(t.replace(/\b[A-Z]\.$/, ""))) continue;
    if (/\b(rapport|report|étude|note|synthèse|annexe|n°|no\.)\b/i.test(t) && !/^(minist|direction|conseil|inspection|agence|institut|banque|cour|haut)/i.test(t)) continue;
    if (!ORG_WORDS.test(t)) continue;
    // the org name starts at its org word ("Établi par le Conseil général ..." -> "Conseil général ...")
    const m = ORG_WORDS.exec(t);
    const start = m && m.index > 0 && /^(par|by|établi par|publié par|published by|réalisé par)\b/i.test(t) ? m.index : 0;
    const value = fixOrgCase(t.slice(start));
    if (!out.some((o) => o.value === value)) out.push({ value, evidence: b.text });
  }
  return out.slice(0, 4);
}

export function extractSignals(doc: DocData): Signals {
  const text = fullText(doc);
  const margins = readPrintMargins(doc);
  const urlsInText = Array.from(new Set((text.match(URL_RE) ?? []).map((u) => cleanURL(u).url)));
  const identifiers = findIdentifiers(text);
  const sig: Signals = {
    margins,
    isBrowserPrint: !!margins.url || !!detectBrowser(doc.info),
    identifiers,
    titleCandidate: titleCandidate(doc),
    newsSource: detectNews(doc, text, margins, urlsInText),
    language: detectLanguage(text),
    urlsInText,
    infoAuthors: parseInfoAuthors(doc.info.Author),
    coverDate: coverDate(doc),
    coverOrgs: [],
  };
  sig.coverOrgs = coverOrgs(doc, sig.titleCandidate?.value);
  return sig;
}

/** Europresse exports: date is encoded in the document id "news·20240312·LM·...". */
export function europresseDate(text: string): string | undefined {
  const m = text.match(/news·(\d{4})(\d{2})(\d{2})·/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : undefined;
}
