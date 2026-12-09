// Deterministic identifier extraction (DOI, ISBN, ISSN, HAL, arXiv, NOR, ELI)
// and French institutional series numbers.

import type { Identifiers } from "./types";
import { collapse } from "./text";

export function cleanDOI(raw: string): string | undefined {
  const m = raw.match(/10\.\d{4,9}\/[^\s"'<>]+/);
  if (!m) return undefined;
  return m[0].replace(/[.,;:)\]}>]+$/, "");
}

function isbn10ok(d: string): boolean {
  if (!/^\d{9}[\dX]$/.test(d)) return false;
  let s = 0;
  for (let i = 0; i < 10; i++) s += (d[i] === "X" ? 10 : +d[i]) * (10 - i);
  return s % 11 === 0;
}
function isbn13ok(d: string): boolean {
  if (!/^97[89]\d{10}$/.test(d)) return false;
  let s = 0;
  for (let i = 0; i < 13; i++) s += +d[i] * (i % 2 ? 3 : 1);
  return s % 10 === 0;
}
function issnOk(d: string): boolean {
  if (!/^\d{7}[\dX]$/.test(d)) return false;
  let s = 0;
  for (let i = 0; i < 7; i++) s += +d[i] * (8 - i);
  const c = (11 - (s % 11)) % 11;
  return (c === 10 ? "X" : String(c)) === d[7];
}

export function findISBN(text: string): string | undefined {
  const re = /ISBN(?:-1[03])?\s*(?:\(?[a-zéèA-Z ]*\)?)?\s*[:：]?\s*((?:97[89][\s‐-]?)?(?:\d[\s‐-]?){9}[\dXx])/g;
  let m: RegExpExecArray | null;
  const found: string[] = [];
  while ((m = re.exec(text))) {
    const d = m[1].replace(/[\s‐-]/g, "").toUpperCase();
    if (isbn13ok(d) || isbn10ok(d)) found.push(d);
  }
  if (!found.length) {
    // bare 978/979 numbers with hyphens
    const re2 = /\b97[89](?:[‐-]\d+){3,4}[‐-][\dX]\b/g;
    while ((m = re2.exec(text))) {
      const d = m[0].replace(/[‐-]/g, "");
      if (isbn13ok(d)) found.push(d);
    }
  }
  // Prefer print ISBN over e-ISBN when both appear? Keep first occurrence.
  return found[0];
}

export function findISSN(text: string): string | undefined {
  const re = /(?:e-?ISSN|ISSN(?:\s*\(?(?:en ligne|online|imprimé|print)\)?)?)\s*[:：]?\s*(\d{4})\s*[‐-]\s*(\d{3}[\dXx])/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const d = (m[1] + m[2]).toUpperCase();
    if (issnOk(d)) return `${m[1]}-${m[2].toUpperCase()}`;
  }
  return undefined;
}

/** Series patterns seen in French institutional publications. */
const SERIES_RULES: { rule: string; re: RegExp; series?: string }[] = [
  { rule: "igedd", re: /(?:rapport|CGEDD|IGEDD)[^\n]{0,40}?n[°o]\s*(0\d{5}-\d{2})/i, series: "Rapport IGEDD" },
  { rule: "cgaaer", re: /CGAAER[^\n]{0,30}?n[°o]\s*(\d{2}\s?\d{3}(?:-\d+)?)/i, series: "Rapport CGAAER" },
  { rule: "igf", re: /\b(N[°o]\s*)?(20\d{2}-M-\d{3}(?:-\d{2})?)\b/, series: "Rapport IGF" },
  { rule: "an", re: /ASSEMBL[ÉE]E\s+NATIONALE[\s\S]{0,400}?N[°o]\s*(\d{1,5})\b/i, series: "Assemblée nationale" },
  { rule: "senat", re: /N[°o]\s*(\d{1,4})\s*\n?\s*S[ÉE]NAT\b/i, series: "Sénat" },
  { rule: "tresor-eco", re: /Tr[ée]sor-[ÉE]co\s*n[°o]\s*(\d+)/i, series: "Trésor-Éco" },
  { rule: "bdf-wp", re: /(?:Document de travail|Working Paper)\s*(?:n[°o]|#|no\.?)\s*(\d+)/i },
  { rule: "insee", re: /(Insee (?:Première|Analyses|Focus|Références|Résultats))\s*(?:n[°o]|No\.?)\s*(\d+)/i },
  { rule: "dares", re: /(Dares (?:Analyses|Résultats|Focus|Etudes))\s*n[°o]\s*(\d+)/i },
  { rule: "fs", re: /(Note d['’]analyse|La Note d['’]analyse|Document de travail)\s*n[°o]\s*(\d+)/i },
  { rule: "cgdd", re: /(Th[ée]ma(?: Analyse| Essentiel)?|Datalab(?: Essentiel)?)\s*(?:n[°o]\s*)?\|?\s*(\w+ ?\d{4})?/i },
  { rule: "generic", re: /\b([A-ZÉ][\wÉéèêàâôîç'’ -]{2,40}?)\s+(?:n[°o]|N[°o]|No\.|#)\s*(\d[\w/-]{0,12})\b/ },
];

export function findReportNumbers(text: string): Identifiers["reportNumbers"] {
  const out: Identifiers["reportNumbers"] = [];
  for (const r of SERIES_RULES) {
    const m = text.match(r.re);
    if (!m) continue;
    let series = r.series;
    let number: string | undefined;
    if (r.rule === "igf") number = m[2];
    else if (r.rule === "cgdd") {
      if (!m[2]) continue;
      series = collapse(m[1]);
      number = m[2];
    } else if (m.length >= 3 && !r.series && m[2]) {
      series = collapse(m[1]);
      number = m[2];
    } else {
      number = m[1];
      if (r.rule === "bdf-wp") series = /working/i.test(m[0]) ? "Working Paper" : "Document de travail";
    }
    if (!number) continue;
    out.push({ series, number: number.replace(/\s+/g, ""), rule: r.rule, evidence: collapse(m[0]).slice(0, 120) });
    if (r.rule !== "generic") break; // the first specific rule wins
  }
  return out;
}

export function findIdentifiers(text: string): Identifiers {
  const ids: Identifiers = { reportNumbers: [] };

  // DOI: ignore DOIs that sit in a bibliography (heuristic: first 6000 chars only)
  const head = text.slice(0, 6000);
  const doiM = head.match(/(?:doi(?:\.org)?[:/]\s*|DOI\s*:?\s*)(10\.\d{4,9}\/[^\s"'<>]+)/i) ?? head.match(/\b10\.\d{4,9}\/[^\s"'<>]+/);
  if (doiM) ids.DOI = cleanDOI(doiM[1] ?? doiM[0]);

  ids.ISBN = findISBN(text);
  ids.ISSN = findISSN(text);

  const hal = text.match(/\b((?:hal|halshs|tel|inria|cea|hal-pse|insu|mnhn|ineris|hal-sde|hal-enpc|hal-agroparistech)-\d{8})(v\d+)?\b/);
  if (hal) ids.HAL = hal[1];

  const ax = text.match(/arXiv:\s*(\d{4}\.\d{4,5})(v\d+)?/i);
  if (ax) ids.arXiv = ax[1];

  const nor = text.match(/\bNOR\s*[:：]?\s*([A-Z]{4}\d{7}[A-Z])\b/);
  if (nor) ids.NOR = nor[1];

  const eli = text.match(/https?:\/\/www\.legifrance\.gouv\.fr\/eli\/[^\s"'<>]+/);
  if (eli) ids.ELI = eli[0].replace(/[.,;)]+$/, "");

  ids.reportNumbers = findReportNumbers(text.slice(0, 8000));
  return ids;
}
