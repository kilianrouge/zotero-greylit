# GreyLit for Zotero 10

Metadata for grey literature: French institutional reports (ministries, inspections, agencies, central banks, NGOs, think tanks), web pages printed to PDF, newspaper articles, working papers, legal and parliamentary texts.

## Install

1. Download `greylit-x.y.z.xpi` from the [latest release](https://github.com/kilianrouge/zotero-greylit/releases/latest).
2. Zotero: Tools → Plugins → gear icon → *Install Plugin From File…* → choose the `.xpi`.
   Later versions arrive through Zotero's own update check (Tools → Plugins → gear → *Check for Updates*), which reads [`updates.json`](updates.json) in this repo.
3. Zotero → Settings → GreyLit: paste your Albert API key, click *Load models / test key*.
   Default model: `openweight-medium` (Gemma 4 31B on Albert). `gpt-oss-120b` (`openweight-large`) is the heavier alternative.

## Use

| Action | How |
|---|---|
| Drop a PDF | Runs automatically when Zotero's own recognition fails (setting *When a standalone PDF is added*) |
| Re-extract one or many items | Select, right-click → GreyLit → *Retrieve metadata* (undoable with Edit → Undo) |
| Paste a URL, DOI, ISBN, arXiv or HAL id | File or Tools → *Add Item from URL or Identifier (GreyLit)…*, or ⌘⌥G |
| Clean organisation names and dates | Right-click → GreyLit → *Normalise organisation names and dates* (no LLM) |
| Done checking an item | Right-click → GreyLit → *Mark metadata as reviewed* |
| Something went wrong | Tools → *Copy GreyLit Log*, paste it to me |

**Europresse exports** ("Documents sauvegardés") are parsed without the LLM: one item per article (title, author, source, date, URL, Europresse id, word count); the PDF goes under the first article and the others are linked as related items.

**Zotero's own guesses**: when Zotero's recognizer creates an item without a DOI, ISBN or arXiv id (it then guesses from the first page), GreyLit redoes it.

Items get the tag `_meta:auto`; uncertain ones also get `_meta:review`. A child note lists every field with its source (translator, regex, print margin, LLM) and the quoted passage it came from.

## Pipeline

1. **Read the PDF** with Zotero's PDF worker: first 5 pages with layout (font sizes, margins) plus the last pages (colophon).
2. **Deterministic signals**: browser print margins (URL, print date, page title), DOI, ISBN, ISSN (check digits verified), HAL, arXiv, NOR, ELI, French series numbers (IGEDD, CGAAER, IGF, AN, Sénat, Trésor-Éco, Insee, Dares, working papers), newspaper detection (domain, masthead, Europresse).
3. **Lookups with Zotero's translators**: DOI/arXiv search, the recovered URL (site translators: Le Monde, Mediapart, HAL…), ISBN catalogues.
4. **LLM (Albert)** only when no specific translator answered. The model must quote the passage for each field; values whose quote is not in the PDF are marked low confidence and the item is tagged for review.
5. **Merge and normalise**: APA-oriented placement, organisation names through the learned file, ISO dates, newspaper names, Wayback snapshot, `tex.shortauthor` for Better BibTeX.

## APA choices

- Inspection and parliamentary reports: signatories are authors, the inspection body or assembly goes in *Institution* (printed as publisher), the ordering ministry goes in Extra (`Commissioned by:`).
- Organisation-authored reports: the organisation is the author and *Institution* is left empty, since Zotero's APA style would otherwise print it twice. A sub-unit author (SDES, DG Trésor) gets its parent ministry as *Institution* when printed.
- Names are kept as printed at publication (MTE stays MTE); Wikidata ids group successive names of the same body.

## Organisations file

`<Zotero data dir>/greylit/entities.json` (or the path set in Settings, e.g. inside your Obsidian vault). No predefined list: entries are created as you import, linked to Wikidata only on exact matches, and corrected by your edits. Renaming "OCDE" to "OECD" on an item tagged `_meta:auto` makes OCDE an alias of OECD for future imports. The file is plain JSON and can be edited by hand (Tools → *Show GreyLit Organisations File*).

## Development

```
npm test          # vitest: parsers, signals, merge rules on fixtures
npm run typecheck
npm run build     # bundles src/ into addon/content/greylit.js and zips build/greylit-<version>.xpi
```

Releasing: `npm run release -- 0.4.0` sets the version, rewrites `updates.json`, runs the tests, builds and commits; then `git push`. A version change in `addon/manifest.json` on `main` triggers GitHub Actions, which builds the `.xpi`, tags `v0.4.0` and publishes the GitHub release. Zotero picks it up at its next update check.

`test/fixtures/real_europresse.pdf` is git-ignored (Europresse exports are licensed for personal use); the tests that need it are skipped when it is absent.

Debug from Tools → Developer → Run JavaScript: `Zotero.GreyLit.processStandalonePDF(item, Zotero.debug)`, `await Zotero.GreyLit.getStore()`. Logs are prefixed `[GreyLit]` in Help → Debug Output Logging.

Layout: `src/core/` is pure logic (tested in Node), `src/zotero/` talks to Zotero, `addon/` is the plugin shell (manifest, bootstrap, settings pane, strings).
