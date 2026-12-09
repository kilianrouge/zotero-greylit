// Menus, the paste box, the keyboard shortcut and the settings pane.
/* eslint-disable @typescript-eslint/no-explicit-any */

import { PLUGIN_ID, S, Z, log, logBuffer, mainWindow } from "./env";
import { addFromInput, normalizeItem, processStandalonePDF, reprocessItem } from "./pipeline";
import { enqueue } from "./triggers";
import { entitiesPath, getStore, resetStoreCache, saveStore } from "./storage";

const menuIDs: string[] = [];

function selectedItems(context: any): any[] {
  return (context?.items ?? []).filter(Boolean);
}

export function registerMenus() {
  const Zotero = Z();
  const itemMenu = Zotero.MenuManager.registerMenu({
    menuID: "greylit-item-menu",
    pluginID: PLUGIN_ID,
    target: "main/library/item",
    menus: [
      {
        // (Zotero 10 rejects top-level separators on this target)
        menuType: "submenu",
        l10nID: "greylit-menu-submenu",
        menus: [
          {
            menuType: "menuitem",
            l10nID: "greylit-menu-retrieve",
            onShowing: (_e: any, ctx: any) => {
              const ok = selectedItems(ctx).some((i) => i.isRegularItem() || (i.isPDFAttachment() && i.isTopLevelItem()));
              ctx.setEnabled?.(ok);
            },
            onCommand: (_e: any, ctx: any) => retrieve(selectedItems(ctx)),
          },
          {
            menuType: "menuitem",
            l10nID: "greylit-menu-normalize",
            onCommand: (_e: any, ctx: any) => normalize(selectedItems(ctx)),
          },
          {
            menuType: "menuitem",
            l10nID: "greylit-menu-reviewed",
            onCommand: (_e: any, ctx: any) => markReviewed(selectedItems(ctx)),
          },
        ],
      },
    ],
  });
  if (itemMenu) menuIDs.push(itemMenu);
  else log("ERROR: item context menu was rejected by Zotero.MenuManager");

  for (const target of ["main/menubar/tools", "main/menubar/file"]) {
    const id = Zotero.MenuManager.registerMenu({
      menuID: `greylit-${target.split("/").pop()}-menu`,
      pluginID: PLUGIN_ID,
      target,
      menus: [
        { menuType: "menuitem", l10nID: "greylit-menu-add", onCommand: () => openPasteBox() },
        ...(target.endsWith("tools")
          ? [
              { menuType: "menuitem", l10nID: "greylit-menu-open-entities", onCommand: () => openEntitiesFile() },
              { menuType: "menuitem", l10nID: "greylit-menu-copy-log", onCommand: () => copyLog() },
            ]
          : []),
      ],
    });
    if (id) menuIDs.push(id);
  }
}

function copyLog() {
  const Zotero = Z();
  const text = logBuffer.join("\n") || "(empty: nothing processed since Zotero started)";
  Zotero.Utilities.Internal.copyTextToClipboard(text);
  S().prompt.alert(mainWindow(), "GreyLit log", `Copied ${logBuffer.length} lines to the clipboard. Last lines:\n\n${logBuffer.slice(-12).join("\n").slice(-1500)}`);
}

export function unregisterMenus() {
  const Zotero = Z();
  for (const id of menuIDs) Zotero.MenuManager.unregisterMenu(id);
  menuIDs.length = 0;
}

// ---------------------------------------------------------------- commands

export function retrieve(items: any[]) {
  for (const item of items) {
    if (item.isAttachment() && item.isPDFAttachment() && item.isTopLevelItem()) {
      enqueue(item.getField("title"), (r) => processStandalonePDF(item, r));
    } else if (item.isRegularItem()) {
      enqueue(item.getDisplayTitle(), (r) => reprocessItem(item, r));
    }
  }
}

async function normalize(items: any[]) {
  await enqueue(`Normalising ${items.length} item(s)`, async (report) => {
    let n = 0;
    for (const item of items) if (await normalizeItem(item)) n++;
    report(`${n} item(s) changed`);
  });
}

async function markReviewed(items: any[]) {
  const Zotero = Z();
  await Zotero.DB.executeTransaction(async () => {
    for (const item of items) {
      if (item.hasTag("_meta:review")) {
        item.removeTag("_meta:review");
        await item.save();
      }
    }
  });
}

export async function openPasteBox(win?: any) {
  const Zotero = Z();
  win = win ?? mainWindow();
  const input = { value: "" };
  const ok = S().prompt.prompt(
    win,
    "GreyLit: add item",
    "Paste a URL (report page, PDF, article, web page), a DOI, ISBN, arXiv or HAL id.\nSeveral identifiers can be separated by spaces.",
    input,
    null,
    {},
  );
  if (!ok || !input.value.trim()) return;
  const zp = win.ZoteroPane;
  const libraryID = zp?.getSelectedLibraryIDs?.()[0] ?? Zotero.Libraries.userLibraryID;
  const collections = (zp?.getSelectedCollections?.() ?? []).map((c: any) => c.id);
  const inputs = /^https?:\/\//.test(input.value.trim()) ? input.value.trim().split(/\s+/) : [input.value];
  for (const one of inputs) {
    enqueue(one.slice(0, 60), async (report) => {
      const items = await addFromInput(one, libraryID, collections, report);
      if (items.length && zp) await zp.selectItems(items.map((i: any) => i.id));
      return items;
    });
  }
}

async function openEntitiesFile() {
  const Zotero = Z();
  await getStore();
  await saveStore();
  const path = entitiesPath();
  try {
    Zotero.File.reveal(path);
  } catch {
    Zotero.launchFile(path);
  }
  // The file may be edited by hand: reload on next use
  resetStoreCache();
}

// ---------------------------------------------------------------- window hooks

const keyHandlers = new WeakMap<any, (e: KeyboardEvent) => void>();

export function onWindowLoad(win: any) {
  try {
    win.MozXULElement.insertFTLIfNeeded("greylit.ftl");
  } catch (e) {
    log(`FTL: ${e}`);
  }
  const h = (e: KeyboardEvent) => {
    const accel = Z().isMac ? e.metaKey : e.ctrlKey;
    if (accel && e.altKey && (e.key === "g" || e.key === "G" || e.code === "KeyG")) {
      e.preventDefault();
      openPasteBox(win);
    }
  };
  win.addEventListener("keydown", h, true);
  keyHandlers.set(win, h);
}

export function onWindowUnload(win: any) {
  const h = keyHandlers.get(win);
  if (h) win.removeEventListener("keydown", h, true);
  win.document.querySelector('[href="greylit.ftl"]')?.remove();
}
