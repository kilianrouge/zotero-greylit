import { writeFileSync } from "node:fs";

export function writeUpdates(manifest) {
  const z = manifest.applications.zotero;
  const updates = {
    addons: {
      [z.id]: {
        updates: [
          {
            version: manifest.version,
            update_link: `https://github.com/kilianrouge/zotero-greylit/releases/download/v${manifest.version}/greylit-${manifest.version}.xpi`,
            applications: { zotero: { strict_min_version: z.strict_min_version, strict_max_version: z.strict_max_version } },
          },
        ],
      },
    },
  };
  writeFileSync("updates.json", JSON.stringify(updates, null, 2) + "\n");
}
