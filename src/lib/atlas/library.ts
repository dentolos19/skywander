import { CONSTELLATIONS } from "./constellations";
import { ATLAS_LABELS, LABEL_LAYERS, labelObject } from "./labels";
import type { AtlasObject } from "./objects";

export const ATLAS_LIBRARY = LABEL_LAYERS.map((layer) => ({
  ...layer,
  objects:
    layer.id === "constellations"
      ? CONSTELLATIONS.map(([name, , ra, dec, fov]) => ({ name, ra, dec, fov, type: "Constellation" }))
      : ATLAS_LABELS[layer.id].map((_, index) => labelObject(layer.id, index)),
}));

export function objectPreview(object: AtlasObject) {
  // shortcut: previews cap fields at 20°; use a wide-field service to show entire large constellations.
  const size = Math.min(object.fov ?? (object.type === "Star" || object.type === "Double Star" ? 0.2 : 1), 20);
  const params = new URLSearchParams({ POS: `${object.ra},${object.dec}`, SIZE: String(size), ISIZE: "320" });
  return `https://gsss.stsci.edu/webservices/dssjpg/dss.svc/GetImage?${params}`;
}
