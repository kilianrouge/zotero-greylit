// Persistence of the learned entity file and of what the plugin wrote on items
// (needed to recognise the user's corrections).

import { EntityStore, type EntityFile } from "../core/entities";
import { IO, P, Z, log, pref } from "./env";

let store: EntityStore | null = null;
let saveTimer: Promise<void> | null = null;

export function dataDir(): string {
  return P().join(Z().DataDirectory.dir, "greylit");
}

export function entitiesPath(): string {
  const custom = (pref<string>("entitiesPath") || "").trim();
  return custom || P().join(dataDir(), "entities.json");
}

export async function getStore(): Promise<EntityStore> {
  if (store) return store;
  const path = entitiesPath();
  try {
    if (await IO().exists(path)) {
      const json = JSON.parse(await IO().readUTF8(path)) as EntityFile;
      store = new EntityStore(json);
      log(`Loaded ${store.entities.length} entities from ${path}`);
      return store;
    }
  } catch (e) {
    Z().logError(e);
  }
  store = new EntityStore();
  return store;
}

export function resetStoreCache() {
  store = null;
}

export async function saveStore(): Promise<void> {
  if (!store) return;
  if (saveTimer) return saveTimer;
  saveTimer = (async () => {
    await Z().Promise.delay(500);
    const path = entitiesPath();
    await IO().makeDirectory(P().parent(path), { ignoreExisting: true, createAncestors: true });
    const sorted = { ...store!.toJSON(), entities: [...store!.entities].sort((a, b) => a.name.localeCompare(b.name, "fr")) };
    await IO().writeUTF8(path, JSON.stringify(sorted, null, 2));
    saveTimer = null;
  })();
  return saveTimer;
}

// ---- record of org names written by the plugin, per item key ----

type Written = Record<string, { orgs: string[]; publisher?: string; at: number }>;
let written: Written | null = null;

async function writtenPath() {
  return P().join(dataDir(), "written.json");
}

export async function getWritten(): Promise<Written> {
  if (written) return written;
  try {
    const p = await writtenPath();
    written = (await IO().exists(p)) ? JSON.parse(await IO().readUTF8(p)) : {};
  } catch {
    written = {};
  }
  return written!;
}

export async function recordWritten(itemKey: string, orgs: string[], publisher?: string) {
  const w = await getWritten();
  w[itemKey] = { orgs, publisher, at: Date.now() };
  // keep the 1000 most recent
  const keys = Object.keys(w).sort((a, b) => w[b].at - w[a].at);
  for (const k of keys.slice(1000)) delete w[k];
  await IO().makeDirectory(dataDir(), { ignoreExisting: true, createAncestors: true });
  await IO().writeUTF8(await writtenPath(), JSON.stringify(w));
}
