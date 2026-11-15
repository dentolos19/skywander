import { sql } from "drizzle-orm";
import { DateTime, Effect, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";

import { query } from "#/lib/database/database.server";

import { DataError } from "../errors";
import { imageBytes } from "../images.server";
import { COVERAGE_LIMIT, IndexStatus, parseCoverage } from "./region-guide";
import type { RegionInput, RegionSelection } from "./regions";
import { wavelengthLimits } from "./wavelengths";

const status = Effect.fn("observationIndexStatus")(function* () {
  const [value] = yield* query(sql`SELECT * FROM spherex_index_status()`, IndexStatus);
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

const indexedCoverage = Effect.fn("getRegionCoverage")(function* (input: RegionSelection, freq?: string) {
  const index = yield* status();
  const [low, high] = freq ? wavelengthLimits(freq) : [0.75, 5];
  const rows = yield* query(
    sql`SELECT (extract(epoch FROM observed_at)/86400+40587)::float8 AS t_min,
    em_min*1e-6 AS em_min,em_max*1e-6 AS em_max
    FROM spherex_search(${input.ra},${input.dec},${input.size_deg / Math.SQRT2},NULL,NULL,${low},${high},ARRAY['dr1','qr3'])
    ORDER BY observed_at DESC,key LIMIT ${COVERAGE_LIMIT + 1}`,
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
    sql`SELECT count(*)::float8 AS n FROM spherex_search(
    ${input.ra},${input.dec},${input.size_deg / Math.SQRT2},${input.start_date}::date,
    ${input.end_date}::date+interval '1 day',${low},${high},ARRAY['dr1','qr3'])`,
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
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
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
