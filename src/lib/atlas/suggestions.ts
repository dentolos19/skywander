import { CONSTELLATIONS } from "./constellations";
import { ATLAS_LABELS, ATLAS_OBJECT_ALIASES, LABEL_LAYERS, labelObject } from "./labels";
import type { AtlasObject } from "./objects";

const normalize = (name: string) =>
  name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("en-US")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\b(m|ngc|ic|pgc|cr|c)\s+(\d+)/g, "$1$2");

const entries: { object: AtlasObject; aliases: string[] }[] = [
  ...LABEL_LAYERS.filter(({ id }) => id !== "constellations").flatMap(({ id: kind }) =>
    ATLAS_LABELS[kind].map(([name], index) => ({
      object: labelObject(kind, index),
      aliases: [name, ...name.split(" · "), ...(ATLAS_OBJECT_ALIASES[name.split(" · ").at(-1)!] ?? [])].map(normalize),
    })),
  ),
  ...CONSTELLATIONS.map(([name, abbreviation, ra, dec, fov]) => ({
    object: { name, ra, dec, fov, type: "Constellation" },
    aliases: [
      name,
      abbreviation,
      ...(name === "Serpens" ? ["Serpens Caput", "Serpens Cauda"] : []),
      ...(name === "Corona Australis" ? ["Corona Austrina"] : []),
    ].map(normalize),
  })),
];

export function atlasSuggestions(query: string, limit = 8): AtlasObject[] {
  const normalized = normalize(query);
  if (!normalized) return [];
  return entries
    .map(({ object, aliases }) => ({
      object,
      rank: Math.min(
        ...aliases.map((alias) =>
          alias === normalized
            ? 0
            : alias.startsWith(normalized)
              ? 1
              : alias.includes(` ${normalized}`)
                ? 2
                : alias.includes(normalized)
                  ? 3
                  : 4,
        ),
      ),
    }))
    .filter(({ rank }) => rank < 4)
    .sort((left, right) => left.rank - right.rank)
    .slice(0, limit)
    .map(({ object }) => object);
}
