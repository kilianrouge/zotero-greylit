// Shared types for the GreyLit pipeline. Pure data, no Zotero dependency.

export interface Line {
  text: string;
  /** distance from top of page to top of line (pt) */
  yTop: number;
  /** distance from top of page to bottom of line (pt) */
  yBottom: number;
  x0: number;
  x1: number;
  size: number;
  bold: boolean;
}

export interface Page {
  width: number;
  height: number;
  lines: Line[];
}

export interface DocData {
  /** PDF Info dictionary (Title, Author, Creator, Producer, CreationDate...) */
  info: Record<string, string>;
  totalPages: number;
  /** first pages, with layout */
  pages: Page[];
  /** plain text of the last pages (colophon, legal mentions) */
  tailText: string;
  fileName?: string;
}

export type Confidence = "high" | "medium" | "low";

export interface Evidenced<T = string> {
  value: T;
  source: string; // "translator:<name>", "llm", "regex:<rule>", "pdf-info", "print-margin", "user"
  evidence?: string;
  page?: number;
  confidence: Confidence;
}

export interface PersonCreator {
  kind: "person";
  lastName: string;
  firstName: string;
  role: CreatorRole;
}

export interface OrgCreator {
  kind: "org";
  name: string;
  acronym?: string;
  role: CreatorRole;
}

export type Creator = PersonCreator | OrgCreator;
export type CreatorRole = "author" | "editor" | "contributor" | "seriesEditor";

/** Neutral draft: field keys are Zotero *base* field names where possible. */
export interface Draft {
  itemType: string;
  fields: Record<string, Evidenced>;
  creators: Evidenced<Creator>[];
  extra: string[];
  tags: string[];
  notes: string[];
  /** human-readable log of what each step did */
  log: string[];
}

export interface PrintMargins {
  url?: string;
  accessDate?: string; // ISO
  headerTitle?: string;
  browser?: "chrome" | "firefox" | "safari" | "edge" | "unknown";
}

export interface Signals {
  margins: PrintMargins;
  isBrowserPrint: boolean;
  identifiers: Identifiers;
  titleCandidate?: { value: string; page: number };
  newsSource?: { kind: "europresse" | "site-export"; publication?: string; url?: string };
  language?: string;
  urlsInText: string[];
  /** persons listed in the PDF properties (Author field) */
  infoAuthors: { lastName: string; firstName: string }[];
  /** a short line on the cover that is only a date ("Décembre 2026") */
  coverDate?: { value: string; evidence: string };
  /** organisation names printed on the cover, top to bottom */
  coverOrgs: { value: string; evidence: string }[];
}

export interface Identifiers {
  DOI?: string;
  ISBN?: string;
  ISSN?: string;
  arXiv?: string;
  HAL?: string;
  NOR?: string;
  ELI?: string;
  reportNumbers: { series?: string; number: string; rule: string; evidence: string }[];
}
