import { type SQL, sql } from "drizzle-orm";
import { DateTime, Effect, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";

import { query } from "#/lib/database/database.server";
import { at } from "#/lib/database/sqlite";

import { DataError } from "../errors";
import { imageBytes } from "../images.server";
import { COVERAGE_LIMIT, IndexStatus, parseCoverage } from "./region-guide";
import type { RegionInput, RegionSelection } from "./regions";
import { wavelengthLimits } from "./wavelengths";

const IndexStatusRow = Schema.Struct({ ...IndexStatus.fields, complete: Schema.BooleanFromBit });

const status = Effect.fn("observationIndexStatus")(function* () {
  const [value] = yield* query(
    sql`SELECT (SELECT count(*)=2 FROM spherex_releases WHERE listed_at>${at("-7 days")})
        AND count(*)>0 AND coalesce(min(published_scan IS NOT NULL AND scanning IS NULL
          AND updated_at>${at("-7 days")}),0) AS complete,
      coalesce(sum(published_scan IS NOT NULL),0) AS published,count(*) AS partitions,
      strftime('%Y-%m-%dT%H:%M:%SZ',min(updated_at)) AS updated_at
      FROM spherex_partitions`,
    IndexStatusRow,
  );
  if (!value || value.published === 0)
    return yield* new DataError({
      message: "The observation index is still building. Retry shortly or open an existing cached region.",
      status: 503,
      retry_after_seconds: 30,
    });
  return value;
});
const missing = () =>
  new DataError({
    message:
      "No matching observations are indexed yet. The observation index is still building or needs refresh; this does not establish absent coverage.",
    status: 503,
    retry_after_seconds: 30,
  });

type Search = {
  ra: number;
  dec: number;
  radius: number;
  start?: string;
  end?: string;
  low: number;
  high: number;
};

// Inlines the former `spherex_search` Postgres function: the R*Tree prefilters 3D bounding boxes of unit-sphere
// footprints and the dot product keeps observations whose footprint circle meets the query circle.
export function observationSearch({ ra, dec, radius, start, end, low, high }: Search): SQL {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const x = Math.cos(radians(dec)) * Math.cos(radians(ra));
  const y = Math.cos(radians(dec)) * Math.sin(radians(ra));
  const z = Math.sin(radians(dec));
  const chord = 2 * Math.sin(radians(radius) / 2);
  return sql`spherex_observations o
    JOIN spherex_observation_bounds b ON b.id=o.id
    JOIN spherex_partitions p ON p.prefix=o.partition AND p.published_scan=o.scan
    WHERE p.release IN ('dr1','qr3') AND ${radius} BETWEEN 0 AND 2
    AND b.min_x<=${x + chord} AND b.max_x>=${x - chord}
    AND b.min_y<=${y + chord} AND b.max_y>=${y - chord}
    AND b.min_z<=${z + chord} AND b.max_z>=${z - chord}
    AND o.x*${x}+o.y*${y}+o.z*${z}>=cos(radians(o.radius+${radius}))-1e-12
    ${start ? sql`AND o.observed_at>=${start}` : sql``} ${end ? sql`AND o.observed_at<${end}` : sql``}
    AND o.em_min<=${high} AND o.em_max>=${low}`;
}

const nextDay = (date: string) =>
  DateTime.formatIso(DateTime.add(DateTime.makeUnsafe(`${date}T00:00:00Z`), { days: 1 }));

const indexedCoverage = Effect.fn("getRegionCoverage")(function* (input: RegionSelection, freq?: string) {
  const index = yield* status();
  const [low, high] = freq ? wavelengthLimits(freq) : [0.75, 5];
  const rows = yield* query(
    sql`SELECT julianday(o.observed_at)-2400000.5 AS t_min,o.em_min*1e-6 AS em_min,o.em_max*1e-6 AS em_max
    FROM ${observationSearch({ ra: input.ra, dec: input.dec, radius: input.size_deg / Math.SQRT2, low, high })}
    ORDER BY o.observed_at DESC,o.key LIMIT ${COVERAGE_LIMIT + 1}`,
    Schema.Struct({ t_min: Schema.Finite, em_min: Schema.Finite, em_max: Schema.Finite }),
  );
  if (!rows.length && !index.complete) return yield* missing();
  const coverage = yield* Effect.try({
    try: () =>
      parseCoverage(
        "t_min,em_min,em_max\n" + rows.map((row) => `${row.t_min},${row.em_min},${row.em_max}`).join("\n"),
        freq,
      ),
    catch: () =>
      new DataError({ message: "Too many indexed observations match. Choose a smaller region.", status: 503 }),
  });
  return { ...coverage, index, source: "index" as const };
});

const indexedCount = Effect.fn("countRegionPhotos")(function* (input: RegionInput) {
  const index = yield* status();
  const [low, high] = wavelengthLimits(input.freq);
  const [result] = yield* query(
    sql`SELECT count(*) AS n FROM ${observationSearch({
      ra: input.ra,
      dec: input.dec,
      radius: input.size_deg / Math.SQRT2,
      start: `${input.start_date}T00:00:00.000Z`,
      end: nextDay(input.end_date),
      low,
      high,
    })}`,
    Schema.Struct({ n: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }),
  );
  if (!result?.n && !index.complete) return yield* missing();
  return result?.n ?? 0;
});

const archiveText = (query: string) =>
  HttpClient.get(
    `https://irsa.ipac.caltech.edu/TAP/sync?${new URLSearchParams({ QUERY: query, FORMAT: "csv", MAXREC: String(COVERAGE_LIMIT + 1) })}`,
  ).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap((response) =>
      Effect.tryPromise(async () => {
        const body = Option.getOrThrow(HttpClientResponse.toWeb(response));
        return new TextDecoder().decode(await imageBytes(body, 4 * 1024 * 1024));
      }),
    ),
    Effect.timeout("15 seconds"),
    Effect.provide(FetchHttpClient.layer),
    // A redirect fails the status check above. Workers refuse to send a request with `redirect: "error"`.
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
  );
const footprint = (input: RegionSelection) =>
  `obs_collection IN ('spherex_dr1','spherex_dr1_deep','spherex_qr3','spherex_qr3_deep') AND INTERSECTS(s_region,CIRCLE('ICRS',${input.ra},${input.dec},${input.size_deg / Math.SQRT2}))=1`;

export const getRegionCoverage = Effect.fn("getRegionCoverage")(
  function* (input: RegionSelection, freq?: string) {
    const [low, high] = freq ? wavelengthLimits(freq) : [0.75, 5];
    const text = yield* archiveText(
      `SELECT TOP ${COVERAGE_LIMIT + 1} t_min,em_min,em_max FROM ivoa.obscore WHERE ${footprint(input)} AND em_min<=${high * 1e-6} AND em_max>=${low * 1e-6}`,
    );
    const coverage = yield* Effect.try(() => parseCoverage(text, freq));
    return { ...coverage, source: "irsa" as const };
  },
  (effect, input, freq) => effect.pipe(Effect.catch(() => indexedCoverage(input, freq))),
);

export const countRegionPhotos = Effect.fn("countRegionPhotos")(
  function* (input: RegionInput) {
    const mjd = (date: string) => DateTime.toEpochMillis(DateTime.makeUnsafe(date)) / 86400000 + 40587;
    const [low, high] = wavelengthLimits(input.freq);
    const text = yield* archiveText(
      `SELECT COUNT(*) AS n FROM ivoa.obscore WHERE ${footprint(input)} AND t_min>=${mjd(input.start_date)} AND t_min<${mjd(input.end_date) + 1} AND em_min<=${high * 1e-6} AND em_max>=${low * 1e-6}`,
    );
    const [header, value, ...extra] = text.trim().split(/\r?\n/);
    if (header !== "n" || extra.length) return yield* Effect.fail("Invalid IRSA count");
    return yield* Schema.decodeUnknownEffect(
      Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
    )(value);
  },
  (effect, input) => effect.pipe(Effect.catch(() => indexedCount(input))),
);
