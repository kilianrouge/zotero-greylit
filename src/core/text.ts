// Text helpers shared by the pipeline.

export function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

/** Matching key: lowercase, no accents, no punctuation, no leading article. */
export function matchKey(s: string): string {
  let k = stripAccents(s)
    .toLowerCase()
    .replace(/[’']/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  k = k.replace(/^(le|la|les|l|the)\s+/, "");
  return k;
}

/** Lowercase, accentless, whitespace-collapsed text for evidence matching. */
export function looseText(s: string): string {
  return stripAccents(s)
    .toLowerCase()
    .replace(/[’`´]/g, "'")
    .replace(/[‐‑‒–—]/g, "-")
    .replace(/-\s*\n\s*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function collapse(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

export function isAllCaps(s: string): boolean {
  const letters = s.replace(/[^A-Za-zÀ-ÿ]/g, "");
  return letters.length > 1 && letters === letters.toUpperCase();
}

// lowercase particles; "Le"/"La" stay capitalised (Le Gall, La Fontaine) except after "de"
const PARTICLES = new Set(["de", "du", "des", "d", "van", "von", "der", "den", "di", "da"]);

/** "VINÇON" -> "Vinçon", "LE GALL" -> "Le Gall", "DE LA TOUR" -> "de La Tour" */
export function fixNameCase(s: string): string {
  if (!isAllCaps(s)) return s;
  const parts = s.toLowerCase().split(/(\s+|-|')/);
  let seenWord = false;
  return parts
    .map((p, i) => {
      if (/^\s+$|^-$|^'$/.test(p) || p === "") return p;
      const isLast = parts.slice(i + 1).every((q) => /^\s*$|^-$|^'$/.test(q));
      const cap = p.charAt(0).toUpperCase() + p.slice(1);
      if (seenWord && PARTICLES.has(p) && !isLast) return p;
      if (!seenWord && PARTICLES.has(p) && !isLast) {
        seenWord = true;
        return p; // French convention keeps particle lowercase
      }
      seenWord = true;
      return cap;
    })
    .join("");
}

const SMALL_WORDS = new Set(["et", "de", "du", "des", "la", "le", "les", "en", "and", "of", "the", "for", "pour", "sur", "par"]);

/** Sentence-case an all-caps organisation name, preserving likely acronyms. */
export function fixOrgCase(s: string): string {
  if (!isAllCaps(s)) return s;
  const words = s.split(/\s+/);
  if (words.length === 1) return s; // acronym alone
  const out = words.map((w, i) => {
    const lw = w.toLowerCase();
    if (/^[A-Z]{2,6}$/.test(w) && !/[AEIOUY]/.test(w.slice(1)) && !SMALL_WORDS.has(lw)) return w; // likely acronym
    if (i === 0) return lw.charAt(0).toUpperCase() + lw.slice(1);
    return lw;
  });
  return out.join(" ");
}

export function isAcronym(s: string): boolean {
  const t = s.replace(/\./g, "").trim();
  return /^[A-Z0-9&][A-Z0-9&\-]{1,11}$/.test(t) && /[A-Z]/.test(t);
}

export function truncate(s: string, n: number): string {
  return s.length <= n ? s : s.slice(0, n - 1) + "…";
}

/** Words that mark an organisation name (French and English). */
export const ORG_WORDS = /\b(minist[eè]re|ministry|agence|agency|institut|institute|office|banque|bank|conseil|council|commission|committee|comit[ée]|direction|directorate|association|fondation|foundation|universit[ée]|university|school|[ée]cole|department|d[ée]partement|faculty|facult[ée]|centre|center|group|groupe|gmbh|inc\.?|ltd|observatoire|observatory|cour|court|haut conseil|inspection|service|secr[ée]tariat|assembl[ée]e|s[ée]nat|parliament|parlement|programme|program|network|r[ée]seau|alliance|federation|f[ée]d[ée]ration|union|syndicat|chambre|project|projet|initiative|think tank|laboratoire|laboratory|ademe|oecd|ocde|imf|fmi|iea|aie|insee|cepii|ofce|iddri|i4ce)\b/i;
