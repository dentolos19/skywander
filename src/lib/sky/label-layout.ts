import type { Aladin } from "aladin-lite";

import { labelObject, SKY_LABELS } from "./labels";
import { LABEL_KINDS, type MapSearch } from "./map";

type LabelKind = MapSearch["labels"][number];
type Bounds = { bottom: number; left: number; right: number; top: number };
export type LabelTarget = Bounds & { index: number; kind: LabelKind };

export function labelLayout(
  view: Pick<Aladin, "world2pix" | "getSize">,
  kinds: MapSearch["labels"],
  measure: (name: string, kind: LabelKind) => number,
) {
  const visible = Object.fromEntries(LABEL_KINDS.map((kind) => [kind, new Set<number>()])) as Record<
    LabelKind,
    Set<number>
  >;
  const [width, height] = view.getSize();
  const targets: LabelTarget[] = [];
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return { visible, targets };

  const enabled = new Set(kinds);
  for (const kind of [
    "constellations",
    ...LABEL_KINDS.filter((kind) => kind !== "constellations" && kind !== "stars"),
    "stars",
  ] as const) {
    if (!enabled.has(kind)) continue;
    const labels = SKY_LABELS[kind];
    for (let index = 0; index < labels.length; index++) {
      const [name, ra, dec] = labels[index];
      let point: [number, number] | null;
      try {
        point = view.world2pix(ra, dec);
      } catch (error) {
        // shortcut: Aladin 3.8.2 throws off-projection; remove when upstream handles missing coordinates.
        if (error instanceof TypeError) continue;
        throw error;
      }
      if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) continue;

      const labelWidth = measure(name, kind);
      if (!Number.isFinite(labelWidth) || labelWidth <= 0) continue;
      const padding = 3;
      const fontHeight = kind === "constellations" ? 15 : 13;
      const left = point[0] + 3 - padding;
      const top = point[1] - fontHeight - padding;
      const right = point[0] + 3 + labelWidth + padding;
      const bottom = point[1] + padding;
      if (left < 0 || top < 0 || right > width || bottom > height) continue;

      const collision = targets.some(
        (other) => left < other.right && right > other.left && top < other.bottom && bottom > other.top,
      );
      if (collision) continue;
      targets.push({ bottom, index, kind, left, right, top });
      visible[kind].add(index);
    }
  }
  return { visible, targets };
}

export function labelAt(targets: LabelTarget[], x: number, y: number) {
  return targets.find(({ bottom, left, right, top }) => x >= left && x <= right && y >= top && y <= bottom);
}

export function nearbyObject(view: Pick<Aladin, "world2pix">, x: number, y: number) {
  let nearest: ReturnType<typeof labelObject> | undefined;
  let distance = 15;
  for (const kind of LABEL_KINDS) {
    if (kind === "constellations") continue;
    for (let index = 0; index < SKY_LABELS[kind].length; index++) {
      const [, ra, dec] = SKY_LABELS[kind][index];
      let point: [number, number] | null;
      try {
        point = view.world2pix(ra, dec);
      } catch (error) {
        if (error instanceof TypeError) continue;
        throw error;
      }
      if (!point) continue;
      const separation = Math.hypot(point[0] - x, point[1] - y);
      if (separation <= distance) {
        distance = separation;
        nearest = labelObject(kind, index);
      }
    }
  }
  return nearest;
}
