import { sql } from "drizzle-orm";
import { Effect, Schema } from "effect";

import { query } from "#/lib/database/database.server";

import processing from "../../../src-worker/processing-version.json";
import { DataError } from "../errors";
import { COVERAGE_LIMIT, IndexStatus, parseCoverage } from "./region-guide";
import type { RegionInput, RegionSelection } from "./regions";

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

export const getRegionCoverage = Effect.fn("getRegionCoverage")(function* (input: RegionSelection) {
  const index = yield* status();
  const rows = yield* query(
    sql`SELECT (extract(epoch FROM observed_at)/86400+40587)::float8 AS t_min,
    em_min*1e-6 AS em_min,em_max*1e-6 AS em_max
    FROM spherex_search(${input.ra},${input.dec},${input.size_deg / Math.SQRT2},NULL,NULL,0.9075,0.9335,ARRAY['dr1','qr3'])
    WHERE detector=1 ORDER BY observed_at DESC,key LIMIT ${COVERAGE_LIMIT + 1}`,
    Schema.Struct({ t_min: Schema.Finite, em_min: Schema.Finite, em_max: Schema.Finite }),
  );
  if (!rows.length && !index.complete) return yield* missing();
  const coverage = yield* Effect.try({
    try: () =>
      parseCoverage("t_min,em_min,em_max\n" + rows.map((row) => `${row.t_min},${row.em_min},${row.em_max}`).join("\n")),
    catch: () =>
      new DataError({ message: "Too many indexed observations match. Choose a smaller region.", status: 503 }),
  });
  return { ...coverage, index };
});

export const countRegionPhotos = Effect.fn("countRegionPhotos")(function* (input: RegionInput) {
  const index = yield* status();
  const [low, high] = processing.wavelengths[input.freq];
  const [result] = yield* query(
    sql`SELECT count(*)::float8 AS n FROM spherex_search(
    ${input.ra},${input.dec},${input.size_deg / Math.SQRT2},${input.start_date}::date,
    ${input.end_date}::date+interval '1 day',${low},${high},ARRAY['dr1','qr3']) WHERE detector=1`,
    Schema.Struct({ n: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }),
  );
  if (!result?.n && !index.complete) return yield* missing();
  return result?.n ?? 0;
});
