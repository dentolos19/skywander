import type { Aladin } from "aladin-lite";
import { Effect, Option, Predicate, Schema, SchemaGetter, SchemaParser } from "effect";

import { COMPARE_MODES } from "../atlas/display";
import { regionHalfWidth } from "../atlas/regions";
import { Uuid } from "../atlas/selection";
import { OVERLAY_CATALOGS } from "./overlays";

export const WHOLE_SKY = { ra: 270, dec: 66.5607, fov: 360 };
export const PROJECTION_FOV = { AIT: 360, SIN: 180 };
export function maxFov(projection: keyof typeof PROJECTION_FOV, regionWidth?: number) {
  return Math.min(PROJECTION_FOV[projection], regionWidth === undefined ? Infinity : Math.max(0.1, regionWidth * 3));
}

export function constrainRegion(
  position: [number, number],
  region: { ra: number; dec: number; size_deg: number } | null,
): [number, number] {
  if (!region) return position;
  const rad = Math.PI / 180;
  const latitude = position[1] * rad;
  const center = region.dec * rad;
  const longitude = (position[0] - region.ra) * rad;
  const denominator =
    Math.sin(center) * Math.sin(latitude) + Math.cos(center) * Math.cos(latitude) * Math.cos(longitude);
  if (denominator <= 0) return [region.ra, region.dec];
  // Match the requested footprint's TAN plane, including RA wrap and polar fields.
  const x = (Math.cos(latitude) * Math.sin(longitude)) / denominator;
  const y =
    (Math.cos(center) * Math.sin(latitude) - Math.sin(center) * Math.cos(latitude) * Math.cos(longitude)) / denominator;
  const half = regionHalfWidth(region.size_deg) * rad;
  if (Math.abs(x) <= half + 1e-12 && Math.abs(y) <= half + 1e-12) return position;
  const boundedX = Math.max(-half, Math.min(half, x));
  const boundedY = Math.max(-half, Math.min(half, y));
  const base = Math.cos(center) - boundedY * Math.sin(center);
  return [
    (((region.ra + Math.atan2(boundedX, base) / rad) % 360) + 360) % 360,
    Math.atan2(Math.sin(center) + boundedY * Math.cos(center), Math.hypot(base, boundedX)) / rad,
  ];
}

export function observeSkyZoom(
  target: EventTarget,
  view: Pick<Aladin, "getSize">,
  onZoom: () => void,
  onResize: () => void,
  signal: AbortSignal,
) {
  let dimensions = view.getSize();
  // shortcut: Aladin 3.8.2 emits this after its deferred WASM resize; use a public post-resize event when available.
  target.addEventListener(
    "AL:zoom.changed",
    () => {
      onZoom();
      const size = view.getSize();
      if (size[0] === dimensions[0] && size[1] === dimensions[1]) return;
      dimensions = size;
      onResize();
    },
    { signal },
  );
}
const OTHER_LABEL_KINDS = ["nebulae", "clusters", "remnants", "asterisms", "clouds", "doubles"] as const;
export const LABEL_KINDS = ["stars", "galaxies", ...OTHER_LABEL_KINDS, "constellations"] as const;
export const Camera = Schema.Struct({ ra: Schema.Finite, dec: Schema.Finite, fov: Schema.Finite });
export type Camera = typeof Camera.Type;
export type MapSearch = ReturnType<typeof parseMapSearch>;

/**
 * The first view of a visit without a link: Orion's Belt with the Orion Nebula below it, filling any screen. Wide
 * screens leave room at the left for the getting-started card. Phones fit the pair between the controls and the card,
 * which is shorter on short screens (see `.sky-guide` in `styles.css`).
 */
export function openingCamera(width: number, height: number): Camera {
  const phone = width <= 640;
  const span = phone ? 5.1 / Math.max(100, height - (height > 720 ? 527 : 428)) : 9 / Math.max(1, height);
  const fov = Math.min(Math.max(7, span * width), 60);
  // The Belt's highest star, at -0.3°, stays below the top controls.
  const dec = -0.3 - (height / 2 - (phone ? 155 : 90)) * (fov / Math.max(1, width));
  return phone ? { ra: 84.1, dec, fov } : { ra: 84.2 + fov * 0.09, dec: Math.max(-3.4, dec), fov };
}

/** Whether the view still shows Orion's Belt and nebula much as the opening camera framed them. */
export function isOpeningView({ ra, dec, fov }: Camera) {
  return Math.abs(ra - 84.5) < fov / 3 && Math.abs(dec + 3.6) < fov / 3 && fov > 4 && fov < 40;
}

/** A link opens where it points. Without a position, the view starts at the opening camera for this screen. */
export function startingCamera({ ra, dec, fov }: Partial<Camera>): Camera {
  if (ra !== undefined && dec !== undefined && fov !== undefined) return { ra, dec, fov };
  return typeof window === "undefined" ? WHOLE_SKY : openingCamera(window.innerWidth, window.innerHeight);
}

const boundedNumber = (lower: number, upper: number) =>
  Schema.Unknown.pipe(
    Schema.decodeTo(Schema.Finite.check(Schema.isBetween({ minimum: lower, maximum: upper })), {
      decode: SchemaGetter.transform(Number),
      encode: SchemaGetter.passthrough(),
    }),
  );
const labelKinds = Schema.mutable(Schema.Array(Schema.Literals(LABEL_KINDS)));
const labels = Schema.Union([Schema.String, Schema.Array(Schema.Literals(LABEL_KINDS))]).pipe(
  Schema.decodeTo(labelKinds, {
    decode: SchemaGetter.transformEffect((value, options) =>
      SchemaParser.decodeUnknownEffect(labelKinds)(
        Predicate.isString(value) ? (value === "" ? [] : value.split(",")) : value,
        options,
      ).pipe(Effect.map((selected) => LABEL_KINDS.filter((kind) => selected.includes(kind)))),
    ),
    encode: SchemaGetter.transform((value) => value.join(",")),
  }),
  Schema.withDecodingDefault(Effect.succeed(LABEL_KINDS.join(","))),
);
const overlayKinds = Schema.mutable(Schema.Array(Schema.Literals(OVERLAY_CATALOGS)));
const overlays = Schema.Union([Schema.String, Schema.Array(Schema.Literals(OVERLAY_CATALOGS))]).pipe(
  Schema.decodeTo(overlayKinds, {
    decode: SchemaGetter.transformEffect((value, options) =>
      SchemaParser.decodeUnknownEffect(overlayKinds)(
        Predicate.isString(value) ? (value === "" ? [] : value.split(",")) : value,
        options,
      ).pipe(Effect.map((selected) => OVERLAY_CATALOGS.filter((kind) => selected.includes(kind)))),
    ),
    encode: SchemaGetter.transform((value) => value.join(",")),
  }),
  Schema.withDecodingDefault(Effect.succeed("")),
);
const MapSearchInput = Schema.Struct({
  projection: Schema.Literals(["AIT", "SIN"]).pipe(Schema.withDecodingDefault(Effect.succeed("AIT" as const))),
  region: Schema.optional(Schema.String.check(Schema.isPattern(/^[\w.-]{1,64}$/))),
  freq: Schema.optional(Schema.String.check(Schema.isPattern(/^[\w.-]{1,64}$/))),
  request: Schema.optional(Schema.Union([Uuid, Schema.Literal("")])),
  product: Schema.optional(Uuid),
  product_channel: Schema.optional(
    Schema.Union([Schema.Int, Schema.FiniteFromString.check(Schema.isInt())]).check(
      Schema.isBetween({ minimum: 0, maximum: 101 }),
      Schema.makeFilter((value) => value !== 50 && value !== 51),
    ),
  ),
  snapshot: Schema.optional(Schema.Union([Uuid, Schema.Literal("")])),
  candidate: Schema.optional(Schema.String.check(Schema.isPattern(/^([0-9a-f]{16})?$/))),
  compare: Schema.Literals(COMPARE_MODES).pipe(Schema.withDecodingDefault(Effect.succeed("off" as const))),
  compare_snapshot: Schema.optional(Uuid),
  compare_fade: boundedNumber(0, 1).pipe(Schema.withDecodingDefault(Effect.succeed(0.5))),
  overlays,
  labels,
  mode: Schema.NullOr(Schema.Literals(["explore", "spherex"])).pipe(
    Schema.decodeTo(Schema.Literals(["explore", "spherex"]), {
      decode: SchemaGetter.transform((mode) => mode ?? "explore"),
      encode: SchemaGetter.passthrough(),
    }),
    Schema.withDecodingDefault(Effect.succeed("explore" as const)),
  ),
  ra: Schema.optional(boundedNumber(-36000, 36000)),
  dec: Schema.optional(boundedNumber(-90, 90)),
  fov: Schema.optional(boundedNumber(0.01, 360)),
});
const decodeSearch = Schema.decodeUnknownOption(MapSearchInput);
/** Reads a shared link. A mistyped or cut-off value falls back to its default, so the link still opens the sky. */
export function parseMapSearch(input: Record<string, unknown>) {
  const given = {
    ...input,
    region: input.region === "" ? undefined : input.region,
    freq: input.freq === "" ? undefined : input.freq,
    product: input.product === "" ? undefined : input.product,
    product_channel: input.product_channel === "" ? undefined : input.product_channel,
    candidate: input.candidate === "" ? undefined : input.candidate,
    compare_snapshot: input.compare_snapshot === "" ? undefined : input.compare_snapshot,
    compare_fade: input.compare_fade === "" ? undefined : input.compare_fade,
  };
  const search = Option.getOrElse(decodeSearch(given), () =>
    Schema.decodeUnknownSync(MapSearchInput)(
      Object.fromEntries(
        Object.entries(given).filter(([name, value]) => Option.isSome(decodeSearch({ [name]: value }))),
      ),
    ),
  );
  const { ra, dec, fov, ...rest } = search;
  // A link that gives only part of a position keeps the whole-sky values it always had for the rest.
  const camera: Partial<Camera> =
    ra === undefined && dec === undefined && fov === undefined
      ? {}
      : {
          ra: (((ra ?? WHOLE_SKY.ra) % 360) + 360) % 360,
          dec: dec ?? WHOLE_SKY.dec,
          fov: Math.min(fov ?? WHOLE_SKY.fov, PROJECTION_FOV[search.projection]),
        };
  return {
    ...rest,
    ...camera,
    compare_snapshot: search.compare_snapshot?.toLowerCase(),
    product: search.product?.toLowerCase(),
  };
}

export function isComparisonAllowed(
  selected: string | undefined,
  comparison: string | undefined,
  local: readonly { id: string }[],
  compatible: readonly { id: string }[],
) {
  if (!selected || !comparison || selected.toLowerCase() === comparison.toLowerCase()) return false;
  const id = comparison.toLowerCase();
  return local.some((item) => item.id.toLowerCase() === id) || compatible.some((item) => item.id.toLowerCase() === id);
}

export function worldAt(view: Pick<Aladin, "pix2world">, x: number, y: number) {
  try {
    return view.pix2world(x, y);
  } catch (error) {
    // shortcut: Aladin 3.8.2 throws off-projection; remove when upstream handles missing coordinates.
    if (!(error instanceof TypeError)) throw error;
  }
}

export function inView(
  view: Pick<Aladin, "getSize" | "world2pix" | "getFov">,
  ra: number,
  dec: number,
  regionWidth: number,
) {
  const point = view.world2pix(ra, dec);
  const [width, height] = view.getSize();
  return Boolean(
    point &&
    point[0] >= 0 &&
    point[0] < width &&
    point[1] >= 0 &&
    point[1] < height &&
    view.getFov()[0] <= Math.max(0.1, regionWidth * 3) + 1e-6,
  );
}
