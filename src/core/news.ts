// Newspaper and magazine sites: canonical publication names, keyed by domain.
// Used to (1) recognise a printed article from its URL and (2) normalise
// publicationTitle ("lemonde.fr" -> "Le Monde"). Extend freely.

export const NEWS_SITES: Record<string, string> = {
  "lemonde.fr": "Le Monde",
  "mediapart.fr": "Mediapart",
  "liberation.fr": "Libération",
  "lefigaro.fr": "Le Figaro",
  "lesechos.fr": "Les Échos",
  "alternatives-economiques.fr": "Alternatives économiques",
  "latribune.fr": "La Tribune",
  "la-croix.com": "La Croix",
  "humanite.fr": "L'Humanité",
  "leparisien.fr": "Le Parisien",
  "francetvinfo.fr": "Franceinfo",
  "radiofrance.fr": "Radio France",
  "lexpress.fr": "L'Express",
  "lepoint.fr": "Le Point",
  "nouvelobs.com": "Le Nouvel Obs",
  "ouest-france.fr": "Ouest-France",
  "reporterre.net": "Reporterre",
  "contexte.com": "Contexte",
  "lopinion.fr": "L'Opinion",
  "marianne.net": "Marianne",
  "telerama.fr": "Télérama",
  "actu-environnement.com": "Actu-Environnement",
  "novethic.fr": "Novethic",
  "usinenouvelle.com": "L'Usine nouvelle",
  "challenges.fr": "Challenges",
  "capital.fr": "Capital",
  "bfmtv.com": "BFMTV",
  "20minutes.fr": "20 Minutes",
  "huffingtonpost.fr": "Le HuffPost",
  "slate.fr": "Slate",
  "theconversation.com": "The Conversation",
  "courrierinternational.com": "Courrier international",
  "monde-diplomatique.fr": "Le Monde diplomatique",
  "socialter.fr": "Socialter",
  "euractiv.fr": "Euractiv",
  "euractiv.com": "Euractiv",
  "politico.eu": "Politico Europe",
  "theguardian.com": "The Guardian",
  "ft.com": "Financial Times",
  "nytimes.com": "The New York Times",
  "reuters.com": "Reuters",
  "bloomberg.com": "Bloomberg",
  "economist.com": "The Economist",
  "washingtonpost.com": "The Washington Post",
  "wsj.com": "The Wall Street Journal",
};

export function domainOf(url: string): string | undefined {
  const m = url.match(/^https?:\/\/([^/:?#]+)/i);
  if (!m) return undefined;
  return m[1].toLowerCase().replace(/^www\d?\./, "").replace(/^(m|amp|mobile)\./, "");
}

export function newsNameForURL(url: string): string | undefined {
  const d = domainOf(url);
  if (!d) return undefined;
  if (NEWS_SITES[d]) return NEWS_SITES[d];
  // subdomains (e.g. abonnes.lemonde.fr)
  for (const k of Object.keys(NEWS_SITES)) if (d.endsWith("." + k)) return NEWS_SITES[k];
  return undefined;
}

/** Normalise a publication title coming from a translator ("lemonde.fr", "LeMonde.fr"). */
export function normalizePublicationTitle(title: string, url?: string): string {
  const t = title.trim();
  const fromTitle = newsNameForURL("https://" + t.toLowerCase().replace(/\s+/g, ""));
  if (fromTitle) return fromTitle;
  if (url) {
    const fromUrl = newsNameForURL(url);
    if (fromUrl && t.toLowerCase().replace(/[^a-z]/g, "") === fromUrl.toLowerCase().replace(/[^a-z]/g, "")) return fromUrl;
  }
  return t;
}
