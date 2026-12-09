// Orchestration: PDF / URL / identifier -> Draft -> Zotero item.
/* eslint-disable @typescript-eslint/no-explicit-any */

import type { DocData, Draft, OrgCreator, Signals } from "../core/types";
import { fromRecognizerData, fullText } from "../core/docdata";
import { extractSignals } from "../core/signals";
import { callLLM, docTextForEvidence, type LLMResult } from "../core/llm";
import { buildDraft, europresseDraft, evidenceNoteHTML, fieldFor, looksLikeOrg, type MergePrefs } from "../core/merge";
import { isEuropresse, parseEuropresse, type EPPage } from "../core/europresse";
import { normalizeDateField } from "../core/dates";
import { wikidataLookup } from "../core/entities";
import { Z, getJSON, log, pref, zfetch, delay } from "./env";
import { getStore, recordWritten, saveStore } from "./storage";
import { docFromHTML, findPDFLink, translateIdentifier, translateURL, type Translated } from "./translate";

export const applying = new Set<number>(); // item ids being written by us (ignored by the learner)

function mergePrefs(): MergePrefs {
  return {
    omitPublisherWhenSameAsAuthor: pref<boolean>("omitPublisherWhenSameAsAuthor") ?? true,
    writeShortAuthor: pref<boolean>("writeShortAuthor") ?? true,
  };
}

function llmConfigured(): boolean {
  return !!(pref<string>("apiKey") && pref<string>("baseURL") && pref<string>("model"));
}

async function runLLM(doc: DocData, signals: Signals, report: (s: string) => void): Promise<LLMResult | undefined> {
  if (!llmConfigured()) {
    report("No LLM configured: rules and lookups only.");
    return undefined;
  }
  report("Reading the document with the LLM…");
  try {
    const { result } = await callLLM(
      { baseURL: pref("baseURL"), apiKey: pref("apiKey"), model: pref("model") },
      doc,
      signals,
      (url, init) => zfetch(url, { ...init, timeout: 180000 }),
    );
    return result;
  } catch (e) {
    Z().logError(e);
    report(`LLM error: ${String(e).slice(0, 120)}`);
    return undefined;
  }
}

// ---------------------------------------------------------------- documents

async function readPDF(attachment: any): Promise<DocData> {
  const Zotero = Z();
  const data = await Zotero.PDFWorker.getRecognizerData(attachment.id, true);
  let tail = "";
  if ((data?.totalPages ?? 0) > (data?.pages?.length ?? 0) && data.totalPages <= (pref<number>("maxPagesForTail") ?? 150)) {
    try {
      const ft = await Zotero.PDFWorker.getFullText(attachment.id, null, true);
      const pages = String(ft?.text ?? "").split("\f");
      tail = pages.slice(-3).join("\n").slice(-4000);
    } catch (e) {
      log(`Tail text failed: ${e}`);
    }
  }
  const path = await attachment.getFilePathAsync();
  return fromRecognizerData(data, tail, path ? path.split(/[\\/]/).pop() : undefined);
}

// ---------------------------------------------------------------- resolution

interface Resolved {
  translated?: Translated;
  pdfURL?: string;
}

async function resolveOnline(signals: Signals, report: (s: string) => void, urlHint?: string): Promise<Resolved> {
  const ids = signals.identifiers;
  const isNews = !!signals.newsSource;
  if (ids.DOI && !isNews) {
    report(`DOI ${ids.DOI}…`);
    const t = await translateIdentifier({ DOI: ids.DOI });
    if (t) return { translated: t };
  }
  if (ids.arXiv) {
    const t = await translateIdentifier({ arXiv: ids.arXiv });
    if (t) return { translated: t };
  }
  const url = urlHint ?? signals.margins.url ?? signals.newsSource?.url ?? (ids.HAL ? `https://hal.science/${ids.HAL}` : undefined);
  if (url && !/(…|\.\.\.)$/.test(url)) {
    report(`Reading ${url.slice(0, 60)}…`);
    const w = await translateURL(url);
    if (w.translated) return { translated: w.translated };
  }
  if (ids.ISBN) {
    report(`ISBN ${ids.ISBN}…`);
    const t = await translateIdentifier({ ISBN: ids.ISBN });
    if (t) return { translated: t };
  }
  return {};
}

function needsLLM(t: Translated | undefined): boolean {
  if (pref<boolean>("alwaysLLM")) return true;
  if (!t) return true;
  if (t.weak) return true;
  return ["Embedded Metadata", "unAPI", "COinS"].includes(t.translatorName);
}

// ---------------------------------------------------------------- enrichment

async function enrichEntities(draft: Draft) {
  if (!pref<boolean>("wikidata")) return;
  const store = await getStore();
  const names = new Set<string>();
  for (const c of draft.creators) if (c.value.kind === "org") names.add(c.value.name);
  for (const k of ["institution", "publisher", "university", "repository"]) if (draft.fields[k]) names.add(draft.fields[k].value);
  for (const n of names) {
    const e = store.find(n)?.entity;
    if (!e || e.qid || (e as any).wdChecked) continue;
    try {
      const wd = await wikidataLookup(e.name, getJSON, draft.fields.language?.value === "en" ? "en" : "fr");
      (e as any).wdChecked = true;
      if (wd) {
        e.qid = wd.qid;
        if (!e.acronym && wd.acronym) e.acronym = wd.acronym;
        log(`Wikidata ${wd.qid} for ${e.name}`);
      }
    } catch (err) {
      log(`Wikidata lookup failed for ${n}: ${err}`);
    }
  }
  // refresh acronym-dependent Extra line
  const first = draft.creators[0]?.value;
  if (first?.kind === "org" && !draft.extra.some((l) => l.startsWith("tex.shortauthor"))) {
    const e = store.find(first.name)?.entity;
    if (e?.acronym && mergePrefs().writeShortAuthor && !draft.creators.some((c) => c.value.kind === "person")) draft.extra.push(`tex.shortauthor: ${e.acronym}`);
  }
}

async function waybackLookup(draft: Draft) {
  if (!pref<boolean>("wayback")) return;
  const url = draft.fields.url?.value;
  if (!url || !["webpage", "newspaperArticle", "blogPost", "magazineArticle", "report", "document"].includes(draft.itemType)) return;
  try {
    const j = await getJSON(`https://archive.org/wayback/available?url=${encodeURIComponent(url)}`);
    const snap = j?.archived_snapshots?.closest;
    if (snap?.available && snap.url) draft.extra.push(`Archived: ${snap.url.replace(/^http:/, "https:")}`);
    else if (pref<boolean>("waybackSave")) {
      await zfetch(`https://web.archive.org/save/${url}`, { method: "GET", timeout: 60000 });
      draft.extra.push(`Archived: https://web.archive.org/web/${url}`);
    }
  } catch (e) {
    log(`Wayback lookup failed: ${e}`);
  }
}

// ---------------------------------------------------------------- applying

function creatorJSON(c: Draft["creators"][number]["value"], itemTypeID: number) {
  const Zotero = Z();
  let type = c.role;
  const tid = Zotero.CreatorTypes.getID(type);
  if (!tid || !Zotero.CreatorTypes.isValidForItemType(tid, itemTypeID)) {
    type = Zotero.CreatorTypes.getName(Zotero.CreatorTypes.getPrimaryIDForType(itemTypeID));
  }
  if (c.kind === "org") return { lastName: c.name, firstName: "", fieldMode: 1, creatorType: type };
  return { lastName: c.lastName, firstName: c.firstName, creatorType: type };
}

function setFieldSafe(item: any, field: string, value: string, extra: string[]): boolean {
  const Zotero = Z();
  const fid = Zotero.ItemFields.getID(field);
  if (fid && Zotero.ItemFields.isValidForType(fid, item.itemTypeID)) {
    item.setField(field, value);
    return true;
  }
  // try the base field mapping (e.g. "publisher" -> "institution")
  const mapped = fid ? Zotero.ItemFields.getFieldIDFromTypeAndBase(item.itemTypeID, fid) : null;
  if (mapped) {
    item.setField(Zotero.ItemFields.getName(mapped), value);
    return true;
  }
  if (["title", "abstractNote", "url", "accessDate", "language", "date"].includes(field)) return false;
  if (["DOI", "ISBN", "ISSN"].includes(field) || ["websiteTitle", "publicationTitle", "institution", "publisher", "reportNumber", "seriesTitle"].includes(field)) {
    extra.push(`${field}: ${value}`);
  }
  return false;
}

/**
 * Write a draft into `item` (new or existing).
 * mode "replace": draft values win; "fill": only empty fields are filled.
 */
async function writeDraft(item: any, draft: Draft, mode: "replace" | "fill") {
  const Zotero = Z();
  const itemTypeID = Zotero.ItemTypes.getID(draft.itemType) || Zotero.ItemTypes.getID("report");
  if (item.itemTypeID !== itemTypeID && (mode === "replace" || !item.id)) item.setType(itemTypeID);

  const extraLines: string[] = [];
  for (const [field, ev] of Object.entries(draft.fields)) {
    if (field === "extra") continue;
    if (mode === "fill" && item.getField(field, false, true)) continue;
    setFieldSafe(item, field, ev.value, extraLines);
  }
  if (draft.creators.length && (mode === "replace" || !item.getCreators().length)) {
    item.setCreators(draft.creators.map((c) => creatorJSON(c.value, itemTypeID)));
  }
  const oldExtra = String(item.getField("extra") || "").split("\n").filter(Boolean);
  const keys = new Set([...draft.extra, ...extraLines].map((l) => l.split(":")[0]));
  const kept = oldExtra.filter((l) => !keys.has(l.split(":")[0]) && !l.startsWith("GreyLit:"));
  item.setField("extra", [...kept, ...draft.extra, ...extraLines].join("\n"));
  for (const t of draft.tags) item.addTag(t, 0);
  if (!draft.tags.includes("_meta:review")) item.removeTag("_meta:review");
}

async function addEvidenceNote(parent: any, draft: Draft) {
  if (!pref<boolean>("evidenceNote")) return;
  const Zotero = Z();
  const note = new Zotero.Item("note");
  note.libraryID = parent.libraryID;
  note.parentID = parent.id;
  note.setNote(evidenceNoteHTML(draft, { model: llmConfigured() ? pref("model") : undefined, date: new Date().toISOString().slice(0, 16).replace("T", " ") }));
  await note.saveTx();
}

async function rememberWritten(item: any, draft: Draft) {
  const orgs = draft.creators.filter((c) => c.value.kind === "org").map((c) => (c.value as OrgCreator).name);
  const pf = fieldFor("publisher", draft.itemType);
  const publisher = pf ? draft.fields[pf]?.value : undefined;
  await recordWritten(item.key, orgs, publisher);
}

async function renameAttachment(attachment: any, parent: any) {
  const Zotero = Z();
  try {
    if (!Zotero.Attachments.shouldAutoRenameAttachment(attachment)) return;
    const originalTitle = attachment.getField("title");
    const base = Zotero.Attachments.getFileBaseNameFromItem(parent, { attachmentTitle: originalTitle });
    const ext = Zotero.Attachments.getCorrectFileExtension(attachment);
    await attachment.renameAttachmentFile(base + (ext ? "." + ext : ""), { overwrite: false, unique: true });
    attachment.setAutoAttachmentTitle();
    await attachment.saveTx();
  } catch (e) {
    log(`Rename failed: ${e}`);
  }
}

// ---------------------------------------------------------------- entry points

export type Reporter = (s: string) => void;

async function draftFromDoc(doc: DocData, signals: Signals, report: Reporter, urlHint?: string, preTranslated?: Translated) {
  const res: Resolved = preTranslated ? { translated: preTranslated } : await resolveOnline(signals, report, urlHint);
  const llm = needsLLM(res.translated) ? await runLLM(doc, signals, report) : undefined;
  const store = await getStore();
  const draft = buildDraft({
    signals,
    evidenceText: docTextForEvidence(doc, signals),
    translated: res.translated?.json,
    translatorName: res.translated?.weak ? "Embedded Metadata" : res.translated?.translatorName,
    llm,
    store,
    prefs: mergePrefs(),
  });
  if (res.translated) draft.log.unshift(`Translator: ${res.translated.translatorName}${res.translated.weak ? " (catalogue record, checked against the PDF)" : ""}.`);
  if (llm) draft.log.unshift(`LLM: ${pref("model")}.`);
  if (urlHint && !draft.fields.url) draft.fields.url = { value: urlHint, source: "user", confidence: "high" };
  await enrichEntities(draft);
  await waybackLookup(draft);
  await saveStore();
  return draft;
}

/** Standalone PDF -> new parent item. */
export async function processStandalonePDF(attachment: any, report: Reporter, urlHint?: string): Promise<any> {
  const Zotero = Z();
  if (!attachment.isPDFAttachment()) throw new Error("Not a PDF");
  report("Reading the PDF…");
  const doc = await readPDF(attachment);
  const signals = extractSignals(doc);
  if (!fullText(doc).trim()) throw new Error("No text layer (scanned PDF?): run OCR first.");

  if (isEuropresse(fullText(doc))) {
    const items = await processEuropresse(attachment, doc, report);
    if (items.length) return items[0];
    report("Europresse layout not recognised: falling back to the general method.");
  }

  const draft = await draftFromDoc(doc, signals, report, urlHint ?? (attachment.getField("url") || undefined));
  return createParentFromDraft(attachment, draft, report);
}

async function createParentFromDraft(attachment: any, draft: Draft, report: Reporter, attach = true): Promise<any> {
  const Zotero = Z();
  const parent = new Zotero.Item(draft.itemType);
  parent.libraryID = attachment.libraryID;
  await writeDraft(parent, draft, "replace");
  for (const cid of attachment.getCollections()) parent.addToCollection(cid);
  await parent.saveTx();
  applying.add(parent.id);
  try {
    if (attach) {
      await Zotero.DB.executeTransaction(async () => {
        attachment.parentID = parent.id;
        await attachment.save();
      });
      await renameAttachment(attachment, parent);
    }
    await addEvidenceNote(parent, draft);
    await rememberWritten(parent, draft);
  } finally {
    setTimeout(() => applying.delete(parent.id), 3000);
  }
  report(`✓ ${parent.getDisplayTitle()}`);
  return parent;
}

/** Europresse export: one item per article; the PDF goes under the first one. */
async function processEuropresse(attachment: any, doc: DocData, report: Reporter): Promise<any[]> {
  const Zotero = Z();
  report("Europresse export: reading articles…");
  let pages: EPPage[] = doc.pages.map((p) => ({ lines: p.lines.map((l) => ({ text: l.text, size: l.size })) }));
  if (doc.totalPages > doc.pages.length) {
    const ft = await Zotero.PDFWorker.getFullText(attachment.id, null, true);
    const textPages = String(ft?.text ?? "").split("\f");
    pages = pages.concat(textPages.slice(doc.pages.length).map((t) => ({ lines: t.split("\n").map((x) => ({ text: x })) })));
  }
  const articles = parseEuropresse(pages).filter((a) => a.title);
  if (!articles.length) return [];
  const store = await getStore();
  const created: any[] = [];
  for (const [i, a] of articles.entries()) {
    const draft = europresseDraft(a, store);
    if (articles.length > 1) draft.log.push(`Article ${i + 1} of ${articles.length} in this export.`);
    await waybackLookup(draft);
    const item = await createParentFromDraft(attachment, draft, report, i === 0);
    created.push(item);
  }
  if (created.length > 1) {
    // link the articles that share the export PDF
    await Zotero.DB.executeTransaction(async () => {
      for (const it of created.slice(1)) {
        it.addRelatedItem(created[0]);
        created[0].addRelatedItem(it);
        await it.save();
      }
      await created[0].save();
    });
  }
  await saveStore();
  report(`✓ ${created.length} article(s) from Europresse`);
  return created;
}

/** Existing regular item: re-extract from its PDF (or URL), replace metadata (undoable). */
export async function reprocessItem(item: any, report: Reporter): Promise<any> {
  const Zotero = Z();
  const att = await item.getBestAttachment();
  let draft!: Draft;
  if (att && att.isPDFAttachment()) {
    report("Reading the PDF…");
    const doc = await readPDF(att);
    if (isEuropresse(fullText(doc))) {
      let pages: EPPage[] = doc.pages.map((p) => ({ lines: p.lines.map((l) => ({ text: l.text, size: l.size })) }));
      const arts = parseEuropresse(pages).filter((a) => a.title);
      if (arts.length) draft = europresseDraft(arts[0], await getStore());
      else draft = await draftFromDoc(doc, extractSignals(doc), report, item.getField("url") || undefined);
    } else draft = await draftFromDoc(doc, extractSignals(doc), report, item.getField("url") || undefined);
  } else if (item.getField("url")) {
    const r = await draftFromURLPage(item.getField("url"), report);
    if (!r) throw new Error("Nothing found at the item's URL");
    draft = r.draft;
  } else throw new Error("No PDF or URL to read");
  applying.add(item.id);
  try {
    await writeDraft(item, draft, "replace");
    await item.saveTx({ undoAction: "undo-action-edit-metadata", undoActionArgs: { count: 1 } }).catch(async () => item.saveTx());
    await addEvidenceNote(item, draft);
    await rememberWritten(item, draft);
  } finally {
    setTimeout(() => applying.delete(item.id), 3000);
  }
  report(`✓ ${item.getDisplayTitle()}`);
  return item;
}

async function draftFromURLPage(url: string, report: Reporter): Promise<{ draft: Draft; pdfURL?: string } | null> {
  report(`Reading ${url.slice(0, 60)}…`);
  const w = await translateURL(url);
  if (!w.doc && !w.translated) return null;
  const doc = w.doc ? docFromHTML(w.doc, w.finalURL) : { info: {}, totalPages: 0, pages: [], tailText: "" };
  const signals = extractSignals(doc);
  signals.margins.url = w.finalURL;
  const pdfURL = w.doc ? findPDFLink(w.doc, w.finalURL) : undefined;
  const draft = await draftFromDoc(doc, signals, report, w.finalURL, w.translated ?? undefined);
  draft.fields.url = { value: w.finalURL, source: "user", confidence: "high" };
  draft.fields.accessDate = { value: new Date().toISOString().slice(0, 10), source: "now", confidence: "high" };
  return { draft, pdfURL };
}

/** Pasted DOI / ISBN / arXiv / HAL id / URL. */
export async function addFromInput(input: string, libraryID: number, collectionIDs: number[], report: Reporter): Promise<any[]> {
  const Zotero = Z();
  const text = input.trim();
  const created: any[] = [];

  const hal = text.match(/^(?:hal|halshs|tel|inria)-\d{8}(v\d+)?$/);
  const isURL = /^https?:\/\//i.test(text) || !!hal;
  if (!isURL) {
    const ids = Zotero.Utilities.extractIdentifiers(text);
    if (!ids.length) throw new Error("No DOI, ISBN, arXiv id, PMID, HAL id or URL recognised.");
    for (const id of ids) {
      report(`Looking up ${JSON.stringify(id)}…`);
      const t = await translateIdentifier(id);
      if (!t) {
        report(`Not found: ${JSON.stringify(id)}`);
        continue;
      }
      const store = await getStore();
      const empty = { info: {}, totalPages: 0, pages: [], tailText: "" };
      const draft = buildDraft({ signals: extractSignals(empty), evidenceText: "", translated: t.json, translatorName: t.translatorName, store, prefs: mergePrefs() });
      await enrichEntities(draft);
      await saveStore();
      const item = new Zotero.Item(draft.itemType);
      item.libraryID = libraryID;
      await writeDraft(item, draft, "replace");
      for (const c of collectionIDs) item.addToCollection(c);
      await item.saveTx();
      await rememberWritten(item, draft);
      created.push(item);
    }
    return created;
  }

  const url = hal ? `https://hal.science/${text}` : text;
  const [mime] = await Zotero.MIME.getMIMETypeFromURL(url).catch(() => [""]);
  if (/pdf/i.test(mime) || /\.pdf(\?|#|$)/i.test(url)) {
    report("Downloading PDF…");
    const att = await Zotero.Attachments.importFromURL({ libraryID, url, collections: collectionIDs, contentType: "application/pdf" });
    created.push(await processStandalonePDF(att, report, url));
    return created;
  }

  const r = await draftFromURLPage(url, report);
  if (!r) throw new Error("Could not load the page.");
  const item = new Zotero.Item(r.draft.itemType);
  item.libraryID = libraryID;
  await writeDraft(item, r.draft, "replace");
  for (const c of collectionIDs) item.addToCollection(c);
  await item.saveTx();
  if (r.pdfURL && pref<boolean>("downloadLinkedPDF")) {
    try {
      report("Attaching the linked PDF…");
      await Zotero.Attachments.importFromURL({ libraryID, url: r.pdfURL, parentItemID: item.id, contentType: "application/pdf" });
      // the landing page is often thin: re-read from the PDF when it was LLM-only
      if (llmConfigured() && r.draft.tags.includes("_meta:review")) await reprocessItem(item, report);
    } catch (e) {
      log(`PDF download failed: ${e}`);
    }
  }
  await addEvidenceNote(item, r.draft);
  await rememberWritten(item, r.draft);
  created.push(item);
  return created;
}

/** Cheap pass: normalise organisation names and dates on existing items (no LLM). */
export async function normalizeItem(item: any): Promise<boolean> {
  const Zotero = Z();
  if (!item.isRegularItem()) return false;
  const store = await getStore();
  let changed = false;
  const creators = item.getCreators().map((c: any) => {
    if (c.fieldMode !== 1 && c.firstName && looksLikeOrg(c.firstName, c.lastName)) {
      // "Trésor, Direction générale du" -> "Direction générale du Trésor"
      changed = true;
      const r = store.resolve(`${c.firstName} ${c.lastName}`);
      return { lastName: r.entity.name, firstName: "", fieldMode: 1, creatorType: c.creatorType };
    }
    const isOrg = c.fieldMode === 1;
    if (!isOrg) return c;
    const r = store.resolve(c.lastName);
    if (r.entity.name !== c.lastName) {
      changed = true;
      return { ...c, lastName: r.entity.name };
    }
    return c;
  });
  if (changed) item.setCreators(creators);
  const pubFieldID = Zotero.ItemFields.getFieldIDFromTypeAndBase(item.itemTypeID, "publisher");
  if (pubFieldID) {
    const name = Zotero.ItemFields.getName(pubFieldID);
    const v = item.getField(name);
    if (v) {
      const r = store.resolve(v);
      if (r.entity.name !== v) {
        item.setField(name, r.entity.name);
        changed = true;
      }
    }
  }
  const d = item.getField("date");
  if (d) {
    const nd = normalizeDateField(d);
    if (nd !== d && !/^\d{4}(-\d{2}){0,2}$/.test(d)) {
      item.setField("date", nd);
      changed = true;
    }
  }
  if (changed) {
    applying.add(item.id);
    await item.saveTx({ undoAction: "undo-action-edit-metadata", undoActionArgs: { count: 1 } }).catch(() => item.saveTx());
    setTimeout(() => applying.delete(item.id), 3000);
  }
  await saveStore();
  return changed;
}

export { delay };
