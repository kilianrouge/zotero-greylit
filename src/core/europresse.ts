// Europresse ("Documents sauvegardés") exports: cover page, summary, then one
// or more articles. Each article's first page carries a sidebar with the
// source name, date, word count and a "news·YYYYMMDD·CODE·…" id; the article
// ends with "Cet article est paru dans <source> <url>".

import { parseDate } from "./dates";
import { newsNameForURL } from "./news";
import { collapse, fixNameCase } from "./text";

export interface EPLine {
  text: string;
  size?: number;
}
export interface EPPage {
  lines: EPLine[];
}

export interface EuropresseArticle {
  title: string;
  authors: { lastName: string; firstName: string }[];
  /** source as Europresse names it, e.g. "Le Monde diplomatique (site web)" */
  sourceName?: string;
  publicationTitle?: string;
  online: boolean;
  date?: string;
  pages?: string;
  section?: string;
  words?: number;
  url?: string;
  europresseID?: string;
  /** 1-based page of the PDF where the article starts */
  startPage: number;
  abstract?: string;
}

const BOILERPLATE = [
  /^Documents sauvegardés( par .*)?$/i,
  /^Ce document est réservé à l'usage exclusif/i,
  /^peut faire l'objet d'aucune autre utilisation/i,
  /^auprès de tiers/i,
  /CEDROM-SNi/i,
  /^Tous droits réservés/i,
  /^\d{1,3}$/,
  /^Sommaire$/i,
  /^Le présent document est protégé/i,
  /^et conventions internationales/i,
  /^d'auteur et son utilisation/i,
  /^lois et conventions\.?$/i,
  /^©/,
  /^éservés\.?$/,
  /^[A-Za-z0-9+/]{30,}$/, // signature hashes
];

const SIDEBAR_START = /^(news·|Nom de la source|Type de source|Périodicité|Couverture géographique|Provenance)/;

export function isEuropresse(text: string): boolean {
  return /news·\d{8}·|Service fourni par CEDROM-SNi|Documents sauvegardés par/i.test(text);
}

function clean(l: string) {
  return collapse(l.replace(/[’]/g, "'"));
}

function isBoiler(l: string) {
  return BOILERPLATE.some((r) => r.test(l));
}

const NAME = "[A-ZÉÈÀÂÎÔÛÇ][\\p{L}'’.-]+";
const AUTHOR_LINE = new RegExp(`^(?:Par\\s+|par\\s+)?(${NAME}(?:\\s+${NAME}){1,3})(?:\\s*(?:,|et|and|&)\\s*(${NAME}(?:\\s+${NAME}){1,3}))*\\.?$`, "u");

export function splitPerson(full: string): { lastName: string; firstName: string } {
  const parts = full.trim().split(/\s+/);
  const caps = (w: string) => w.length > 1 && w === w.toUpperCase() && /\p{L}/u.test(w);
  // "LEMOINE Benjamin", "TAMOKOUE KAMGA Paul-Hervé": leading all-caps run is the family name
  let k = 0;
  while (k < parts.length && caps(parts[k])) k++;
  if (k > 0 && k < parts.length) return { lastName: fixNameCase(parts.slice(0, k).join(" ")), firstName: parts.slice(k).join(" ") };
  // "Jean-Michel BEZAT": trailing all-caps run
  let j = parts.length;
  while (j > 0 && caps(parts[j - 1])) j--;
  if (j > 0 && j < parts.length) return { lastName: fixNameCase(parts.slice(j).join(" ")), firstName: parts.slice(0, j).join(" ") };
  // "Benjamin Lemoine"
  return { lastName: fixNameCase(parts.slice(-1)[0]), firstName: parts.slice(0, -1).join(" ") };
}

export function parseAuthors(line: string): { lastName: string; firstName: string }[] {
  return line
    .replace(/^par\s+/i, "")
    .replace(/\.$/, "")
    .split(/\s*(?:,|\bet\b|\band\b|&)\s*/)
    .map((s) => s.trim())
    .filter((s) => s.split(/\s+/).length >= 2)
    .map(splitPerson);
}

function looksLikeAuthor(l: string): boolean {
  if (l.length > 70 || /[:;?!«»"]/.test(l)) return false;
  if (/^(le|la|les|un|une|des|du|de|pour|quand|comment|pourquoi|tout|la)\b/i.test(l)) return false;
  return AUTHOR_LINE.test(l);
}

/** Text of the whole export with page breaks (\f) -> pages of plain lines. */
export function pagesFromText(text: string): EPPage[] {
  return text.split("\f").map((p) => ({ lines: p.split("\n").map((t) => ({ text: t })) }));
}

export function parseEuropresse(pages: EPPage[]): EuropresseArticle[] {
  const starts: number[] = [];
  pages.forEach((p, i) => {
    if (p.lines.some((l) => /news·\d{8}·/.test(l.text) || /^Nom de la source/.test(l.text.trim()))) starts.push(i);
  });
  const articles: EuropresseArticle[] = [];
  starts.forEach((start, k) => {
    const end = k + 1 < starts.length ? starts[k + 1] : pages.length;
    const block = pages.slice(start, end);
    const first = block[0].lines.map((l) => ({ ...l, text: clean(l.text) })).filter((l) => l.text);
    const allText = block.map((p) => p.lines.map((l) => l.text).join("\n")).join("\n");

    // ---- sidebar
    const flat = first.map((l) => l.text);
    const idLine = allText.match(/news·(\d{8})·([A-Z0-9]+)·[^\s]*/);
    const art: EuropresseArticle = { title: "", authors: [], online: false, startPage: start + 1 };
    if (idLine) {
      art.europresseID = idLine[0].replace(/\s+/g, "");
      art.date = `${idLine[1].slice(0, 4)}-${idLine[1].slice(4, 6)}-${idLine[1].slice(6, 8)}`;
    }
    const nomIdx = flat.findIndex((l) => /^Nom de la source/.test(l));
    if (nomIdx >= 0) {
      const rest = flat[nomIdx].replace(/^Nom de la source\s*/, "");
      const parts = [rest];
      for (let i = nomIdx + 1; i < flat.length && !/^Type de source/.test(flat[i]); i++) parts.push(flat[i]);
      art.sourceName = collapse(parts.join(" "));
    }
    const words = allText.match(/•\s*(\d[\d\s]*)\s*mots/);
    if (words) art.words = parseInt(words[1].replace(/\s/g, ""), 10);
    const pageM = allText.match(/\bp\.\s*(\d+(?:-\d+)?)\b/);
    if (pageM) art.pages = pageM[1];
    if (/Presse Web|\(site web\)/i.test(allText)) art.online = true;
    if (!art.date) {
      const wd = flat.find((l) => /^(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\s+\d/i.test(l));
      if (wd) art.date = parseDate(wd) ?? undefined;
    }

    // ---- url ("Cet article est paru dans X <url split over lines>")
    const paru = allText.search(/Cet article est paru dans/);
    if (paru >= 0) {
      let tail = allText.slice(paru).replace(/^Cet article est paru dans/, "");
      const stop = tail.search(/Documents sauvegardés|Ce document est réservé/);
      if (stop >= 0) tail = tail.slice(0, stop);
      const h = tail.indexOf("http");
      if (h >= 0) {
        // URLs are wrapped over several lines: re-join the continuation tokens only
        const tokens = tail.slice(h).split(/\s+/).filter(Boolean);
        let url = tokens[0];
        for (const t of tokens.slice(1)) {
          if (!/^[\w\-./%?=&#~:+]+$/.test(t)) break;
          if (!(t.includes("/") || /[-_=/]$/.test(url))) break;
          url += t;
        }
        art.url = url.replace(/[.,;]+$/, "");
        if (!art.sourceName) art.sourceName = collapse(tail.slice(0, h));
      } else if (!art.sourceName) art.sourceName = collapse(tail);
    }

    // ---- publication title
    if (art.sourceName) {
      art.publicationTitle = art.sourceName.replace(/\s*\((site web|web site|blog)\)\s*$/i, "").trim();
      const fromUrl = art.url ? newsNameForURL(art.url) : undefined;
      if (fromUrl && fromUrl.toLowerCase() === art.publicationTitle.toLowerCase()) art.publicationTitle = fromUrl;
    } else if (art.url) art.publicationTitle = newsNameForURL(art.url);

    // ---- title and authors: top of the first page, before the sidebar and body
    const content = first.filter((l) => !isBoiler(l.text));
    const sideIdx = content.findIndex((l) => SIDEBAR_START.test(l.text));
    const head = (sideIdx >= 0 ? content.slice(0, sideIdx) : content).slice(0, 12);
    const sized = head.filter((l) => l.size);
    let titleLines: string[] = [];
    let i = 0;
    if (sized.length >= 3) {
      // big text that is not a drop cap ("1." at 54pt)
      const sizes = head.map((l) => l.size ?? 0).sort((a, b) => a - b);
      const body = sizes[Math.floor(sizes.length / 2)];
      const isTitle = (l: EPLine) => (l.size ?? 0) >= body * 1.3 && l.text.replace(/[\d.\s]/g, "").length >= 3;
      while (i < head.length && !isTitle(head[i])) i++;
      while (i < head.length && isTitle(head[i])) titleLines.push(head[i++].text);
    }
    if (!titleLines.length) {
      i = 0;
      while (i < head.length && titleLines.length < 4 && !looksLikeAuthor(head[i].text)) {
        titleLines.push(head[i].text);
        i++;
        // a long line ending a sentence is body text, not title
        if (titleLines.join(" ").length > 140) break;
      }
      if (i >= head.length || !looksLikeAuthor(head[i]?.text ?? "")) titleLines = titleLines.slice(0, 1);
      else {
        // keep only the lines just before the author line (drop rubric lines)
      }
    }
    art.title = collapse(titleLines.join(" "));
    const afterTitle = head.slice(head.findIndex((l) => l.text === titleLines[titleLines.length - 1]) + 1);
    const authorLine = afterTitle.slice(0, 2).find((l) => looksLikeAuthor(l.text));
    if (authorLine) art.authors = parseAuthors(authorLine.text);
    articles.push(art);
  });
  return articles;
}
