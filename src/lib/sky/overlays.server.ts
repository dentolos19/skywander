import { Effect, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";

import { DataError } from "../errors";
import {
  type GaiaSource,
  gaiaQuery,
  MAX_OVERLAY_SOURCES,
  type OverlayCatalog,
  type OverlayResult,
  OverlayQuery,
  type WiseSource,
  wiseCone,
} from "./overlays";

const GAIA_TAP = "https://gea.esac.esa.int/tap-server/tap/sync";
const WISE_GATOR = "https://irsa.ipac.caltech.edu/cgi-bin/Gator/nph-query";

/** Parses comma-separated TAP output (no quoted commas occur in these columns) into header-keyed rows. */
export function parseCsv(text: string) {
  const [header, ...lines] = text.trim().split(/\r?\n/);
  const names = (header ?? "").split(",");
  return lines
    .filter((line) => line.length > 0)
    .map((line) => Object.fromEntries(line.split(",").map((cell, index) => [names[index] ?? "", cell])));
}

/** Parses an IPAC ASCII table (comment lines, four header rows, then whitespace-separated rows). */
export function parseIpacTable(text: string) {
  const lines = text.split(/\r?\n/).filter((line) => line.length > 0 && !line.startsWith("\\"));
  const header = lines[0];
  if (!header?.startsWith("|")) return [];
  const names = header.split("|").map((name) => name.trim()).filter((name) => name.length > 0);
  return lines
    .slice(4)
    .map((line) => line.trim().split(/\s+/))
    .filter((cells) => cells.length === names.length)
    .map((cells) => Object.fromEntries(cells.map((cell, index) => [names[index] ?? "", cell])));
}

const number = (value: string | undefined) => {
  if (value === undefined || value === "" || value.toLowerCase() === "null") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

export const toGaia = (row: Record<string, string>): GaiaSource => ({
  id: row.source_id ?? "",
  ra: Number(row.ra),
  dec: Number(row.dec),
  g: number(row.phot_g_mean_mag),
  parallax_mas: number(row.parallax),
  pmra_mas_yr: number(row.pmra),
  pmdec_mas_yr: number(row.pmdec),
  ruwe: number(row.ruwe),
  duplicated: row.duplicated_source?.toLowerCase() === "true",
});

export const toWise = (row: Record<string, string>): WiseSource => ({
  id: row.designation ?? "",
  ra: Number(row.ra),
  dec: Number(row.dec),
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
      // 0.0001 degrees is 0.36 arcsec: near-identical views share one cached answer.
      ra: Number(query.ra.toFixed(3)),
      dec: Number(query.dec.toFixed(3)),
      radius: Number(query.radius.toFixed(3)),
    })),
  );

const fetchText = (url: string) =>
  HttpClient.get(url).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap((response) => response.text),
    Effect.timeout("25 seconds"),
    Effect.provide(FetchHttpClient.layer),
    Effect.mapError(
      () => new DataError({ message: "The catalogue service did not answer. Try again shortly.", status: 502 }),
    ),
  );

export const fetchOverlay = Effect.fn("fetchOverlay")(function* (query: {
  catalog: OverlayCatalog;
  ra: number;
  dec: number;
  radius: number;
}) {
  if (query.catalog === "gaia") {
    const params = new URLSearchParams({
      REQUEST: "doQuery",
      LANG: "ADQL",
      FORMAT: "csv",
      QUERY: gaiaQuery(query.ra, query.dec, query.radius),
    });
    const rows = parseCsv(yield* fetchText(`${GAIA_TAP}?${params}`));
    return {
      catalog: "gaia",
      truncated: rows.length > MAX_OVERLAY_SOURCES,
      sources: rows.slice(0, MAX_OVERLAY_SOURCES).map(toGaia),
    } satisfies OverlayResult;
  }
  const rows = parseIpacTable(yield* fetchText(`${WISE_GATOR}?${new URLSearchParams(wiseCone(query.ra, query.dec, query.radius))}`));
  const sources = rows
    .map(toWise)
    .filter((source) => source.w1 !== null)
    .sort((a, b) => (a.w1 ?? 99) - (b.w1 ?? 99));
  return {
    catalog: "wise",
    truncated: sources.length > MAX_OVERLAY_SOURCES,
    sources: sources.slice(0, MAX_OVERLAY_SOURCES),
  } satisfies OverlayResult;
});
