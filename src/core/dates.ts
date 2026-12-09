// Date parsing for French and English documents. Returns ISO-ish strings
// (YYYY, YYYY-MM or YYYY-MM-DD), which Zotero stores and CSL renders cleanly.

import { stripAccents } from "./text";

const MONTHS: Record<string, number> = {
  janvier: 1, janv: 1, jan: 1, january: 1,
  fevrier: 2, fevr: 2, fev: 2, feb: 2, february: 2,
  mars: 3, mar: 3, march: 3,
  avril: 4, avr: 4, apr: 4, april: 4,
  mai: 5, may: 5,
  juin: 6, jun: 6, june: 6,
  juillet: 7, juil: 7, jul: 7, july: 7,
  aout: 8, aug: 8, august: 8,
  septembre: 9, sept: 9, sep: 9, september: 9,
  octobre: 10, oct: 10, october: 10,
  novembre: 11, nov: 11, november: 11,
  decembre: 12, dec: 12, december: 12,
};

const pad = (n: number) => String(n).padStart(2, "0");
const validYear = (y: number) => y >= 1800 && y <= 2100;

function iso(y: number, m?: number, d?: number): string | null {
  if (!validYear(y)) return null;
  if (m === undefined) return `${y}`;
  if (m < 1 || m > 12) return null;
  if (d === undefined) return `${y}-${pad(m)}`;
  if (d < 1 || d > 31) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

const MONTH_RE = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");

/**
 * Parse the first date found in `s`.
 * @param dayFirst for numeric dates like 03/04/2024 (default true: French)
 */
export function parseDate(s: string, dayFirst = true): string | null {
  if (!s) return null;
  const t = stripAccents(s)
    .toLowerCase()
    .replace(/1er/g, "1")
    // PDF extraction sometimes splits years: "202 6", "20 26"
    .replace(/\b((?:18|19|20)\d)\s(\d)\b/g, "$1$2")
    .replace(/\b(18|19|20)\s(\d{2})\b/g, "$1$2");

  // ISO 2024-03-05 / 2024-03
  let m = t.match(/\b(\d{4})-(\d{1,2})(?:-(\d{1,2}))?(?!\d)/);
  if (m) return iso(+m[1], +m[2], m[3] ? +m[3] : undefined);

  // 5 mars 2024 / mardi 5 mars 2024 / 5 March 2024
  m = t.match(new RegExp(`\\b(\\d{1,2})\\s+(${MONTH_RE})\\.?\\s+(\\d{4})\\b`));
  if (m) return iso(+m[3], MONTHS[m[2]], +m[1]);

  // March 5, 2024
  m = t.match(new RegExp(`\\b(${MONTH_RE})\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})\\b`));
  if (m) return iso(+m[3], MONTHS[m[1]], +m[2]);

  // mai 2014 / May 2014
  m = t.match(new RegExp(`\\b(${MONTH_RE})\\.?\\s+(\\d{4})\\b`));
  if (m) return iso(+m[2], MONTHS[m[1]]);

  // 03/04/2024, 3.4.2024, 03/04/24 (with time possibly after)
  m = t.match(/\b(\d{1,2})[\/.](\d{1,2})[\/.](\d{2,4})\b/);
  if (m) {
    let y = +m[3];
    if (y < 100) y += 2000;
    const [a, b] = [+m[1], +m[2]];
    const [d, mo] = dayFirst ? [a, b] : [b, a];
    if (mo > 12 && d <= 12) return iso(y, d, mo); // swapped
    return iso(y, mo, d);
  }

  // 01/2024
  m = t.match(/\b(\d{1,2})\/(\d{4})\b/);
  if (m) return iso(+m[2], +m[1]);

  // bare year
  m = t.match(/\b(18|19|20)\d{2}\b/);
  if (m) return iso(+m[0]);
  return null;
}

/** Normalise an existing Zotero date string ("Mai 2014", "01/2024") to ISO when possible. */
export function normalizeDateField(s: string): string {
  const p = parseDate(s);
  return p ?? s;
}
