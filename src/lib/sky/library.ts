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

const highlights = [
  "Andromeda Galaxy · M31",
  "Orion Nebula · M42",
  "Pleiades · M45",
  "Lagoon Nebula · M8",
  "Orion",
  "Sirius",
];

/** Large, well-known objects that fill the view well, offered to visitors who have not picked anything yet. */
export const SKY_HIGHLIGHTS: SkyObject[] = highlights.flatMap(
  (name) => SKY_LIBRARY[0].objects.find((object) => object.name === name) ?? [],
);

const DEEP_SKY = new Set(["Galaxy", "Nebula", "Star Cluster", "Supernova Remnant"]);

function separation(from: SkyObject, to: SkyObject) {
  const rad = Math.PI / 180;
  const haversine =
    Math.sin(((to.dec - from.dec) * rad) / 2) ** 2 +
    Math.cos(from.dec * rad) * Math.cos(to.dec * rad) * Math.sin(((to.ra - from.ra) * rad) / 2) ** 2;
  return (2 * Math.asin(Math.min(1, Math.sqrt(haversine)))) / rad;
}

/**
 * The closest deep-sky objects to continue with. Each is at least a degree from the others and from the start, so
 * every step shows a new piece of sky instead of another name inside the same nebula.
 */
export function nearbyObjects(from: SkyObject, limit = 3) {
  const found: { object: SkyObject; degrees: number }[] = [];
  const candidates = SKY_LIBRARY[0].objects
    .filter(({ type }) => type !== undefined && DEEP_SKY.has(type))
    .map((object) => ({ object, degrees: separation(from, object) }))
    .sort((left, right) => left.degrees - right.degrees);
  for (const candidate of candidates) {
    if (found.length === limit) break;
    if (candidate.degrees < 1 || found.some(({ object }) => separation(object, candidate.object) < 1)) continue;
    found.push(candidate);
  }
  return found;
}

function previewWidth(object: SkyObject) {
  const fields: Record<string, number> = {
    "PGC 17223": 12,
    "NGC 292": 7,
    M31: 4.5,
    M33: 1.5,
    M42: 3.5,
    M45: 2.6,
    M8: 3,
  };
  // shortcut: large constellation previews show a central field; opening one still frames its whole figure.
  return Math.min(
    fields[object.name.split(" · ")[1]] ??
      (object.fov ? object.fov * 1.5 : object.type === "Star" || object.type === "Double Star" ? 2 : 1),
    20,
  );
}

export function objectPreview(object: SkyObject) {
  return `/api/sky/previews/v2/${object.ra}_${object.dec}_${previewWidth(object)}.jpg`;
}

/** The color image from CDS comes first; the SkyView one is red-band only, but it answers when CDS is down. */
export function previewSources(object: SkyObject) {
  const width = previewWidth(object);
  const color = new URLSearchParams({
    hips: "CDS/P/DSS2/color",
    ra: String(object.ra),
    dec: String(object.dec),
    fov: String(width),
    width: "480",
    height: "320",
    projection: "TAN",
    coordsys: "icrs",
    format: "jpg",
  });
  const red = new URLSearchParams({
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
  return {
    color: `https://alasky.cds.unistra.fr/hips-image-services/hips2fits?${color}`,
    red: `https://skyview.gsfc.nasa.gov/current/cgi/runquery.pl?${red}`,
  };
}
