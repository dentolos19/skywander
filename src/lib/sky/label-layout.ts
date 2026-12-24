import type { Aladin } from "aladin-lite";

import { labelObject, labelReach, SKY_LABELS } from "./labels";
import { LABEL_KINDS, type MapSearch } from "./map";

type LabelKind = MapSearch["labels"][number];
type Bounds = { bottom: number; left: number; right: number; top: number };
type LabelTarget = Bounds & { index: number; kind: LabelKind };

/** Space between an object and its name, so the name does not cover a bright star. Constellation names have no object. */
export const labelOffset = (kind: LabelKind) => (kind === "constellations" ? { x: 3, y: 0 } : { x: 10, y: 4 });

/** Degrees across 1,000 pixels, so names appear at the same closeness on every screen. */
export function skyScale(view: Pick<Aladin, "getSize" | "getFov">) {
  return (view.getFov()[0] / view.getSize()[0]) * 1000;
}

/** How many names a view should have when the sky in it offers them: three on a phone, five on a desktop. */
export const labelGoal = (width: number, height: number) =>
  Math.round(Math.min(6, Math.max(3, (width * height) / 260_000)));

/** Keeps names from being squeezed between two controls. */
const CONTROL_GAP = 8;

/**
 * Chooses the names to draw. A name appears once the view is close enough for it, and wide views keep more space around
 * each name, so the sky stays clear at every zoom. Where that leaves the view nearly empty, the next names join early.
 */
export function labelLayout(
  view: Pick<Aladin, "world2pix" | "getSize" | "getFov">,
  kinds: MapSearch["labels"],
  measure: (name: string, kind: LabelKind) => number,
  /** Controls over the map. A name that would be cut off behind one is left out. */
  controls: readonly Bounds[] = [],
) {
  const visible = Object.fromEntries(LABEL_KINDS.map((kind) => [kind, new Set<number>()])) as Record<
    LabelKind,
    Set<number>
  >;
  const [width, height] = view.getSize();
  const targets: LabelTarget[] = [];
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return { visible, targets };

  const scale = skyScale(view);
  const space = Math.min(28, Math.max(0, scale / 5 - 2));
  const enabled = new Set(kinds);
  const waiting: { index: number; kind: LabelKind; reach: number }[] = [];
  const place = (kind: LabelKind, index: number, space: number) => {
    const [name, ra, dec] = SKY_LABELS[kind][index];
    const offset = labelOffset(kind);
    let point: [number, number] | null;
    try {
      point = view.world2pix(ra, dec);
    } catch (error) {
      // shortcut: Aladin 3.8.2 throws off-projection; remove when upstream handles missing coordinates.
      if (error instanceof TypeError) return;
      throw error;
    }
    if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return;

    const labelWidth = measure(name, kind);
    if (!Number.isFinite(labelWidth) || labelWidth <= 0) return;
    const padding = 3;
    const fontHeight = kind === "constellations" ? 15 : 13;
    // The box starts at the object, so pressing the star or galaxy itself works too.
    const left = point[0];
    const top = point[1] + offset.y - fontHeight - padding;
    const right = point[0] + offset.x + labelWidth + padding;
    const bottom = point[1] + offset.y + padding;
    if (left < 0 || top < 0 || right > width || bottom > height) return;

    const collision = targets.some(
      (other) =>
        left < other.right + space &&
        right > other.left - space &&
        top < other.bottom + space / 2 &&
        bottom > other.top - space / 2,
    );
    if (collision) return;
    if (
      controls.some(
        (control) =>
          left < control.right + CONTROL_GAP &&
          right > control.left - CONTROL_GAP &&
          top < control.bottom + CONTROL_GAP &&
          bottom > control.top - CONTROL_GAP,
      )
    )
      return;
    targets.push({ bottom, index, kind, left, right, top });
    visible[kind].add(index);
  };

  for (const kind of [
    "constellations",
    ...LABEL_KINDS.filter((kind) => kind !== "constellations" && kind !== "stars"),
    "stars",
  ] as const) {
    if (!enabled.has(kind)) continue;
    for (let index = 0; index < SKY_LABELS[kind].length; index++) {
      const reach = labelReach(kind, index);
      if (reach >= scale) place(kind, index, space);
      // Names far from their own closeness stay out: a wide view of empty sky is better quiet than full of trivia.
      else if (reach * 6 >= scale) waiting.push({ index, kind, reach });
    }
  }
  const goal = labelGoal(width, height);
  if (targets.length < goal) {
    waiting.sort((left, right) => right.reach - left.reach);
    for (const { index, kind } of waiting) {
      if (targets.length >= goal) break;
      place(kind, index, 56);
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
