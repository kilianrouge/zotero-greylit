// Entry point, called from bootstrap.js.
/* eslint-disable @typescript-eslint/no-explicit-any */

import { PLUGIN_ID, Z, log, logError } from "./zotero/env";
import { registerAuto, unregisterAuto } from "./zotero/triggers";
import { onWindowLoad, onWindowUnload, registerMenus, unregisterMenus } from "./zotero/ui";

let prefPaneID: string | null = null;

export async function startup({ version, rootURI }: { id: string; version: string; rootURI: string }) {
  const Zotero = Z();
  log(`starting ${version}`);
  // each step isolated: a failure in one must not disable the others
  const step = async (name: string, fn: () => any) => {
    try {
      await fn();
      log(`startup: ${name} ok`);
    } catch (e) {
      logError(e, `startup: ${name}`);
    }
  };
  await step("settings pane", async () => {
    prefPaneID = await Zotero.PreferencePanes.register({
      pluginID: PLUGIN_ID,
      src: rootURI + "content/preferences.xhtml",
      scripts: [rootURI + "content/preferences.js"],
      label: "GreyLit",
      image: rootURI + "content/icon.svg",
    });
  });
  await step("menus", registerMenus);
  await step("automatic mode", registerAuto);
  await step("windows", () => {
    for (const win of Zotero.getMainWindows()) if (win.ZoteroPane) onWindowLoad(win);
  });
}

export function shutdown() {
  const Zotero = Z();
  unregisterAuto();
  unregisterMenus();
  for (const win of Zotero.getMainWindows()) onWindowUnload(win);
  if (prefPaneID) Zotero.PreferencePanes.unregister(prefPaneID);
}

export function onMainWindowLoad({ window }: { window: any }) {
  onWindowLoad(window);
}

export function onMainWindowUnload({ window }: { window: any }) {
  onWindowUnload(window);
}

// exposed for debugging from Tools > Developer > Run JavaScript
export { processStandalonePDF, reprocessItem, addFromInput, normalizeItem } from "./zotero/pipeline";
export { getStore } from "./zotero/storage";
