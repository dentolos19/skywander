import { Schema } from "effect";

/** Largest overlay radius the server will query, in degrees. SPHEREx regions are at most 1 degree wide. */
export const MAX_OVERLAY_RADIUS_DEG = 0.75;
export const MAX_OVERLAY_SOURCES = 600;
export const GAIA_COLUMNS = [
  "source_id",
  "ra",
  "dec",
  "phot_g_mean_mag",
  "parallax",
  "pmra",
  "pmdec",
  "ruwe",
  "duplicated_source",
];
export const WISE_COLUMNS = [
  "designation",
  "ra",
  "dec",
  "w1mpro",
  "w2mpro",
  "w3mpro",
  "w4mpro",
  "ext_flg",
  "cc_flags",
  "nb",
];

export const OVERLAY_CATALOGS = ["gaia", "wise"] as const;
export type OverlayCatalog = (typeof OVERLAY_CATALOGS)[number];

/** Catalogs whose on/off state differs between two settings; only these need a refresh. */
export const changedCatalogs = (
  before: Record<OverlayCatalog, boolean>,
  after: Record<OverlayCatalog, boolean>,
): OverlayCatalog[] => OVERLAY_CATALOGS.filter((id) => before[id] !== after[id]);

/** Views wider than this would need too many sources to be useful; the layer asks the user to zoom in. */
export const OVERLAY_MAX_FOV_DEG = 1.5;

/** What one overlay layer is doing; `fov` is the map width in degrees when the state was set. */
export type OverlayStatus =
  | { state: "off" }
  | { state: "loading" }
  | { state: "zoom"; fov: number }
  | { state: "error"; message: string }
  | { state: "ok"; shown: number; flagged: number; truncated: boolean; fov: number };

const degrees = (value: number) => `${value >= 10 ? value.toFixed(0) : value.toFixed(1)}°`;

/** The short line under each overlay checkbox in the Layers panel. */
export function overlayMessage(status: OverlayStatus) {
  switch (status.state) {
    case "loading":
      return "Loading sources…";
    case "zoom":
      return `Paused: the map is ${degrees(status.fov)} wide. Zoom in to ${OVERLAY_MAX_FOV_DEG}° or less to load sources.`;
    case "error":
      return status.message;
    case "ok":
      if (status.shown === 0) return "No sources in the searched area.";
      return `${status.shown} sources shown${status.flagged ? `, ${status.flagged} flagged` : ""}.${
        status.truncated ? ` Only ${MAX_OVERLAY_SOURCES} are shown; zoom in to see more sources.` : ""
      }`;
    default:
      return "";
  }
}

/** On-map notice when a switched-on overlay cannot show everything at this zoom, with the width to zoom to. */
export function overlayNotice(status: Record<OverlayCatalog, OverlayStatus>) {
  const names = (ids: OverlayCatalog[]) => ids.map((id) => OVERLAYS[id].name).join(" and ");
  const tooWide = OVERLAY_CATALOGS.filter((id) => status[id].state === "zoom");
  const wide = tooWide.length ? status[tooWide[0]] : undefined;
  if (wide?.state === "zoom") {
    return {
      kind: "zoom" as const,
      text: `Zoom in until the map is about ${OVERLAY_MAX_FOV_DEG}° wide to see ${names(tooWide)} (now ${degrees(wide.fov)}).`,
      targetFov: OVERLAY_MAX_FOV_DEG,
    };
  }
  const truncated = OVERLAY_CATALOGS.filter((id) => {
    const value = status[id];
    return value.state === "ok" && value.truncated;
  });
  const full = truncated.length ? status[truncated[0]] : undefined;
  if (full?.state === "ok") {
    return {
      kind: "truncated" as const,
      text: `Only ${MAX_OVERLAY_SOURCES} ${names(truncated)} in the searched area are shown. Zoom in to see more sources.`,
      targetFov: full.fov / 2,
    };
  }
  return null;
}

export const OVERLAYS: Record<
  OverlayCatalog,
  { name: string; color: string; shape: "circle" | "square"; source: string; description: string }
> = {
  gaia: {
    name: "Gaia stars",
    color: "#38bdf8",
    shape: "circle",
    source: "Gaia DR3 (ESA)",
    description: "Stars with proper motions, from Gaia DR3. Hover or click a marker for details.",
  },
  wise: {
    name: "WISE sources",
    color: "#fb923c",
    shape: "square",
    source: "AllWISE (NASA/IPAC)",
    description: "Infrared sources from AllWISE, with its contamination flags.",
  },
};

const Position = { ra: Schema.Finite, dec: Schema.Finite };
const Magnitude = Schema.NullOr(Schema.Finite);

export const GaiaSource = Schema.Struct({
  id: Schema.String,
  ...Position,
  g: Magnitude,
  parallax_mas: Schema.NullOr(Schema.Finite),
  pmra_mas_yr: Schema.NullOr(Schema.Finite),
  pmdec_mas_yr: Schema.NullOr(Schema.Finite),
  ruwe: Schema.NullOr(Schema.Finite),
  duplicated: Schema.Boolean,
});
export type GaiaSource = typeof GaiaSource.Type;

export const WiseSource = Schema.Struct({
  id: Schema.String,
  ...Position,
  w1: Magnitude,
  w2: Magnitude,
  w3: Magnitude,
  w4: Magnitude,
  extended: Schema.Int,
  contamination: Schema.String,
  blend: Schema.Int,
});
export type WiseSource = typeof WiseSource.Type;

export const overlayFailure = (catalog: OverlayCatalog) =>
  catalog === "gaia"
    ? "The Gaia catalog and its partner mirror are unavailable or returned unreadable data. Wait a minute, then toggle Gaia off and on in Layers. A smaller view may help. Sky imagery remains available."
    : "The NASA AllWISE catalog is unavailable or returned unreadable data. Wait a minute, then toggle AllWISE off and on in Layers. A smaller view may help. Sky imagery remains available.";

export const OverlayResult = Schema.Union([
  Schema.Struct({
    catalog: Schema.Literal("gaia"),
    truncated: Schema.Boolean,
    sources: Schema.Array(GaiaSource),
  }),
  Schema.Struct({
    catalog: Schema.Literal("wise"),
    truncated: Schema.Boolean,
    sources: Schema.Array(WiseSource),
  }),
]);
export type OverlayResult = typeof OverlayResult.Type;

export const OverlayQuery = Schema.Struct({
  catalog: Schema.Literals(OVERLAY_CATALOGS),
  ra: Schema.FiniteFromString.check(Schema.isBetween({ minimum: 0, maximum: 360 })),
  dec: Schema.FiniteFromString.check(Schema.isBetween({ minimum: -90, maximum: 90 })),
  radius: Schema.FiniteFromString.check(Schema.isBetween({ minimum: 0.005, maximum: MAX_OVERLAY_RADIUS_DEG })),
});

/** Search radius follows the view width, up to the server limit. */
export const overlayRadius = (fovDeg: number) => Math.min(MAX_OVERLAY_RADIUS_DEG, Math.max(0.005, fovDeg * 0.75));

/** Gaia RUWE above this means the single-star astrometric fit is poor (a Gaia team recommendation). */
export const RUWE_LIMIT = 1.4;

// AllWISE cc_flags: one letter per band W1..W4. Upper case: the detection is probably spurious (a
// feature of a nearby bright source); lower case: the measurement may be contaminated by one.
const WISE_CONTAMINANTS: Record<string, string> = {
  d: "diffraction spike",
  p: "persistence",
  h: "halo",
  o: "optical ghost",
};

export function describeWiseContamination(flags: string) {
  const bands = ["W1", "W2", "W3", "W4"];
  const notes: string[] = [];
  [...flags].slice(0, 4).forEach((letter, index) => {
    const meaning = WISE_CONTAMINANTS[letter.toLowerCase()];
    if (!meaning) return;
    notes.push(
      `${bands[index]}: ${letter === letter.toUpperCase() ? `probably spurious (${meaning})` : `possible ${meaning}`}`,
    );
  });
  return notes;
}

const EXTENDED_MEANINGS = [
  "point-like",
  "extended: profile-fit χ² too high",
  "extended: 2MASS extended-source match",
  "extended: 2MASS extended-source match, profile-fit poor",
  "extended: in a 2MASS XSC area",
  "extended: in an LGA area",
];

export const describeWiseExtended = (flag: number) => EXTENDED_MEANINGS[flag] ?? `flag ${flag}`;

const mag = (value: number | null, digits = 2) => (value === null ? "–" : value.toFixed(digits));

/** Lines shown when a marker is opened; contamination is listed first so it is not missed. */
export function gaiaDetails(source: GaiaSource) {
  const flags: string[] = [];
  if (source.ruwe !== null && source.ruwe > RUWE_LIMIT)
    flags.push(`poor astrometric fit (RUWE ${source.ruwe.toFixed(2)})`);
  if (source.duplicated) flags.push("duplicated source");
  const proper =
    source.pmra_mas_yr === null || source.pmdec_mas_yr === null
      ? "–"
      : `${source.pmra_mas_yr.toFixed(1)}, ${source.pmdec_mas_yr.toFixed(1)}`;
  return {
    title: `Gaia DR3 ${source.id}`,
    flags,
    rows: [
      ["G magnitude", mag(source.g)],
      ["Parallax (mas)", mag(source.parallax_mas)],
      ["Proper motion RA, Dec (mas/yr)", proper],
    ] as [string, string][],
  };
}

export function wiseDetails(source: WiseSource) {
  const flags = describeWiseContamination(source.contamination);
  if (source.extended > 0) flags.push(describeWiseExtended(source.extended));
  if (source.blend > 1) flags.push(`blended (${source.blend} components)`);
  return {
    title: `AllWISE ${source.id}`,
    flags,
    rows: [
      ["W1 3.4 µm", mag(source.w1)],
      ["W2 4.6 µm", mag(source.w2)],
      ["W3 12 µm", mag(source.w3)],
      ["W4 22 µm", mag(source.w4)],
    ] as [string, string][],
  };
}

/** Gaia ADQL for the brightest sources in a cone (ESA TAP). */
export function gaiaQuery(ra: number, dec: number, radius: number) {
  return [
    `SELECT TOP ${MAX_OVERLAY_SOURCES + 1} ${GAIA_COLUMNS.join(", ")}`,
    "FROM gaiadr3.gaia_source",
    `WHERE 1=CONTAINS(POINT('ICRS',ra,dec),CIRCLE('ICRS',${ra},${dec},${radius})) AND phot_g_mean_mag IS NOT NULL`,
    "ORDER BY phot_g_mean_mag",
  ].join(" ");
}

/** Faintest W1 magnitude requested, tightened for wide views so the cone returns a bounded number of rows. */
export const wiseMagnitudeLimit = (radius: number) => (radius <= 0.25 ? 15 : radius <= 0.5 ? 13.5 : 12);

/** IRSA Gator cone-search parameters for AllWISE (radius in arcseconds); its general TAP service is far slower. */
export function wiseCone(ra: number, dec: number, radius: number) {
  return {
    catalog: "allwise_p3as_psd",
    spatial: "Cone",
    objstr: `${ra} ${dec}`,
    radius: String(Math.round(radius * 3600)),
    radunits: "arcsec",
    outfmt: "1",
    selcols: WISE_COLUMNS.join(","),
    constraints: `w1mpro < ${wiseMagnitudeLimit(radius)}`,
  };
}
