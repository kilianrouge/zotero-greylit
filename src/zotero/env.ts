// Access to Zotero globals and small platform helpers.
/* eslint-disable @typescript-eslint/no-explicit-any */

declare const Zotero: any;
declare const Services: any;
declare const IOUtils: any;
declare const PathUtils: any;
declare const ChromeUtils: any;

export const Z = () => Zotero;
export const S = () => Services;
export const IO = () => IOUtils;
export const P = () => PathUtils;

export const PLUGIN_ID = "greylit@kilianrouge";
export const PREF_PREFIX = "extensions.greylit.";

export function pref<T = any>(key: string): T {
  return Zotero.Prefs.get(PREF_PREFIX + key, true) as T;
}
export function setPref(key: string, value: any) {
  Zotero.Prefs.set(PREF_PREFIX + key, value, true);
}

export const logBuffer: string[] = [];

export function log(...args: any[]) {
  const line = args.map((a) => (typeof a === "string" ? a : a instanceof Error ? `${a.message}\n${a.stack}` : JSON.stringify(a))).join(" ");
  logBuffer.push(`${new Date().toISOString().slice(11, 19)} ${line}`);
  if (logBuffer.length > 400) logBuffer.splice(0, logBuffer.length - 400);
  Zotero.debug("[GreyLit] " + line);
}

export function logError(e: any, context = "") {
  log(`ERROR ${context}: ${e?.message ?? e}${e?.stack ? "\n" + e.stack : ""}`);
  try {
    Zotero.logError(e);
  } catch {
    /* ignore */
  }
}

export const delay = (ms: number) => Zotero.Promise.delay(ms);

/** fetch-like wrapper around Zotero.HTTP.request (handles proxies and Zotero's cert config). */
export async function zfetch(url: string, init: { method: string; headers?: Record<string, string>; body?: string; timeout?: number }) {
  const xhr = await Zotero.HTTP.request(init.method, url, {
    headers: init.headers,
    body: init.body,
    successCodes: false,
    timeout: init.timeout ?? 180000,
    responseType: "text",
  });
  return { ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, text: async () => xhr.responseText as string };
}

export async function getJSON(url: string): Promise<any> {
  const r = await zfetch(url, { method: "GET", headers: { Accept: "application/json", "User-Agent": "Zotero-GreyLit/0.1 (personal research plugin)" }, timeout: 20000 });
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
  return JSON.parse(await r.text());
}

export function mainWindow(): any {
  return Zotero.getMainWindow();
}
