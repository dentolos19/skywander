import { Effect, Schema } from "effect";
import { HttpClient } from "effect/http";

import { getJson } from "./client";
import { CONSTELLATIONS } from "./constellations";
import { LABEL_LAYERS, ATLAS_LABELS, ATLAS_OBJECT_ALIASES } from "./labels";
import type { AtlasObject } from "./objects";

const ImageUrl = Schema.String.check(Schema.isPattern(/^(?:https:)?\/\/(?:upload|thumb)\.wikimedia\.org\//));
const Summary = Schema.Struct({
  type: Schema.Literal("standard"),
  title: Schema.NonEmptyString,
  description: Schema.optional(Schema.String),
  extract: Schema.String,
  thumbnail: Schema.optional(Schema.Struct({ source: ImageUrl })),
});
const Media = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      title: Schema.String,
      type: Schema.String,
      showInGallery: Schema.optional(Schema.Boolean),
      caption: Schema.optional(Schema.Struct({ text: Schema.optional(Schema.String) })),
      srcset: Schema.optional(Schema.Array(Schema.Struct({ src: Schema.String, scale: Schema.String }))),
    }),
  ),
});
export type ObjectInfo = {
  article: string;
  description: string;
  images: { caption: string; source: string; url: string }[];
  summary: string;
};

const normalize = (name: string) => name.toLowerCase().replace(/\s/g, "");
export function catalogLabel(object: AtlasObject) {
  const query = normalize(object.name);
  const labels = LABEL_LAYERS.flatMap(({ id: kind }) => ATLAS_LABELS[kind].map((label) => ({ kind, label })));
  const named =
    labels.find(({ label: [name, ra, dec] }) => normalize(name) === query && ra === object.ra && dec === object.dec) ??
    labels.find(({ label: [name] }) => {
      const id = name.split(" · ").at(-1)!;
      return [name, id, ...(ATLAS_OBJECT_ALIASES[id] ?? [])].some((alias) => normalize(alias) === query);
    });
  if (named || !/star|binary|variable|dwarf/i.test(object.type ?? "")) return named;
  // shortcut: identified stellar aliases use a 1-arcminute position match; use SIMBAD cross-identifiers for denser catalogs.
  return labels.find(
    ({ kind, label: [, ra, dec] }) =>
      kind === "stars" &&
      Math.min(Math.abs(ra - object.ra), 360 - Math.abs(ra - object.ra)) < 0.016 &&
      Math.abs(dec - object.dec) < 0.016,
  );
}

export function articleTitle(object: AtlasObject) {
  const match = catalogLabel(object);
  const name = match?.label[0] ?? object.name;
  if (object.type === "Constellation" || match?.kind === "constellations")
    return `${name.replace(/^Serpens (Caput|Cauda)$/, "Serpens").replace("Corona Austrina", "Corona Australis")} (constellation)`;
  const id = name.split(" · ").at(-1)!;
  if (/^M\s*\d+$/i.test(id)) return id.replace(/^M\s*/i, "Messier ");
  if (match?.kind === "stars" || object.type === "Star") return `${name} (star)`;
  return name.split(" · ")[0];
}

export function objectFacts(object: AtlasObject) {
  const match = catalogLabel(object);
  const id = (match?.label[0] ?? object.name).split(" · ").at(-1)!;
  const constellation = CONSTELLATIONS.find(
    ([name]) => name === object.name.replace(/^Serpens (Caput|Cauda)$/, "Serpens"),
  );
  return [
    ...(match && match.kind !== "stars" && match.kind !== "constellations" ? [["Catalog", id]] : []),
    ...(constellation && object.type === "Constellation" ? [["IAU Abbreviation", constellation[1]]] : []),
    ...(match && match.kind !== "constellations" ? [["Apparent Magnitude", String(match.label[3])]] : []),
    ["Right Ascension", `${object.ra.toFixed(6)}°`],
    ["Declination", `${object.dec.toFixed(6)}°`],
  ];
}

export const getObjectInfo = Effect.fn("getObjectInfo")(function* (object: AtlasObject) {
  const title = articleTitle(object);
  const summary = yield* getJson(
    Summary,
    `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`,
    "Object description is unavailable.",
  ).pipe(
    Effect.timeout("5 seconds"),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.catch(() => Effect.succeed(null)),
  );
  if (
    !summary ||
    !/star|galax|nebula|cluster|constellation|astronom|asterism|supernova|celestial|planet|comet/i.test(
      summary.description ?? "",
    )
  )
    return null;
  const media = yield* getJson(
    Media,
    `https://en.wikipedia.org/api/rest_v1/page/media-list/${encodeURIComponent(summary.title)}`,
    "Object images are unavailable.",
  ).pipe(
    Effect.timeout("5 seconds"),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.catch(() => Effect.succeed(null)),
  );
  const images = (media?.items ?? [])
    .flatMap((item) => {
      if (item.type !== "image" || !item.showInGallery) return [];
      const raw = item.srcset?.find(({ scale }) => scale === "1x")?.src;
      const url = raw && Schema.decodeUnknownOption(ImageUrl)(raw);
      if (!url || url._tag === "None") return [];
      return [
        {
          caption: item.caption?.text ?? summary.title,
          source: `https://${url.value.includes("/wikipedia/en/") ? "en.wikipedia.org" : "commons.wikimedia.org"}/wiki/${encodeURIComponent(item.title)}`,
          url: url.value.startsWith("//") ? `https:${url.value}` : url.value,
        },
      ];
    })
    .slice(0, 4);
  if (!images.length && summary.thumbnail)
    images.push({
      caption: summary.title,
      source: `https://en.wikipedia.org/wiki/${encodeURIComponent(summary.title)}`,
      url: summary.thumbnail.source.startsWith("//") ? `https:${summary.thumbnail.source}` : summary.thumbnail.source,
    });
  return {
    article: `https://en.wikipedia.org/wiki/${encodeURIComponent(summary.title)}`,
    description: summary.description ?? "",
    images,
    summary: summary.extract
      .split(/(?<=[.!?])\s+/)
      .slice(0, 3)
      .join(" ")
      .split(/\s+/)
      .slice(0, 160)
      .join(" "),
  } satisfies ObjectInfo;
});
