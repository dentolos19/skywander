import { CONSTELLATIONS } from "./constellations";
import { LABEL_LAYERS, labelObject, SKY_LABELS } from "./labels";
import type { SkyObject } from "./objects";

const categories = LABEL_LAYERS.map((layer) => ({
  ...layer,
  objects:
    layer.id === "constellations"
      ? CONSTELLATIONS.map(([name, , ra, dec, fov]) => ({ name, ra, dec, fov, type: "Constellation" }))
      : SKY_LABELS[layer.id].map((_, index) => labelObject(layer.id, index)),
}));

export const SKY_LIBRARY = [
  { id: "all" as const, name: "All", objects: categories.flatMap(({ objects }) => objects) },
  ...categories,
];

export function objectPreview(object: SkyObject) {
  // shortcut: previews cap fields at 20°; use a wide-field service to show entire large constellations.
  const size = Math.min(object.fov ?? (object.type === "Star" || object.type === "Double Star" ? 0.2 : 1), 20);
  const params = new URLSearchParams({ POS: `${object.ra},${object.dec}`, SIZE: String(size), ISIZE: "320" });
  return `https://gsss.stsci.edu/webservices/dssjpg/dss.svc/GetImage?${params}`;
}
