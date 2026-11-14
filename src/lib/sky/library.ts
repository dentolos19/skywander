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

function previewWidth(object: SkyObject) {
  const fields: Record<string, number> = { "PGC 17223": 12, "NGC 292": 7, M31: 4.5, M33: 1.5 };
  // shortcut: large constellation previews show a central field; opening one still frames its whole figure.
  return Math.min(
    fields[object.name.split(" · ")[1]] ??
      (object.fov ? object.fov * 1.5 : object.type === "Star" || object.type === "Double Star" ? 2 : 1),
    20,
  );
}

export function objectPreview(object: SkyObject) {
  return `/api/sky/previews/v1/${object.ra}_${object.dec}_${previewWidth(object)}.jpg`;
}

export function previewSource(object: SkyObject) {
  const width = previewWidth(object);
  const params = new URLSearchParams({
    position: `${object.ra},${object.dec}`,
    survey: "DSS2 Red",
    pixels: "480,320",
    size: `${width},${width / 1.5}`,
    projection: "Tan",
    coordinates: "J2000.0",
    scaling: "Log",
    sampler: "LI",
    nofits: "1",
    quicklook: "jpeg",
    Return: "jpeg",
  });
  return `https://skyview.gsfc.nasa.gov/current/cgi/runquery.pl?${params}`;
}
