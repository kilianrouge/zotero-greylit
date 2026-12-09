// Learned authority file for organisations.
// No predefined list: entries are created as documents are processed, enriched
// from Wikidata when an exact match exists, and corrected by the user's own
// edits (editing "OCDE" into "OECD" on an item teaches the alias).

import { fixOrgCase, isAcronym, matchKey } from "./text";

export interface Entity {
  id: string;
  /** preferred printed form, as it should appear in references */
  name: string;
  acronym?: string;
  /** Wikidata QID; entities sharing a QID are the same body under different names */
  qid?: string;
  aliases: string[];
  parent?: string; // id of parent entity
  uses: number;
  /** "auto" = created by the plugin; "user" = confirmed or edited by the user */
  status: "auto" | "user";
  updated: string;
}

export interface EntityFile {
  version: 1;
  entities: Entity[];
}

export interface Resolution {
  entity: Entity;
  matchedBy: "name" | "alias" | "acronym" | "new";
}

let counter = 0;
const newId = () => `e${Date.now().toString(36)}${(counter++).toString(36)}`;
const today = () => new Date().toISOString().slice(0, 10);

export class EntityStore {
  entities: Entity[];
  private byKey = new Map<string, Entity>();
  private byAcronym = new Map<string, Entity[]>();

  constructor(file?: EntityFile) {
    this.entities = file?.entities ?? [];
    this.reindex();
  }

  reindex() {
    this.byKey.clear();
    this.byAcronym.clear();
    for (const e of this.entities) {
      for (const n of [e.name, ...e.aliases]) {
        const k = matchKey(n);
        if (k && !this.byKey.has(k)) this.byKey.set(k, e);
      }
      if (e.acronym) {
        const k = e.acronym.replace(/\./g, "").toUpperCase();
        const list = this.byAcronym.get(k) ?? [];
        list.push(e);
        this.byAcronym.set(k, list);
      }
    }
  }

  toJSON(): EntityFile {
    return { version: 1, entities: this.entities };
  }

  get(id: string) {
    return this.entities.find((e) => e.id === id);
  }

  /** Look up without creating. */
  find(raw: string, acronym?: string): Resolution | null {
    const name = raw.trim();
    if (!name) return null;
    const k = matchKey(name);
    const hit = this.byKey.get(k);
    if (hit) return { entity: hit, matchedBy: matchKey(hit.name) === k ? "name" : "alias" };
    // Acronyms are only used when the printed name IS an acronym: a full name that
    // shares an acronym with a known body is a different body (CAE, CAE...).
    const acr = isAcronym(name) ? name : undefined;
    if (acr) {
      const list = this.byAcronym.get(acr.replace(/\./g, "").toUpperCase());
      // acronyms are ambiguous: only accept if unique
      if (list && list.length === 1) return { entity: list[0], matchedBy: "acronym" };
    }
    // "Banque de France (BdF)" style
    const paren = name.match(/^(.*?)\s*\(([^)]{2,12})\)\s*$/);
    if (paren) return this.find(paren[1]);
    return null;
  }

  /** Resolve a printed organisation name, creating an entity when unknown. */
  resolve(raw: string, acronym?: string): Resolution {
    const found = this.find(raw, acronym);
    if (found) {
      found.entity.uses++;
      if (acronym && !found.entity.acronym) {
        found.entity.acronym = acronym;
        this.reindex();
      }
      // remember new spelling variants as aliases
      if (found.matchedBy !== "name" && !isAcronym(raw) && !found.entity.aliases.some((a) => a === raw.trim())) {
        found.entity.aliases.push(raw.trim());
        this.reindex();
      }
      return found;
    }
    let name = fixOrgCase(raw.trim());
    let acr = acronym;
    const paren = name.match(/^(.*?)\s*\(([^)]{2,12})\)\s*$/);
    if (paren && isAcronym(paren[2])) {
      name = paren[1];
      acr = acr ?? paren[2];
    }
    const e: Entity = {
      id: newId(),
      name,
      acronym: acr,
      aliases: raw.trim() !== name ? [raw.trim()] : [],
      uses: 1,
      status: "auto",
      updated: today(),
    };
    this.entities.push(e);
    this.reindex();
    return { entity: e, matchedBy: "new" };
  }

  /**
   * The user replaced `from` with `to` on an item: make `from` an alias of `to`'s
   * entity (merging entities if both existed).
   */
  learnCorrection(from: string, to: string): Entity {
    const target = this.find(to)?.entity ?? this.resolve(to).entity;
    // the user's spelling becomes the preferred form
    if (matchKey(target.name) !== matchKey(to)) {
      target.aliases.push(target.name);
      target.name = to.trim();
    } else {
      target.name = to.trim();
    }
    const source = this.find(from)?.entity;
    if (source && source !== target) {
      target.aliases.push(source.name, ...source.aliases);
      target.acronym = target.acronym ?? source.acronym;
      target.qid = target.qid ?? source.qid;
      target.uses += source.uses;
      this.entities = this.entities.filter((e) => e !== source);
      for (const e of this.entities) if (e.parent === source.id) e.parent = target.id;
    } else if (!source) {
      target.aliases.push(from.trim());
    }
    target.aliases = Array.from(new Set(target.aliases.filter((a) => matchKey(a) !== matchKey(target.name))));
    target.status = "user";
    target.updated = today();
    this.reindex();
    return target;
  }

  setParent(child: Entity, parent: Entity) {
    if (child.id !== parent.id) child.parent = parent.id;
  }

  /** Other names of the same body (same QID), e.g. successive ministry names. */
  siblings(e: Entity): Entity[] {
    if (!e.qid) return [];
    return this.entities.filter((x) => x.qid === e.qid && x !== e);
  }
}

// ---------- Wikidata enrichment (network function injected) ----------

export type GetJSON = (url: string) => Promise<any>;

/**
 * Find a Wikidata item whose label or alias matches exactly, and read its
 * French short name (P1813). Conservative: no match is better than a wrong one.
 */
export async function wikidataLookup(name: string, getJSON: GetJSON, lang = "fr"): Promise<{ qid: string; acronym?: string; label: string } | null> {
  const key = matchKey(name);
  const url =
    "https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&type=item&limit=7" +
    `&language=${lang}&uselang=${lang}&search=${encodeURIComponent(name)}`;
  const res = await getJSON(url);
  const cands = (res?.search ?? []).filter((c: any) => {
    const labels = [c.label, c.match?.text, ...(c.aliases ?? [])].filter(Boolean);
    return labels.some((l: string) => matchKey(l) === key);
  });
  if (cands.length !== 1) return null;
  const qid = cands[0].id;
  const ent = await getJSON(`https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=claims|labels&ids=${qid}`);
  const claims = ent?.entities?.[qid]?.claims ?? {};
  // reject people and places
  const p31: string[] = (claims.P31 ?? []).map((c: any) => c.mainsnak?.datavalue?.value?.id).filter(Boolean);
  if (p31.includes("Q5") || p31.includes("Q515") || p31.includes("Q6256")) return null;
  let acronym: string | undefined;
  for (const c of claims.P1813 ?? []) {
    const v = c.mainsnak?.datavalue?.value;
    if (v?.language === lang || (!acronym && v?.language === "mul")) acronym = v.text;
  }
  const label = ent?.entities?.[qid]?.labels?.[lang]?.value ?? cands[0].label;
  return { qid, acronym, label };
}
