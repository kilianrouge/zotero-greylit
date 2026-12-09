import { describe, it, expect } from "vitest";
import { parseDate } from "../src/core/dates";
import { findIdentifiers, findISSN } from "../src/core/identifiers";
import { fixNameCase, fixOrgCase, matchKey } from "../src/core/text";
import { EntityStore } from "../src/core/entities";
import { normalizePublicationTitle } from "../src/core/news";
import { evidenceScore, parseLLMJSON } from "../src/core/llm";

describe("dates", () => {
  it.each([
    ["Mai 2014", "2014-05"], ["Juin 2016", "2016-06"], ["01/2024", "2024-01"], ["MARDI 31 MAI 2022", "2022-05-31"],
    ["31/05/2022", "2022-05-31"], ["Publié le 6 octobre 2022", "2022-10-06"], ["2025-02-27T00:00:00;", "2025-02-27"],
    ["March 5, 2024", "2024-03-05"], ["1er décembre 2023", "2023-12-01"], ["Février 2025", "2025-02"], ["no date", null],
  ])("%s -> %s", (s, e) => expect(parseDate(s)).toBe(e));
});

describe("identifiers", () => {
  it("finds DOI, ISBN, HAL, NOR", () => {
    const ids = findIdentifiers("doi: 10.1016/j.ecolecon.2023.107890.\nISBN 978-2-11-157389-5\nhal-04123456v2\nNOR : TREL2301234A");
    expect(ids.DOI).toBe("10.1016/j.ecolecon.2023.107890");
    expect(ids.HAL).toBe("hal-04123456");
    expect(ids.NOR).toBe("TREL2301234A");
  });
  it("rejects invalid ISBN check digits", () => {
    expect(findIdentifiers("ISBN 978-2-11-157389-6").ISBN).toBeUndefined();
    expect(findIdentifiers("ISBN 978-2-11-157389-5").ISBN).toBe("9782111573895");
  });
  it("ISSN with check digit", () => {
    expect(findISSN("ISSN 1777-8050 (version imprimée)")).toBe("1777-8050");
    expect(findISSN("ISSN 1777-8051")).toBeUndefined();
  });
  it("series numbers", () => {
    expect(findIdentifiers("TRÉSOR-ÉCO n° 356 • Février 2025").reportNumbers[0]).toMatchObject({ number: "356", series: "Trésor-Éco" });
    expect(findIdentifiers("Rapport CGAAER n° 23052").reportNumbers[0]).toMatchObject({ number: "23052", rule: "cgaaer" });
    expect(findIdentifiers("Rapport n° 014567-01 établi par").reportNumbers[0]).toMatchObject({ number: "014567-01", rule: "igedd" });
    expect(findIdentifiers("Document de travail n° 912").reportNumbers[0]).toMatchObject({ number: "912", series: "Document de travail" });
    expect(findIdentifiers("Insee Première n° 1987").reportNumbers[0]).toMatchObject({ number: "1987", series: "Insee Première" });
  });
});

describe("text", () => {
  it("name case", () => {
    expect(fixNameCase("VINÇON")).toBe("Vinçon");
    expect(fixNameCase("LE GALL")).toBe("Le Gall");
    expect(fixNameCase("DE LA TOUR")).toBe("de La Tour");
    expect(fixNameCase("Dupont")).toBe("Dupont");
  });
  it("org case", () => {
    expect(fixOrgCase("CONSEIL GÉNÉRAL DE L'ALIMENTATION")).toBe("Conseil général de l'alimentation");
    expect(fixOrgCase("ADEME")).toBe("ADEME");
  });
  it("match keys ignore accents and articles", () => {
    expect(matchKey("L'Agence de la transition écologique")).toBe(matchKey("agence de la Transition Ecologique"));
  });
});

describe("entity store", () => {
  it("creates, matches variants and acronyms, learns corrections", () => {
    const s = new EntityStore();
    const a = s.resolve("Agence de la transition écologique (ADEME)");
    expect(a.matchedBy).toBe("new");
    expect(a.entity.name).toBe("Agence de la transition écologique");
    expect(a.entity.acronym).toBe("ADEME");
    expect(s.resolve("ADEME").entity).toBe(a.entity);
    expect(s.resolve("L'Agence de la Transition écologique").entity).toBe(a.entity);
    expect(s.resolve("Agence de la transition ecologique - ADEME").entity).toBe(a.entity);
    const o = s.resolve("OCDE");
    expect(o.matchedBy).toBe("new");
    s.learnCorrection("OCDE", "OECD");
    expect(s.resolve("OCDE").entity.name).toBe("OECD");
    expect(s.entities.filter((e) => e.name === "OCDE").length).toBe(0);
  });
  it("ambiguous acronyms are not matched", () => {
    const s = new EntityStore();
    s.resolve("Conseil d'analyse économique", "CAE");
    s.resolve("Caisse des affaires étrangères", "CAE");
    expect(s.find("CAE")).toBeNull();
  });
});

describe("news & llm helpers", () => {
  it("publication names", () => {
    expect(normalizePublicationTitle("lemonde.fr")).toBe("Le Monde");
    expect(normalizePublicationTitle("Le Monde.fr", "https://www.lemonde.fr/a")).toBe("Le Monde");
    expect(normalizePublicationTitle("Revue X")).toBe("Revue X");
  });
  it("parses fenced JSON and checks evidence", () => {
    const r = parseLLMJSON('Here:\n```json\n{"item_type":"report","title":"Rapport"}\n```');
    expect(r.title?.v).toBe("Rapport");
    expect(evidenceScore("Rapport CGAAER n° 23052", "bla\nRapport  CGAAER n°\n23052 bla")).toBe(1);
    expect(evidenceScore("Rapport IGF n° 99", "rien à voir")).toBe(0);
  });
});
