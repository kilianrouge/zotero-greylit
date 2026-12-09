import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import { pdfDoc, recognizerData } from "./pdfdoc";
import { parseEuropresse, pagesFromText, isEuropresse } from "../src/core/europresse";

const F = `${__dirname}/fixtures/real_europresse.pdf`;

// The export is licensed for personal use only and is not in the public repo.
if (existsSync(F)) describe("Europresse export (real file)", async () => {
  const doc = await pdfDoc(F);
  const { allText } = await recognizerData(F);
  const expected = {
    title: "Tout savoir sur la dette",
    authors: [{ lastName: "Lemoine", firstName: "Benjamin" }],
    publicationTitle: "Le Monde diplomatique",
    sourceName: "Le Monde diplomatique (site web)",
    online: true,
    date: "2026-11-30",
    words: 2005,
    url: "https://www.monde-diplomatique.fr/2026/12/LAMBERT/70261",
    startPage: 3,
  };
  it("is detected", () => expect(isEuropresse(allText.join("\n"))).toBe(true));
  it("with layout (font sizes)", () => {
    const arts = parseEuropresse(doc.pages.map((p) => ({ lines: p.lines.map((l) => ({ text: l.text, size: l.size })) })));
    expect(arts).toHaveLength(1);
    expect(arts[0]).toMatchObject(expected);
  });
  it("from plain text only", () => {
    const arts = parseEuropresse(pagesFromText(allText.join("\f")));
    expect(arts).toHaveLength(1);
    expect(arts[0]).toMatchObject(expected);
  });
  it("from paragraph-joined text (Zotero full-text style)", () => {
    // pdf-worker joins wrapped lines of a paragraph with spaces
    const para = allText.map((p) => p.replace(/(https?:\/\/\S+)\n(\S+)/, "$1 $2")).join("\f");
    const arts = parseEuropresse(pagesFromText(para));
    expect(arts[0].url).toBe(expected.url);
  });
});

describe("Europresse detection and author parsing (no fixture needed)", () => {
  it("detects the export footer", () => {
    expect(isEuropresse("Documents sauvegardés par ENPC Lundi 7 décembre 2026\nService fourni par CEDROM-SNi Inc.")).toBe(true);
    expect(isEuropresse("Rapport annuel 2025")).toBe(false);
  });
  it("splits author lines", async () => {
    const { parseAuthors } = await import("../src/core/europresse");
    expect(parseAuthors("Par Jean-Michel BEZAT et Marie Dupont")).toEqual([
      { lastName: "Bezat", firstName: "Jean-Michel" },
      { lastName: "Dupont", firstName: "Marie" },
    ]);
  });
});
