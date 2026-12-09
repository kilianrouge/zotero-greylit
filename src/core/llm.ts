// LLM extraction (Albert API or any OpenAI-compatible endpoint).
// The model must return, for every field, the passage it read it from.
// Fields whose passage cannot be found in the document are downgraded.

import type { DocData, Signals } from "./types";
import { fullText, layoutText } from "./docdata";
import { looseText, truncate } from "./text";

export interface LLMConfig {
  baseURL: string; // e.g. https://albert.api.etalab.gouv.fr/v1
  apiKey: string;
  model: string;
  timeoutMs?: number;
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export interface LLMField {
  v: string;
  q?: string; // quoted evidence
  p?: number; // page
}

export interface LLMCreator {
  kind: "person" | "org";
  family?: string;
  given?: string;
  name?: string;
  acronym?: string;
  role?: "author" | "editor" | "contributor";
  q?: string;
  p?: number;
}

export interface LLMResult {
  item_type?: string;
  title?: LLMField;
  short_title?: LLMField;
  creators?: LLMCreator[];
  publisher?: LLMField & { acronym?: string };
  publisher_parent?: LLMField & { acronym?: string };
  commissioned_by?: LLMField;
  date?: LLMField;
  number?: LLMField;
  series?: LLMField;
  genre?: LLMField;
  place?: LLMField;
  container?: LLMField;
  section?: LLMField;
  pages?: LLMField;
  url?: LLMField;
  language?: LLMField;
  abstract?: LLMField;
  notes?: string;
}

export const ITEM_TYPES = [
  "report", "webpage", "newspaperArticle", "magazineArticle", "blogPost", "journalArticle",
  "book", "bookSection", "thesis", "presentation", "statute", "bill", "hearing", "case",
  "document", "preprint", "dataset", "manuscript", "letter", "interview", "podcast", "videoRecording",
];

export const SYSTEM_PROMPT = `You extract bibliographic metadata from grey literature (French and international institutional reports, working papers, policy briefs, parliamentary and inspection reports, legal texts, web pages printed to PDF, newspaper articles including Europresse exports).

Rules:
- Use ONLY what is printed in the document. Never guess. If a field is not printed, omit it.
- For every field give "q": a short verbatim quote (max 120 characters) from the document that contains the value, and "p": the page number (or "tail" -> use 99, "margin" -> use 0).
- Organisations: write the full name with French typographic conventions (e.g. "Ministère de la Transition écologique", "Inspection générale de l'environnement et du développement durable", "Banque de France"), keep the name as printed at the time of publication (do not modernise), and give the acronym if printed.
- Persons: split family and given names; fix ALL-CAPS family names to normal case ("VINÇON" -> "Vinçon").
- Inspection or parliamentary reports: the persons who signed are creators (role "author"); the inspection body or assembly is "publisher"; the ministry that ordered the report is "commissioned_by".
- A report written by an organisation without named persons: the organisation is the single creator (kind "org") AND the publisher.
- A sub-unit (e.g. SDES, DG Trésor) belongs in "publisher" and its parent ministry in "publisher_parent" when printed.
- "number" is the report/working-paper/issue number, "series" its collection (e.g. "Document de travail", "Trésor-Éco", "Insee Première", "Thema"), "genre" the document kind as printed (e.g. "Rapport d'information", "Note d'analyse", "Avis", "Policy brief").
- News articles: "container" is the newspaper name, "section" the rubric, "pages" the printed page.
- Web pages: "container" is the website name.
- Dates: ISO format (YYYY-MM-DD, YYYY-MM or YYYY) of publication, not of printing. For web pages printed from a browser, ignore the print date in the margin.
- "abstract": copy the summary paragraph verbatim if one is printed (résumé, synthèse, abstract, chapeau), max 1500 characters; otherwise omit.
- "language": ISO 639-1 code.
- "item_type": one of ${ITEM_TYPES.join(", ")}.
Return a single JSON object, no commentary.`;

const SCHEMA_HINT = `JSON shape:
{"item_type": "report",
 "title": {"v": "...", "q": "...", "p": 1},
 "short_title": {"v": "...", "q": "...", "p": 1},
 "creators": [{"kind": "person", "family": "...", "given": "...", "role": "author", "q": "...", "p": 1},
              {"kind": "org", "name": "...", "acronym": "...", "role": "author", "q": "...", "p": 1}],
 "publisher": {"v": "...", "acronym": "...", "q": "...", "p": 1},
 "publisher_parent": {"v": "...", "acronym": "...", "q": "...", "p": 2},
 "commissioned_by": {"v": "...", "q": "...", "p": 3},
 "date": {"v": "2024-05", "q": "Mai 2024", "p": 1},
 "number": {...}, "series": {...}, "genre": {...}, "place": {...},
 "container": {...}, "section": {...}, "pages": {...}, "url": {...},
 "language": {"v": "fr"},
 "abstract": {"v": "...", "p": 2}}`;

export function buildUserPrompt(doc: DocData, signals: Signals): string {
  const parts: string[] = [];
  const info = Object.entries(doc.info)
    .filter(([k, v]) => v && ["Title", "Author", "Subject", "Creator", "Producer", "CreationDate", "Keywords"].includes(k))
    .map(([k, v]) => `${k}: ${truncate(String(v), 200)}`);
  if (info.length) parts.push(`=== PDF properties ===\n${info.join("\n")}`);
  if (doc.fileName) parts.push(`=== File name ===\n${doc.fileName}`);
  const m = signals.margins;
  if (m.url || m.headerTitle || m.accessDate) {
    parts.push(`=== Browser print margins (page 0) ===\n${[m.headerTitle, m.url, m.accessDate && `printed ${m.accessDate}`].filter(Boolean).join("\n")}`);
  }
  if (signals.newsSource?.kind === "europresse") parts.push("=== Hint ===\nThis is a Europresse export of a press article.");
  parts.push(layoutText(doc));
  if (doc.tailText.trim()) parts.push(`=== Last pages (page 99) ===\n${truncate(doc.tailText.trim(), 2500)}`);
  parts.push(SCHEMA_HINT);
  return parts.join("\n\n");
}

export function parseLLMJSON(raw: string): LLMResult {
  let t = raw.trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) t = fence[1];
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("No JSON object in model output");
  const obj = JSON.parse(t.slice(start, end + 1));
  // tolerate plain strings instead of {v}
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "string" && k !== "item_type" && k !== "notes") obj[k] = { v };
  }
  return obj as LLMResult;
}

export async function callLLM(cfg: LLMConfig, doc: DocData, signals: Signals, fetchFn: FetchLike): Promise<{ result: LLMResult; raw: string }> {
  const body = {
    model: cfg.model,
    temperature: 0,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: buildUserPrompt(doc, signals) },
    ],
  };
  const url = cfg.baseURL.replace(/\/+$/, "") + "/chat/completions";
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${cfg.apiKey}` };
  let res = await fetchFn(url, { method: "POST", headers, body: JSON.stringify(body) });
  if (!res.ok && res.status === 400) {
    // some models reject response_format; retry without it
    delete (body as any).response_format;
    res = await fetchFn(url, { method: "POST", headers, body: JSON.stringify(body) });
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`LLM HTTP ${res.status}: ${truncate(text, 300)}`);
  const json = JSON.parse(text);
  const raw = json.choices?.[0]?.message?.content ?? "";
  return { result: parseLLMJSON(raw), raw };
}

/** Is the quoted evidence actually in the document? Returns 1 (exact), 0.5 (most words), 0 (no). */
export function evidenceScore(quote: string | undefined, docText: string): number {
  if (!quote) return 0;
  const q = looseText(quote);
  if (q.length < 2) return 0;
  const d = looseText(docText);
  if (d.includes(q)) return 1;
  const words = q.split(" ").filter((w) => w.length > 2);
  if (!words.length) return 0;
  const hit = words.filter((w) => d.includes(w)).length / words.length;
  return hit >= 0.8 ? 0.5 : 0;
}

/** Does the value itself (or its words) occur in the evidence or the document? */
export function valueSupported(value: string, quote: string | undefined, docText: string): boolean {
  const v = looseText(value);
  const hay = looseText((quote ?? "") + " " + docText);
  if (hay.includes(v)) return true;
  const words = v.split(" ").filter((w) => w.length > 3);
  if (!words.length) return true;
  return words.filter((w) => hay.includes(w)).length / words.length >= 0.7;
}

export function docTextForEvidence(doc: DocData, signals: Signals): string {
  const m = signals.margins;
  return [fullText(doc), m.url ?? "", m.headerTitle ?? "", ...Object.values(doc.info)].join("\n");
}
