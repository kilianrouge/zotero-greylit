// Automatic processing of new standalone PDFs, a serial job queue with a
// progress window, and learning from the user's corrections.
/* eslint-disable @typescript-eslint/no-explicit-any */

import { Z, log, logError, pref } from "./env";
import { applying, normalizeItem, processStandalonePDF, reprocessItem, type Reporter } from "./pipeline";
import { getStore, getWritten, recordWritten, saveStore } from "./storage";

// ---------------------------------------------------------------- job queue

let chain: Promise<any> = Promise.resolve();

export function enqueue<T>(label: string, job: (report: Reporter) => Promise<T>): Promise<T | undefined> {
  const Zotero = Z();
  const run = async () => {
    const pw = new Zotero.ProgressWindow({ closeOnClick: true });
    pw.changeHeadline("GreyLit");
    const row = new pw.ItemProgress("attachmentPDF", label);
    pw.show();
    const report: Reporter = (s) => {
      try {
        row.setText(s);
      } catch {
        /* window closed */
      }
      log(`[${label.slice(0, 40)}] ${s}`);
    };
    try {
      const r = await job(report);
      row.setProgress(100);
      pw.startCloseTimer(3500);
      return r;
    } catch (e: any) {
      logError(e, label);
      row.setError();
      report(`✗ ${String(e?.message ?? e).slice(0, 140)}`);
      pw.startCloseTimer(8000);
      return undefined;
    }
  };
  const p = chain.then(run, run);
  chain = p.catch(() => undefined);
  return p;
}

// ---------------------------------------------------------------- auto mode

function isCandidate(item: any): boolean {
  const Zotero = Z();
  return (
    item &&
    item.isAttachment() &&
    item.isPDFAttachment() &&
    item.isTopLevelItem() &&
    item.attachmentLinkMode !== Zotero.Attachments.LINK_MODE_LINKED_URL &&
    !item.deleted &&
    Zotero.Libraries.get(item.libraryID)?.editable
  );
}

async function waitForFile(item: any, ms = 15000): Promise<boolean> {
  const Zotero = Z();
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await item.fileExists()) return true;
    await Zotero.Promise.delay(500);
  }
  return false;
}

function handleNewPDF(item: any) {
  enqueue(item.getField("title") || "New PDF", async (report) => {
    if (!(await waitForFile(item))) throw new Error("File not available yet");
    if (!item.isTopLevelItem()) {
      report("Already has a parent: skipped");
      return;
    }
    return processStandalonePDF(item, report);
  });
}

let notifierID: string | null = null;
let queueListener: ((row: any) => void) | null = null;

export function registerAuto() {
  const Zotero = Z();

  notifierID = Zotero.Notifier.registerObserver(
    {
      notify: async (event: string, type: string, ids: number[], extraData: any) => {
        if (type !== "item") return;
        if (event === "add") {
          const mode = pref<string>("mode");
          if (mode === "off") return;
          const zoteroRecognizes = Zotero.Prefs.get("autoRecognizeFiles");
          // In "after" mode with Zotero's recognizer on, wait for its verdict (queue listener below).
          if (mode === "after" && zoteroRecognizes) return;
          for (const id of ids) {
            const item = Zotero.Items.get(id);
            if (isCandidate(item) && !extraData?.[id]?.skipGreyLit) handleNewPDF(item);
          }
        } else if (event === "modify") {
          for (const id of ids) if (!applying.has(id)) learnFrom(Zotero.Items.get(id)).catch((e: any) => Zotero.logError(e));
        }
      },
    },
    ["item"],
    "greylit",
  );

  // Zotero's own recognizer: take over when it fails, normalise when it succeeds.
  const q = Zotero.ProgressQueues.get("recognize");
  if (q) {
    queueListener = (row: any) => {
      if (pref<string>("mode") !== "after") return;
      const item = Zotero.Items.get(row.id);
      if (!item) return;
      if (row.status === Zotero.ProgressQueue.ROW_FAILED && isCandidate(item)) {
        log(`Zotero could not recognise ${item.getField("title")}: GreyLit takes over`);
        handleNewPDF(item);
      } else if (row.status === Zotero.ProgressQueue.ROW_SUCCEEDED) {
        const parent = item.parentItem;
        if (!parent) return;
        // Zotero's recognizer is reliable with identifiers; without them it guesses from the
        // first page (e.g. "Documents sauvegardés" for a Europresse export): redo those.
        const hasID = parent.getField("DOI") || parent.getField("ISBN") || /arXiv/i.test(parent.getField("extra") || "") || /arxiv\.org/.test(parent.getField("url") || "");
        if (!hasID && pref<boolean>("overrideZoteroGuesses")) {
          log(`Zotero guessed "${parent.getField("title")}" without identifier: GreyLit re-reads it`);
          enqueue(parent.getField("title") || "PDF", (r) => reprocessItem(parent, r));
        } else if (pref<boolean>("normalizeZoteroResults")) {
          normalizeItem(parent).catch((e: any) => logError(e, "normalize"));
        }
      }
    };
    q.addListener("rowupdated", queueListener);
  }
}

export function unregisterAuto() {
  const Zotero = Z();
  if (notifierID) Zotero.Notifier.unregisterObserver(notifierID);
  notifierID = null;
  const q = Zotero.ProgressQueues.get("recognize");
  if (q && queueListener) q.removeListener("rowupdated", queueListener);
  queueListener = null;
}

// ---------------------------------------------------------------- learning

/**
 * If the user renamed an organisation the plugin had written, remember the
 * correction so the next documents use the user's form.
 */
async function learnFrom(item: any) {
  const Zotero = Z();
  if (!item || !item.isRegularItem() || !pref<boolean>("learn")) return;
  const written = await getWritten();
  const rec = written[item.key];
  if (!rec) return;
  const store = await getStore();
  const nowOrgs: string[] = item.getCreators().filter((c: any) => c.fieldMode === 1).map((c: any) => c.lastName);
  let learned = 0;
  if (rec.orgs.length === nowOrgs.length) {
    rec.orgs.forEach((old, i) => {
      const cur = nowOrgs[i];
      if (cur && old !== cur) {
        store.learnCorrection(old, cur);
        learned++;
      }
    });
  }
  const pubID = Zotero.ItemFields.getFieldIDFromTypeAndBase(item.itemTypeID, "publisher");
  const curPub = pubID ? item.getField(Zotero.ItemFields.getName(pubID)) : undefined;
  if (rec.publisher && curPub && rec.publisher !== curPub) {
    store.learnCorrection(rec.publisher, curPub);
    learned++;
  }
  if (learned) {
    log(`Learned ${learned} correction(s) from ${item.key}`);
    await saveStore();
    await recordWritten(item.key, nowOrgs, curPub || undefined);
  }
}
