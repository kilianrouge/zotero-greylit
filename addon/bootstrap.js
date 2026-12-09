/* global Zotero, Services, ChromeUtils */
var GreyLit;

function install() {}
function uninstall() {}

async function startup({ id, version, rootURI }, reason) {
  await Zotero.initializationPromise;
  const { setTimeout, clearTimeout, setInterval, clearInterval } = ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");
  // Some web globals are not defined in the bootstrap sandbox: borrow them from the main window
  const win = Zotero.getMainWindow();
  const g = (name) => (typeof globalThis[name] !== "undefined" ? globalThis[name] : win && win[name]);
  const ctx = {
    Zotero, Services, ChromeUtils,
    IOUtils: g("IOUtils"), PathUtils: g("PathUtils"),
    setTimeout, clearTimeout, setInterval, clearInterval,
    URL: g("URL"), TextEncoder: g("TextEncoder"), TextDecoder: g("TextDecoder"), console: g("console"),
  };
  try {
    Services.scriptloader.loadSubScript(rootURI + "content/greylit.js", ctx);
    GreyLit = ctx.GreyLit;
    Zotero.GreyLit = GreyLit;
    await GreyLit.startup({ id, version, rootURI });
  } catch (e) {
    Zotero.logError(e);
    Zotero.debug("[GreyLit] startup failed: " + e + "\n" + e.stack);
  }
}

function onMainWindowLoad({ window }) {
  GreyLit?.onMainWindowLoad({ window });
}

function onMainWindowUnload({ window }) {
  GreyLit?.onMainWindowUnload({ window });
}

function shutdown({ id, version, rootURI }, reason) {
  if (reason === APP_SHUTDOWN) return;
  GreyLit?.shutdown();
  delete Zotero.GreyLit;
  GreyLit = undefined;
}
