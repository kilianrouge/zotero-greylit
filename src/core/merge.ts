// Combine translator output, LLM extraction and deterministic signals into a
// Draft with Zotero field names, applying entity normalisation and APA-oriented
// placement rules.

import type { Confidence, Creator, Draft, Evidenced, OrgCreator, Signals } from "./types";
import type { LLMField, LLMResult } from "./llm";
import { evidenceScore, valueSupported } from "./llm";
import { EntityStore } from "./entities";
import { normalizeDateField, parseDate } from "./dates";
import { normalizePublicationTitle, newsNameForURL } from "./news";
import { ORG_WORDS, collapse, fixNameCase, isAcronym, matchKey } from "./text";
import { europresseDate } from "./signals";

export interface MergePrefs {
  omitPublisherWhenSameAsAuthor: boolean;
  writeShortAuthor: boolean;
}

export const DEFAULT_PREFS: MergePrefs = { omitPublisherWhenSameAsAuthor: true, writeShortAuthor: true };

export interface MergeInput {
  signals: Signals;
  evidenceText: string;
  translated?: any; // Zotero translator JSON (libraryID: false)
  translatorName?: string;
  llm?: LLMResult;
  store: EntityStore;
  prefs?: MergePrefs;
  /** existing item fields when re-running on an item that already has metadata */
  existing?: { itemType: string; fields: Record<string, string>; creators: any[] };
}

const GENERIC_TRANSLATORS = new Set(["Embedded Metadata", "unAPI", "COinS", "Generic"]);

// neutral key -> Zotero field, per item type (fallback handled by `fieldFor`)
const MAP: Record<string, Record<string, string>> = {
  publisher: {
    report: "institution", thesis: "university", book: "publisher", bookSection: "publisher",
    document: "publisher", preprint: "repository", dataset: "repository", presentation: "",
    hearing: "legislativeBody", bill: "legislativeBody",
  },
  number: { report: "reportNumber", bill: "billNumber", hearing: "documentNumber", statute: "publicLawNumber", preprint: "archiveID", journalArticle: "issue", magazineArticle: "issue" },
  genre: { report: "reportType", webpage: "websiteType", blogPost: "websiteType", thesis: "thesisType", presentation: "presentationType", manuscript: "manuscriptType", letter: "letterType", document: "" },
  series: { report: "seriesTitle", book: "series", bookSection: "series", journalArticle: "series" },
  container: {
    newspaperArticle: "publicationTitle", magazineArticle: "publicationTitle", journalArticle: "publicationTitle",
    webpage: "websiteTitle", blogPost: "blogTitle", bookSection: "bookTitle", presentation: "meetingName", podcast: "seriesTitle",
  },
  place: { report: "place", book: "place", bookSection: "place", thesis: "place", document: "place", newspaperArticle: "place", presentation: "place", hearing: "place" },
  section: { newspaperArticle: "section", statute: "section" },
  pages: { report: "pages", newspaperArticle: "pages", magazineArticle: "pages", journalArticle: "pages", bookSection: "pages", statute: "pages" },
};

export function fieldFor(neutral: string, itemType: string): string | undefined {
  const m = MAP[neutral];
  if (!m) return neutral;
  const f = m[itemType];
  return f === "" ? undefined : f;
}

const AFFILIATION_WORDS = /\b(universit[ée]|university|school|[ée]cole|department|d[ée]partement|faculty|facult[ée]|gmbh|laborato|lab\b|group\b)/i;

function conf(score: number, supported: boolean): Confidence {
  if (score >= 1 && supported) return "high";
  if (score >= 0.5 && supported) return "medium";
  return "low";
}

function llmField(f: LLMField | undefined, evidenceText: string, kind: "text" | "date" = "text"): Evidenced | undefined {
  if (!f || f.v === undefined || f.v === null) return undefined;
  const value = collapse(String(f.v));
  if (!value) return undefined;
  const score = evidenceScore(f.q ?? value, evidenceText);
  let supported: boolean;
  if (kind === "date") {
    // the quote must contain the same date ("Mars 2024" supports "2024-03")
    const q = f.q ? parseDate(f.q) : null;
    const v = normalizeDateField(value);
    supported = !!q && (v.startsWith(q) || q.startsWith(v));
  } else supported = valueSupported(value, f.q, evidenceText);
  return { value, source: "llm", evidence: f.q, page: f.p, confidence: conf(score, supported) };
}

/** A two-field creator that is really an organisation ("Trésor, Direction générale du"). */
export function looksLikeOrg(firstName: string, lastName: string): boolean {
  const full = `${firstName} ${lastName}`.trim();
  return full.split(/\s+/).length >= 2 && ORG_WORDS.test(full);
}

function translatorCreatorToCreator(c: any): Creator {
  const role = (["author", "editor", "contributor", "seriesEditor"].includes(c.creatorType) ? c.creatorType : "author") as Creator["role"];
  if (c.fieldMode === 1 || c.name || !c.firstName) {
    const name = collapse(c.name ?? [c.firstName, c.lastName].filter(Boolean).join(" "));
    return { kind: "org", name, role };
  }
  const full = `${c.firstName} ${c.lastName}`;
  if (ORG_WORDS.test(full)) {
    // "Committee, Prize" -> "Prize Committee"
    return { kind: "org", name: collapse(full), role };
  }
  return { kind: "person", lastName: fixNameCase(c.lastName), firstName: fixNameCase(c.firstName), role };
}

function sameOrg(a: string, b: string, store: EntityStore): boolean {
  if (matchKey(a) === matchKey(b)) return true;
  const ea = store.find(a)?.entity;
  const eb = store.find(b)?.entity;
  return !!ea && ea === eb;
}

export function buildDraft(input: MergeInput): Draft {
  const { signals, evidenceText, translated, translatorName, llm, store } = input;
  const prefs = input.prefs ?? DEFAULT_PREFS;
  const log: string[] = [];
  const fields: Record<string, Evidenced> = {};
  const extra: string[] = [];
  let creators: Evidenced<Creator>[] = [];

  const translatorIsGeneric = !translated || GENERIC_TRANSLATORS.has(translatorName ?? "");
  const llmType = llm?.item_type;

  // ---------- item type ----------
  let itemType = "report";
  if (translated && !translatorIsGeneric) itemType = translated.itemType;
  else if (signals.newsSource) itemType = "newspaperArticle";
  else if (llmType) itemType = llmType;
  else if (translated) itemType = translated.itemType;
  else if (signals.isBrowserPrint) itemType = "webpage";
  if (translated && translatorIsGeneric && llmType && llmType !== translated.itemType) {
    log.push(`Item type: ${translated.itemType} (generic translator) replaced by ${llmType} (LLM).`);
  }
  if (input.existing && !translated && !llm) itemType = input.existing.itemType;

  const set = (field: string | undefined, ev: Evidenced | undefined, overwrite = false) => {
    if (!field || !ev || !ev.value) return;
    const cur = fields[field];
    // same date, less precise ("2025-02" vs "2025-02-27"): keep the precise one
    if (cur && field === "date" && cur.value.startsWith(ev.value) && cur.value.length > ev.value.length) return;
    if (cur && !overwrite) {
      const rank = { high: 3, medium: 2, low: 1 };
      if (rank[cur.confidence] >= rank[ev.confidence]) return;
    }
    fields[field] = ev;
  };

  // ---------- 1. translator ----------
  if (translated) {
    const src = `translator:${translatorName ?? "?"}`;
    const c: Confidence = translatorIsGeneric ? "medium" : "high";
    for (const [k, v] of Object.entries(translated)) {
      if (["itemType", "creators", "tags", "notes", "attachments", "seeAlso", "itemID", "id", "complete"].includes(k)) continue;
      if (typeof v !== "string" || !v.trim()) continue;
      if (k === "extra") {
        extra.push(...v.split("\n").map((l) => l.trim()).filter(Boolean));
        continue;
      }
      set(k, { value: k === "abstractNote" ? v.trim() : collapse(v), source: src, confidence: c });
    }
    for (const cr of translated.creators ?? []) creators.push({ value: translatorCreatorToCreator(cr), source: src, confidence: c });
    // affiliations stuffed into creators (seen in embedded metadata)
    const persons = creators.filter((x) => x.value.kind === "person").length;
    if (persons) {
      const before = creators.length;
      creators = creators.filter((x) => !(x.value.kind === "org" && AFFILIATION_WORDS.test((x.value as OrgCreator).name)));
      if (creators.length < before) log.push(`Dropped ${before - creators.length} affiliation(s) listed as creators.`);
    }
  }

  // ---------- 2. LLM ----------
  if (llm) {
    const overwriteGeneric = translatorIsGeneric;
    const f = (k: keyof LLMResult) => llmField(llm[k] as LLMField, evidenceText);
    const llmTitle = f("title");
    // keep the translator title for live web pages unless the LLM evidence is exact
    set("title", llmTitle, overwriteGeneric && llmTitle?.confidence === "high" && itemType !== "webpage");
    set("shortTitle", f("short_title"));
    const llmDate = llmField(llm.date, evidenceText, "date");
    set("date", llmDate && { ...llmDate, value: normalizeDateField(llmDate.value) }, overwriteGeneric);
    set(fieldFor("number", itemType), f("number"), overwriteGeneric);
    set(fieldFor("series", itemType), f("series"));
    set(fieldFor("genre", itemType), f("genre"));
    set(fieldFor("place", itemType), f("place"));
    set(fieldFor("container", itemType), f("container"));
    set(fieldFor("section", itemType), f("section"));
    set(fieldFor("pages", itemType), f("pages"));
    set("url", f("url"));
    if (llm.language?.v) set("language", { value: String(llm.language.v).toLowerCase().slice(0, 5), source: "llm", confidence: "medium" });
    if (llm.abstract?.v) {
      const a = llmField({ v: llm.abstract.v, q: llm.abstract.v, p: llm.abstract.p }, evidenceText);
      if (a && a.confidence !== "low") set("abstractNote", a);
      else if (a) log.push("LLM abstract not found verbatim in the document: discarded.");
    }
    const hasTranslatorCreators = creators.length > 0 && !translatorIsGeneric;
    if (!hasTranslatorCreators && llm.creators?.length) {
      const llmCreators: Evidenced<Creator>[] = [];
      for (const c of llm.creators) {
        const score = evidenceScore(c.q, evidenceText);
        const label = c.kind === "org" ? c.name ?? "" : `${c.given ?? ""} ${c.family ?? ""}`;
        const ok = valueSupported(c.kind === "org" ? label : c.family ?? "", c.q, evidenceText);
        const confidence = conf(score, ok);
        const role = (c.role ?? "author") as Creator["role"];
        if (c.kind === "org" && c.name) llmCreators.push({ value: { kind: "org", name: collapse(c.name), acronym: c.acronym, role }, source: "llm", evidence: c.q, page: c.p, confidence });
        else if (c.family) llmCreators.push({ value: { kind: "person", lastName: fixNameCase(collapse(c.family)), firstName: fixNameCase(collapse(c.given ?? "")), role }, source: "llm", evidence: c.q, page: c.p, confidence });
      }
      if (llmCreators.length) {
        if (creators.length) log.push("Creators from generic translator replaced by LLM creators.");
        creators = llmCreators;
      }
    }
    if (llm.commissioned_by?.v) extra.push(`Commissioned by: ${collapse(llm.commissioned_by.v)}`);
  }

  // ---------- 3. deterministic signals ----------
  const ids = signals.identifiers;
  const m = signals.margins;
  if (m.url) set("url", { value: m.url, source: "print-margin", confidence: "high" });
  else if (signals.newsSource?.url) set("url", { value: signals.newsSource.url, source: "text-url", confidence: "medium" });
  if (m.accessDate && (itemType === "webpage" || itemType === "blogPost" || itemType === "newspaperArticle" || signals.isBrowserPrint)) {
    set("accessDate", { value: m.accessDate, source: "print-margin", confidence: "high" });
  }
  if (ids.DOI) set("DOI", { value: ids.DOI, source: "regex:doi", confidence: "high" });
  if (ids.ISBN) set("ISBN", { value: ids.ISBN, source: "regex:isbn", confidence: "high" });
  if (ids.ISSN) set("ISSN", { value: ids.ISSN, source: "regex:issn", confidence: "high" });
  const rn = ids.reportNumbers.find((r) => r.rule !== "generic");
  if (rn) {
    set(fieldFor("number", itemType), { value: rn.number, source: `regex:${rn.rule}`, evidence: rn.evidence, confidence: "high" });
    if (rn.series) set(fieldFor("series", itemType), { value: rn.series, source: `regex:${rn.rule}`, evidence: rn.evidence, confidence: "medium" });
  }
  if (ids.NOR) extra.push(`NOR: ${ids.NOR}`);
  if (ids.HAL) extra.push(`HAL: ${ids.HAL}`);
  if (signals.coverDate) set("date", { value: signals.coverDate.value, source: "cover", evidence: signals.coverDate.evidence, page: 1, confidence: "medium" });
  if (signals.language) set("language", { value: signals.language, source: "stopwords", confidence: "low" });
  if (signals.titleCandidate) set("title", { value: signals.titleCandidate.value, source: "layout", page: signals.titleCandidate.page, confidence: "low" });
  if (signals.newsSource?.publication) set(fieldFor("container", itemType), { value: signals.newsSource.publication, source: "news-detect", confidence: "medium" });
  if (signals.newsSource?.kind === "europresse") {
    const d = europresseDate(evidenceText);
    if (d) set("date", { value: d, source: "europresse-id", confidence: "high" }, true);
    extra.push("Source: Europresse");
  }
  if (!fields.title && m.headerTitle) set("title", { value: m.headerTitle.replace(/\s+[|–-]\s+[^|–-]+$/, ""), source: "print-margin", confidence: "low" });

  // PDF properties often list the drafting team (e.g. DG Trésor reports): keep them as
  // contributors, which APA does not print, unless nobody else is credited.
  if (signals.infoAuthors.length && !creators.some((c) => c.value.kind === "person")) {
    for (const a of signals.infoAuthors) {
      creators.push({ value: { kind: "person", lastName: a.lastName, firstName: a.firstName, role: "contributor" }, source: "pdf-info", confidence: "medium" });
    }
    log.push(`${signals.infoAuthors.length} name(s) from the PDF properties added as contributors.`);
  }

  // ---------- 4. normalisation ----------
  if (fields.date) fields.date.value = normalizeDateField(fields.date.value);
  if (fields.accessDate) fields.accessDate.value = parseDate(fields.accessDate.value) ?? fields.accessDate.value;
  const ct = fieldFor("container", itemType);
  if (ct && fields[ct]) fields[ct].value = normalizePublicationTitle(fields[ct].value, fields.url?.value);
  if (ct && !fields[ct] && fields.url && (itemType === "newspaperArticle" || itemType === "webpage")) {
    const pub = newsNameForURL(fields.url.value);
    if (pub) set(ct, { value: pub, source: "news-domain", confidence: "high" });
  }

  // organisations as creators -> entity store
  for (const c of creators) {
    if (c.value.kind !== "org") continue;
    const r = store.resolve(c.value.name, c.value.acronym);
    if (r.matchedBy !== "name" && r.matchedBy !== "new") log.push(`"${c.value.name}" normalised to "${r.entity.name}" (${r.matchedBy}).`);
    c.value = { ...c.value, name: r.entity.name, acronym: r.entity.acronym };
  }

  // ---------- 5. publisher / institution placement (APA) ----------
  const pubField = fieldFor("publisher", itemType);
  let publisher: Evidenced | undefined = llmField(llm?.publisher, evidenceText);
  if (!publisher && pubField && fields[pubField]) publisher = fields[pubField];
  let publisherAcr = llm?.publisher?.acronym;
  let parent = llmField(llm?.publisher_parent, evidenceText);
  // No LLM answer: organisations printed on the cover ("Direction générale du Trésor").
  // The most specific body publishes; a ministry above it is the parent.
  const llmHasOrgAuthor = creators.some((c) => c.value.kind === "org" && c.value.role === "author");
  if (!publisher && !llmHasOrgAuthor && signals.coverOrgs.length) {
    const isMinistry = (n: string) => /^minist[eè]re\b|^ministry\b/i.test(n);
    const specific = signals.coverOrgs.find((o) => !isMinistry(o.value)) ?? signals.coverOrgs[0];
    publisher = { value: specific.value, source: "cover", evidence: specific.evidence, page: 1, confidence: "medium" };
    const ministry = signals.coverOrgs.find((o) => isMinistry(o.value) && o !== specific);
    if (ministry && !parent) parent = { value: ministry.value, source: "cover", evidence: ministry.evidence, page: 1, confidence: "medium" };
    log.push(`Publisher taken from the cover: "${specific.value}"${ministry ? `, parent "${ministry.value}"` : ""}.`);
  }
  let pubEntityName: string | undefined;
  if (publisher) {
    const r = store.resolve(publisher.value, publisherAcr);
    pubEntityName = r.entity.name;
    publisherAcr = r.entity.acronym;
    if (parent) {
      const p = store.resolve(parent.value, llm?.publisher_parent?.acronym);
      store.setParent(r.entity, p.entity);
    }
  }

  const persons = creators.filter((c) => c.value.kind === "person" && c.value.role === "author");
  const anyAuthor = () => creators.some((c) => c.value.role === "author");
  const orgAuthors = creators.filter((c) => c.value.kind === "org" && c.value.role === "author");
  const groupAuthorTypes = ["report", "document", "webpage", "dataset", "presentation", "book"];
  if (!persons.length && !orgAuthors.length && pubEntityName && groupAuthorTypes.includes(itemType)) {
    creators.unshift({ value: { kind: "org", name: pubEntityName, acronym: publisherAcr, role: "author" }, source: publisher!.source, evidence: publisher!.evidence, confidence: publisher!.confidence });
    log.push(`No named author: "${pubEntityName}" used as group author (APA).`);
  }

  if (pubField && pubEntityName) {
    const firstOrg = creators.find((c) => c.value.kind === "org" && c.value.role === "author");
    const soleOrgAuthor = !persons.length && firstOrg;
    if (soleOrgAuthor && sameOrg((firstOrg!.value as OrgCreator).name, pubEntityName, store)) {
      // APA: omit the publisher when it is the author; use the parent body if printed.
      if (parent) {
        const p = (store.find(parent.value) ?? store.resolve(parent.value)).entity;
        fields[pubField] = { ...parent, value: p.name };
        log.push(`Institution set to parent body "${p.name}" (author is a sub-unit).`);
      } else if (prefs.omitPublisherWhenSameAsAuthor) {
        delete fields[pubField];
        log.push("Institution left empty: same as author (APA).");
      } else fields[pubField] = { ...publisher!, value: pubEntityName };
    } else {
      fields[pubField] = { ...publisher!, value: pubEntityName };
    }
  } else if (!pubField && pubEntityName && !creators.some((c) => c.value.kind === "org" && matchKey((c.value as OrgCreator).name) === matchKey(pubEntityName!))) {
    extra.push(`Publisher: ${pubEntityName}`);
  }

  // BBT short author for org-authored items
  const first = creators[0]?.value;
  if (prefs.writeShortAuthor && first?.kind === "org" && first.acronym && isAcronym(first.acronym) && !persons.length) {
    extra.push(`tex.shortauthor: ${first.acronym}`);
  }

  // ---------- 6. review flags ----------
  const tags = ["_meta:auto"];
  const weak: string[] = [];
  if (!fields.title || fields.title.confidence === "low") weak.push("title");
  if (!fields.date) weak.push("date (missing)");
  else if (fields.date.confidence === "low") weak.push("date");
  if (!anyAuthor()) weak.push("author (missing)");
  else if (creators.some((c) => c.confidence === "low")) weak.push("creators");
  if (pubField && fields[pubField]?.confidence === "low") weak.push(pubField);
  if (weak.length) {
    tags.push("_meta:review");
    log.push(`Needs review: ${weak.join(", ")}.`);
  }

  return { itemType, fields, creators, extra: Array.from(new Set(extra)), tags, notes: [], log };
}

/** Draft for one article of a Europresse export (deterministic, no LLM). */
export function europresseDraft(a: import("./europresse").EuropresseArticle, store: EntityStore): Draft {
  const src = "europresse";
  const f = (value: string | undefined, c: Confidence = "high"): Evidenced | undefined => (value ? { value, source: src, confidence: c } : undefined);
  const fields: Record<string, Evidenced> = {};
  const put = (k: string, e?: Evidenced) => e && (fields[k] = e);
  put("title", f(a.title, a.title.length > 3 ? "high" : "low"));
  put("publicationTitle", f(a.publicationTitle));
  put("date", f(a.date));
  put("url", f(a.url));
  put("pages", f(a.pages));
  put("language", f("fr", "medium"));
  put("libraryCatalog", f("Europresse"));
  const creators: Evidenced<Creator>[] = a.authors.map((p) => ({ value: { kind: "person", ...p, role: "author" as const }, source: src, confidence: "high" as Confidence }));
  if (a.publicationTitle) store.resolve(a.publicationTitle);
  const extra = [a.europresseID && `Europresse: ${a.europresseID}`, a.sourceName && a.sourceName !== a.publicationTitle && `Source (Europresse): ${a.sourceName}`, a.words && `Words: ${a.words}`].filter(Boolean) as string[];
  const weak: string[] = [];
  if (!a.title || a.title.length <= 3) weak.push("title");
  if (!a.date) weak.push("date");
  if (!a.publicationTitle) weak.push("publication");
  const tags = ["_meta:auto", ...(weak.length ? ["_meta:review"] : [])];
  const log = [`Europresse export, article starting on PDF page ${a.startPage}.`, ...(a.authors.length ? [] : ["No signed author (unsigned article or editorial)."]), ...(weak.length ? [`Needs review: ${weak.join(", ")}.`] : [])];
  return { itemType: "newspaperArticle", fields, creators, extra, tags, notes: [], log };
}

/** HTML note listing what was extracted, from where, with the quoted evidence. */
export function evidenceNoteHTML(d: Draft, meta: { model?: string; date: string }): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const row = (k: string, e: Evidenced<any>, v: string) =>
    `<tr><td>${esc(k)}</td><td>${esc(v)}</td><td>${esc(e.source)}</td><td>${e.confidence}</td><td>${e.evidence ? `“${esc(e.evidence)}”` : ""}${e.page !== undefined ? ` (p. ${e.page === 99 ? "end" : e.page === 0 ? "margin" : e.page})` : ""}</td></tr>`;
  const rows: string[] = [];
  for (const c of d.creators) {
    const v = c.value.kind === "org" ? c.value.name : `${c.value.lastName}, ${c.value.firstName}`;
    rows.push(row(`creator (${c.value.role})`, c, v));
  }
  for (const [k, e] of Object.entries(d.fields)) {
    if (k === "abstractNote") continue;
    rows.push(row(k, e, e.value.length > 200 ? e.value.slice(0, 200) + "…" : e.value));
  }
  return `<h2>GreyLit extraction</h2>
<p>${esc(meta.date)}${meta.model ? ` · model: ${esc(meta.model)}` : ""}</p>
<table><tr><th>Field</th><th>Value</th><th>Source</th><th>Confidence</th><th>Evidence</th></tr>${rows.join("")}</table>
${d.log.length ? `<p><b>Log</b></p><ul>${d.log.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : ""}`;
}
