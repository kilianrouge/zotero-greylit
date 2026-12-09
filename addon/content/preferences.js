/* global Zotero */
var GreyLitPrefs = {
  init(win) {},

  async loadModels(win) {
    const doc = win.document;
    const status = doc.getElementById("greylit-model-status");
    const base = (Zotero.Prefs.get("extensions.greylit.baseURL", true) || "").replace(/\/+$/, "");
    const key = Zotero.Prefs.get("extensions.greylit.apiKey", true) || "";
    status.value = "Loading…";
    try {
      const xhr = await Zotero.HTTP.request("GET", base + "/models", {
        headers: { Authorization: "Bearer " + key },
        responseType: "json",
        successCodes: false,
        timeout: 20000,
      });
      if (xhr.status !== 200) {
        status.value = "Error " + xhr.status + (xhr.status === 401 ? " (invalid key)" : "");
        return;
      }
      const models = (xhr.response.data || []).filter(m => !m.type || /text-generation|image-text-to-text/.test(m.type));
      const list = doc.getElementById("greylit-models");
      list.replaceChildren();
      for (const m of models) {
        for (const id of [m.id, ...(m.aliases || [])]) {
          const o = doc.createElementNS("http://www.w3.org/1999/xhtml", "option");
          o.value = id;
          list.appendChild(o);
        }
      }
      status.value = "Key OK. Chat models: " + models.map(m => m.id).join(", ");
    } catch (e) {
      status.value = "Error: " + e;
    }
  },
};
window.GreyLitPrefs = GreyLitPrefs;
