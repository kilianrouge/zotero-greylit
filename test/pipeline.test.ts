import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import { pdfDoc, textDoc } from "./pdfdoc";
import { extractSignals } from "../src/core/signals";
import { buildDraft } from "../src/core/merge";
import { EntityStore } from "../src/core/entities";
import { docTextForEvidence, buildUserPrompt, type LLMResult } from "../src/core/llm";

const F = (n: string) => `${__dirname}/fixtures/${n}`;

describe("browser print (Chrome)", async () => {
  const doc = await pdfDoc(F("chrome_print.pdf"));
  const sig = extractSignals(doc);
  it("recovers URL, access date, title from the margins", () => {
    expect(sig.margins.url).toBe("https://www.economie.gouv.fr/actualites/sobriete-energetique-plan-reduire-consommation");
    expect(sig.margins.accessDate).toBe("2026-12-03");
    expect(sig.margins.browser).toBe("chrome");
    expect(sig.margins.headerTitle).toMatch(/^Sobriété énergétique/);
    expect(sig.isBrowserPrint).toBe(true);
  });
  it("finds the on-page title from font size", () => {
    expect(sig.titleCandidate?.value).toBe("Sobriété énergétique : un plan pour réduire notre consommation d'énergie");
  });
  it("draft without network or LLM is a usable webpage", () => {
    const d = buildDraft({ signals: sig, evidenceText: docTextForEvidence(doc, sig), store: new EntityStore(), llm: { item_type: "webpage" } });
    expect(d.itemType).toBe("webpage");
    expect(d.fields.url.value).toContain("economie.gouv.fr");
    expect(d.fields.accessDate.value).toBe("2026-12-03");
    expect(d.tags).toContain("_meta:review"); // no author, no date
  });
});

describe("inspection report (CGAAER)", async () => {
  const doc = await pdfDoc(F("cgaaer.pdf"));
  const sig = extractSignals(doc);
  const ev = docTextForEvidence(doc, sig);
  // What a well-behaved model returns, plus one invented field to check it is caught
  const llm: LLMResult = {
    item_type: "report",
    title: { v: "Mise en gestion durable de la forêt française privée", q: "Mise en gestion durable", p: 1 },
    creators: [
      { kind: "person", family: "VINÇON", given: "Philippe", role: "author", q: "Philippe VINÇON, inspecteur général", p: 1 },
      { kind: "person", family: "Hubert", given: "Claire", role: "author", q: "Claire HUBERT, ingénieure générale", p: 1 },
      { kind: "person", family: "Parmentier", given: "Hervé", role: "author", q: "Hervé PARMENTIER", p: 1 },
    ],
    publisher: { v: "Conseil général de l'alimentation, de l'agriculture et des espaces ruraux", acronym: "CGAAER", q: "CONSEIL GÉNÉRAL DE L'ALIMENTATION, DE L'AGRICULTURE ET DES ESPACES RURAUX", p: 1 },
    commissioned_by: { v: "Ministère de l'Agriculture et de la Souveraineté alimentaire", q: "MINISTÈRE DE L'AGRICULTURE", p: 1 },
    date: { v: "2024-03", q: "Mars 2024", p: 1 },
    place: { v: "Lyon", q: "Lyon, le 4 mars", p: 1 }, // invented
    language: { v: "fr" },
  };
  const store = new EntityStore();
  const d = buildDraft({ signals: sig, evidenceText: ev, store, llm });
  it("signals", () => {
    expect(sig.identifiers.reportNumbers[0]).toMatchObject({ number: "23052", rule: "cgaaer" });
    expect(sig.isBrowserPrint).toBe(false);
  });
  it("persons as authors, body in Institution (APA)", () => {
    expect(d.itemType).toBe("report");
    expect(d.creators.map((c: any) => c.value.lastName)).toEqual(["Vinçon", "Hubert", "Parmentier"]);
    expect(d.fields.institution.value).toBe("Conseil général de l'alimentation, de l'agriculture et des espaces ruraux");
    expect(d.fields.reportNumber.value).toBe("23052");
    expect(d.fields.date.value).toBe("2024-03");
    expect(d.extra).toContain("Commissioned by: Ministère de l'Agriculture et de la Souveraineté alimentaire");
  });
  it("the invented place is flagged low confidence", () => {
    expect(d.fields.place.confidence).toBe("low");
    expect(d.fields.title.confidence).toBe("high");
  });
  it("the body is learned", () => {
    expect(store.find("CGAAER")?.entity.name).toMatch(/^Conseil général/);
  });
});

describe("Trésor-Éco note", async () => {
  const doc = await pdfDoc(F("tresor_eco.pdf"));
  const sig = extractSignals(doc);
  it("series, number, ISSN from the colophon", () => {
    expect(sig.identifiers.reportNumbers[0]).toMatchObject({ series: "Trésor-Éco", number: "356" });
    expect(sig.identifiers.ISSN).toBe("1777-8050");
  });
  it("translator output 'Trésor, Direction générale du' becomes one organisation, LLM fixes the type", () => {
    const translated = {
      itemType: "webpage", title: "Les enjeux économiques de la redistribution vers les familles",
      date: "2025-02-27T00:00:00;", websiteTitle: "Direction générale du Trésor", url: "https://www.tresor.economie.gouv.fr/Articles/2025/02/27/x",
      creators: [{ firstName: "Direction générale du", lastName: "Trésor", creatorType: "author" }],
    };
    const llm: LLMResult = {
      item_type: "report",
      creators: [
        { kind: "person", family: "DUPONT", given: "Marie", q: "Marie DUPONT", p: 1 },
        { kind: "person", family: "MARTIN", given: "Jean", q: "Jean MARTIN", p: 1 },
      ],
      publisher: { v: "Direction générale du Trésor", q: "Direction générale du Trésor", p: 1 },
      publisher_parent: { v: "Ministère de l'Économie, des Finances et de la Souveraineté industrielle et numérique", q: "Éditeur : Ministère de l'Économie", p: 99 },
      series: { v: "Trésor-Éco", q: "TRÉSOR-ÉCO n° 356", p: 1 },
      number: { v: "356", q: "TRÉSOR-ÉCO n° 356", p: 1 },
      date: { v: "2025-02", q: "Février 2025", p: 1 },
    };
    const d = buildDraft({ signals: sig, evidenceText: docTextForEvidence(doc, sig), translated, translatorName: "Embedded Metadata", llm, store: new EntityStore() });
    expect(d.itemType).toBe("report");
    expect(d.creators.map((c: any) => c.value.lastName)).toEqual(["Dupont", "Martin"]);
    expect(d.fields.institution.value).toBe("Direction générale du Trésor");
    expect(d.fields.seriesTitle.value).toBe("Trésor-Éco");
    expect(d.fields.reportNumber.value).toBe("356");
    expect(d.fields.date.value).toBe("2025-02-27"); // precise site date kept, consistent with "Février 2025"
  });
});

describe("translator quirks seen in the library", () => {
  it("'Committee, Prize' and affiliations listed as authors", () => {
    const translated = {
      itemType: "report", title: "Macroeconomic modelling in the Anthropocene", date: "2024-09-01",
      creators: [
        { firstName: "Yannis", lastName: "Dafermos", creatorType: "author" },
        { firstName: "School of Accounting, Finance and Economics", lastName: "University of Greenwich", creatorType: "author" },
        { firstName: "Maria", lastName: "Nikolaidi", creatorType: "author" },
        { lastName: "Pollination Group", fieldMode: 1, creatorType: "author" },
      ],
    };
    const d = buildDraft({ signals: extractSignals(textDoc("")), evidenceText: "", translated, translatorName: "Some Site", store: new EntityStore() });
    expect(d.creators.map((c: any) => c.value.lastName ?? c.value.name)).toEqual(["Dafermos", "Nikolaidi"]);
    const n = buildDraft({ signals: extractSignals(textDoc("")), evidenceText: "", translated: { itemType: "report", title: "x", creators: [{ firstName: "Prize", lastName: "Committee", creatorType: "author" }] }, translatorName: "X", store: new EntityStore() });
    expect(n.creators[0].value).toMatchObject({ kind: "org", name: "Prize Committee" });
  });
});

describe("Le Monde page PDF (Europresse 'page' download)", () => {
  const text = `36 | 0123\n0123\nMARDI 31 MAI 2022\nDans le discours qu'il a prononcé à Belfort, le 10 février, Emmanuel Macron a choisi\nÉCONOMIE | CHRONIQUE\npar jean-michel bezat\nLa France, le CIC\net la « rançon » d'Haïti\nSOBRIÉTÉ :\nL'INDISPENSABLE\nDÉBAT\nNous n'avons pas encore bien mesuré l'ampleur des bouleversements`;
  const doc = textDoc(text);
  const sig = extractSignals(doc);
  it("is detected as Le Monde from the 0123 masthead", () => {
    expect(sig.newsSource?.publication).toBe("Le Monde");
  });
  it("prompt carries the hint and layout", () => {
    expect(buildUserPrompt(doc, sig)).toContain("=== Page 1 ===");
  });
});

describe("APA placement for an organisation-authored report", () => {
  it("no named author: the body becomes author and Institution is left empty", () => {
    const doc = textDoc("ADEME\nAgence de la transition écologique\nTransition(s) 2050\nChoisir maintenant, agir pour le climat\nNovembre 2021");
    const sig = extractSignals(doc);
    const llm: LLMResult = {
      item_type: "report",
      title: { v: "Transition(s) 2050. Choisir maintenant, agir pour le climat", q: "Transition(s) 2050", p: 1 },
      publisher: { v: "Agence de la transition écologique", acronym: "ADEME", q: "Agence de la transition écologique", p: 1 },
      date: { v: "2021-11", q: "Novembre 2021", p: 1 },
    };
    const d = buildDraft({ signals: sig, evidenceText: docTextForEvidence(doc, sig), llm, store: new EntityStore() });
    expect(d.creators[0].value).toMatchObject({ kind: "org", name: "Agence de la transition écologique" });
    expect(d.fields.institution).toBeUndefined();
    expect(d.extra).toContain("tex.shortauthor: ADEME");
    expect(d.tags).not.toContain("_meta:review");
  });
});

describe("DG Trésor report (real file, no LLM)", async () => {
  const doc = await pdfDoc(F("real_dgt_adaptation.pdf"));
  const sig = extractSignals(doc);
  const d = buildDraft({ signals: sig, evidenceText: docTextForEvidence(doc, sig), store: new EntityStore() });
  it("cover title and date, drafting team from PDF properties", () => {
    expect(sig.titleCandidate?.value).toBe("Les enjeux économiques de l’adaptation au changement climatique");
    expect(sig.coverDate?.value).toBe("2026-12");
    expect(sig.infoAuthors.map((a) => a.lastName)).toEqual(["Rabier", "Tamokoue Kamga", "Taconet", "Chabrol", "Marquis"]);
    expect(d.itemType).toBe("report");
    expect(d.fields.date.value).toBe("2026-12");
    expect(d.creators.filter((c) => c.value.role === "contributor")).toHaveLength(5);
    expect(d.creators[0].value).toMatchObject({ kind: "org", name: "Direction générale du Trésor" });
    expect(d.tags).toContain("_meta:review"); // title from layout only, to be checked
  });
  it("the LLM prompt starts with the cover", () => {
    const p = buildUserPrompt(doc, sig);
    expect(p).toMatch(/\[\d+pt( bold)?\] Les enjeux/);
  });
  it("with an LLM answer: DG Trésor as group author, contributors kept", () => {
    const llm: LLMResult = {
      item_type: "report",
      title: { v: "Les enjeux économiques de l'adaptation au changement climatique", q: "Les enjeux économiques de l’adaptation au changement climatique", p: 2 },
      publisher: { v: "Direction générale du Trésor", acronym: "DG Trésor", q: "Direction générale du Trésor", p: 1 },
      publisher_parent: { v: "Ministère de l'Économie, des Finances et de la Souveraineté industrielle, énergétique et numérique", q: "MINISTÈRE DE L'ÉCONOMIE", p: 1 },
      date: { v: "2026-12", q: "Décembre 2026", p: 1 },
    };
    const d2 = buildDraft({ signals: sig, evidenceText: docTextForEvidence(doc, sig), llm, store: new EntityStore() });
    expect(d2.creators[0].value).toMatchObject({ kind: "org", name: "Direction générale du Trésor", role: "author" });
    expect(d2.creators.filter((c) => c.value.role === "contributor")).toHaveLength(5);
    expect(d2.fields.institution.value).toMatch(/^Ministère de l'Économie/);
    expect(d2.tags).not.toContain("_meta:review");
  });
});

if (existsSync(F("real_europresse.pdf"))) describe("Europresse draft", async () => {
  const { parseEuropresse } = await import("../src/core/europresse");
  const { europresseDraft } = await import("../src/core/merge");
  const doc = await pdfDoc(F("real_europresse.pdf"));
  const a = parseEuropresse(doc.pages.map((p) => ({ lines: p.lines.map((l) => ({ text: l.text, size: l.size })) })))[0];
  const d = europresseDraft(a, new EntityStore());
  it("is a complete newspaper article", () => {
    expect(d.itemType).toBe("newspaperArticle");
    expect(d.fields.title.value).toBe("Tout savoir sur la dette");
    expect(d.fields.publicationTitle.value).toBe("Le Monde diplomatique");
    expect(d.fields.date.value).toBe("2026-11-30");
    expect(d.fields.url.value).toBe("https://www.monde-diplomatique.fr/2026/12/LAMBERT/70261");
    expect(d.creators[0].value).toMatchObject({ lastName: "Lemoine", firstName: "Benjamin" });
    expect(d.tags).not.toContain("_meta:review");
  });
});

describe("cover organisations (no LLM)", async () => {
  it("DG Trésor report: DG Trésor is the group author", async () => {
    const doc = await pdfDoc(F("real_dgt_adaptation.pdf"));
    const sig = extractSignals(doc);
    expect(sig.coverOrgs.map((o) => o.value)).toContain("Direction générale du Trésor");
    const d = buildDraft({ signals: sig, evidenceText: docTextForEvidence(doc, sig), store: new EntityStore() });
    expect(d.creators[0].value).toMatchObject({ kind: "org", name: "Direction générale du Trésor", role: "author" });
    expect(d.fields.title.value).toMatch(/^Les enjeux économiques/);
    expect(d.fields.date.value).toBe("2026-12");
  });
  it("CGAAER cover: council publishes, ministry is the parent", async () => {
    const doc = await pdfDoc(F("cgaaer.pdf"));
    const sig = extractSignals(doc);
    expect(sig.coverOrgs.map((o) => o.value)).toEqual([
      "Ministère de l'agriculture et de la souveraineté alimentaire",
      "Conseil général de l'alimentation, de l'agriculture et des espaces ruraux",
    ]);
  });
  it("no organisation invented from a title", () => {
    const sig = extractSignals(textDoc("Le service public de la donnée\nUne étude prospective\nMars 2025"));
    expect(sig.coverOrgs.length).toBeLessThanOrEqual(1);
  });
});
