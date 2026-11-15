import { Effect, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";

import { DataError } from "../errors";
import { imageBytes } from "../images.server";
import {
  GAIA_COLUMNS,
  gaiaQuery,
  type GaiaSource,
  MAX_OVERLAY_SOURCES,
  type OverlayCatalog,
  overlayFailure,
  OverlayQuery,
  OverlayResult,
  WISE_COLUMNS,
  wiseCone,
  type WiseSource,
} from "./overlays";

const GAIA_TAP = "https://gea.esac.esa.int/tap-server/tap/sync";
const GAIA_MIRROR = "https://gaia.ari.uni-heidelberg.de/tap/sync";
const WISE_GATOR = "https://irsa.ipac.caltech.edu/cgi-bin/Gator/nph-query";
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const invalidResponse = () =>
  new DataError({ message: "The catalogue service did not answer. Try again shortly.", status: 502 });
const Position = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1)),
  ra: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 360 })),
  dec: Schema.Finite.check(Schema.isBetween({ minimum: -90, maximum: 90 })),
});

/** Parses comma-separated TAP output (no quoted commas occur in these columns) into header-keyed rows. */
export function parseCsv(text: string, required: readonly string[] = GAIA_COLUMNS) {
  const [header, ...lines] = text.trim().split(/\r?\n/);
  const names = (header ?? "").split(",").map((name) => name.trim());
  if (!required.every((name) => names.includes(name))) throw new Error("Invalid catalogue header.");
  return lines
    .filter((line) => line.length > 0)
    .map((line) => {
      const cells = line.split(",");
      if (cells.length !== names.length) throw new Error("Invalid catalogue row.");
      return Object.fromEntries(cells.map((cell, index) => [names[index] ?? "", cell.trim()]));
    });
}

/** Parses an IPAC ASCII table (comment lines, four header rows, then whitespace-separated rows). */
export function parseIpacTable(text: string) {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("\\"));
  const header = lines[0];
  if (lines.length < 4 || !lines.slice(0, 4).every((line) => line.startsWith("|") && line.endsWith("|")))
    throw new Error("Invalid catalogue header.");
  const names = header
    .split("|")
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
  if (!WISE_COLUMNS.every((name) => names.includes(name))) throw new Error("Invalid catalogue header.");
  return lines.slice(4).map((line) => {
    const cells = line.split(/\s+/);
    if (cells.length !== names.length) throw new Error("Invalid catalogue row.");
    return Object.fromEntries(cells.map((cell, index) => [names[index] ?? "", cell]));
  });
}

const number = (value: string | undefined) => {
  if (value === undefined || value.trim() === "" || value.toLowerCase() === "null") return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error("Invalid catalogue number.");
  return parsed;
};

export const toGaia = (row: Record<string, string>): GaiaSource => ({
  id: row.source_id ?? "",
  ra: number(row.ra) ?? Number.NaN,
  dec: number(row.dec) ?? Number.NaN,
  g: number(row.phot_g_mean_mag),
  parallax_mas: number(row.parallax),
  pmra_mas_yr: number(row.pmra),
  pmdec_mas_yr: number(row.pmdec),
  ruwe: number(row.ruwe),
  duplicated: ["true", "1"].includes(row.duplicated_source?.toLowerCase() ?? ""),
});

export const toWise = (row: Record<string, string>): WiseSource => ({
  id: row.designation ?? "",
  ra: number(row.ra) ?? Number.NaN,
  dec: number(row.dec) ?? Number.NaN,
  w1: number(row.w1mpro),
  w2: number(row.w2mpro),
  w3: number(row.w3mpro),
  w4: number(row.w4mpro),
  extended: number(row.ext_flg) ?? 0,
  contamination: row.cc_flags ?? "",
  blend: number(row.nb) ?? 1,
});

export const normalizeOverlayQuery = (params: Record<string, string>) =>
  Schema.decodeUnknownEffect(OverlayQuery)(params).pipe(
    Effect.mapError(
      () => new DataError({ message: "Provide catalog (gaia or wise), ra, dec and radius (degrees).", status: 400 }),
    ),
    Effect.map((query) => ({
      catalog: query.catalog,
      // 0.001 degrees is 3.6 arcsec: near-identical views share one cached answer.
      ra: Number(query.ra.toFixed(3)),
      dec: Number(query.dec.toFixed(3)),
      radius: Number(query.radius.toFixed(3)),
    })),
  );

const fetchText = (url: string, timeout: `${number} seconds` = "25 seconds") =>
  HttpClient.get(url).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap((response) =>
      Effect.tryPromise(async () => {
        const body = Option.getOrThrow(HttpClientResponse.toWeb(response));
        return new TextDecoder().decode(await imageBytes(body, MAX_RESPONSE_BYTES));
      }),
    ),
    Effect.timeout(timeout),
    Effect.provide(FetchHttpClient.layer),
    Effect.mapError(invalidResponse),
  );

const validateResult = (result: unknown) =>
  Schema.decodeUnknownEffect(OverlayResult)(result).pipe(
    Effect.tap((value) => Schema.decodeUnknownEffect(Schema.Array(Position))(value.sources)),
    Effect.mapError(invalidResponse),
  );

export const fetchOverlay = Effect.fn("fetchOverlay")(
  function* (query: { catalog: OverlayCatalog; ra: number; dec: number; radius: number }) {
    if (query.catalog === "gaia") {
      const params = new URLSearchParams({
        REQUEST: "doQuery",
        LANG: "ADQL",
        FORMAT: "csv",
        QUERY: gaiaQuery(query.ra, query.dec, query.radius),
      });
      const mirrorParams = new URLSearchParams(params);
      // The partner's global magnitude sort can scan the full catalog before applying the cone.
      mirrorParams.set("QUERY", params.get("QUERY")!.replace(" ORDER BY phot_g_mean_mag", ""));
      const read = (url: string, timeout: `${number} seconds`, search = params) =>
        fetchText(`${url}?${search}`, timeout).pipe(
          Effect.flatMap((text) =>
            Effect.try({
              try: () => {
                const rows = parseCsv(text);
                const sources = rows.map(toGaia).sort((a, b) => (a.g ?? Infinity) - (b.g ?? Infinity));
                return {
                  catalog: "gaia",
                  truncated: rows.length > MAX_OVERLAY_SOURCES,
                  sources: sources.slice(0, MAX_OVERLAY_SOURCES),
                };
              },
              catch: invalidResponse,
            }),
          ),
          Effect.flatMap(validateResult),
        );
      return yield* read(GAIA_TAP, "8 seconds").pipe(Effect.catch(() => read(GAIA_MIRROR, "17 seconds", mirrorParams)));
    }
    const text = yield* fetchText(`${WISE_GATOR}?${new URLSearchParams(wiseCone(query.ra, query.dec, query.radius))}`);
    const result = yield* Effect.try({
      try: () => {
        const sources = parseIpacTable(text)
          .map(toWise)
          .filter((source) => source.w1 !== null)
          .sort((a, b) => (a.w1 ?? 99) - (b.w1 ?? 99));
        return {
          catalog: "wise",
          truncated: sources.length > MAX_OVERLAY_SOURCES,
          sources: sources.slice(0, MAX_OVERLAY_SOURCES),
        };
      },
      catch: invalidResponse,
    });
    return yield* validateResult(result);
  },
  (effect, query) =>
    effect.pipe(
      Effect.mapError(
        () => new DataError({ message: overlayFailure(query.catalog), status: 502, retry_after_seconds: 60 }),
      ),
    ),
);
