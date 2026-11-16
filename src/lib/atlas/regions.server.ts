import { type SQL, sql } from "drizzle-orm";
import { DateTime, Effect, Schema } from "effect";

import { Database, query } from "#/lib/database/database.server";

import { DataError } from "../errors";
import { countRegionPhotos, getRegionCoverage } from "./photo-count.server";
import { PROCESSING_QUOTAS, QuotaState, quotaStatus } from "./quotas";
import {
  CachedRegion,
  PROCESSING_VERSION,
  RegionEvidence,
  regionFootprint,
  RegionInput,
  regionParameters,
  RegionRequest,
  regionRequestKey,
  RegionSelection,
} from "./regions";
import { Uuid } from "./selection";
import { wakeWorker } from "./worker";
import { WORKER_LIMIT } from "./worker-pool";

type Connection = { execute: (statement: SQL) => PromiseLike<Iterable<unknown>> };
const Id = Schema.Struct({ id: Uuid });
const Existing = Schema.Struct({ id: Uuid, state: Schema.String, attempts: Schema.Int });
const Resumable = Schema.Struct({
  ...Existing.fields,
  processing_version: Schema.NullOr(Schema.String),
  inventory_compatible: Schema.Boolean,
});
const versionError =
  "This request uses a different processing version. Choose Regions → New Region → Load Region to create a new request.";
const headers = { "Cache-Control": "no-store" };

export const startWorkers = Effect.fn("startWorkers")(function* () {
  const [pool] = yield* query(
    sql`SELECT least(${WORKER_LIMIT},count(*))::int AS slots FROM (
      SELECT state FROM atlas_region_requests UNION ALL SELECT state FROM atlas_product_requests
    ) jobs WHERE state IN ('queued','discovering','reading','processing','publishing')`,
    Schema.Struct({ slots: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: WORKER_LIMIT })) }),
  );
  yield* Effect.tryPromise({
    try: () => wakeWorker(pool.slots),
    catch: () =>
      new DataError({
        message:
          "Your request is saved in the queue, but its processor could not be reached. Wait a minute, then retry from Regions to resume it. Do not create a duplicate request. If this continues, report the region and time.",
        status: 503,
        retry_after_seconds: 60,
      }),
  });
});

export async function rows<S extends Schema.ConstraintDecoder<unknown>>(
  connection: Connection,
  statement: SQL,
  schema: S,
) {
  return Schema.decodeUnknownSync(Schema.Array(schema))(Array.from(await connection.execute(statement)));
}

export const transaction = Effect.fn("regionTransaction")(function* <T>(work: (connection: Connection) => Promise<T>) {
  const database = yield* Database;
  return yield* Effect.acquireUseRelease(
    database.connect,
    (connection) =>
      Effect.tryPromise({
        try: async () => {
          await connection.execute(sql`BEGIN`);
          try {
            await connection.execute(sql`SELECT pg_advisory_xact_lock(620372028)`);
            const result = await work(connection);
            await connection.execute(sql`COMMIT`);
            return result;
          } catch (error) {
            await connection.execute(sql`ROLLBACK`);
            throw error;
          }
        },
        catch: (error) => {
          if (error instanceof DataError) return error;
          console.error("Region request transaction failed.", error instanceof Error ? error.name : "Unknown error");
          return new DataError({
            message:
              "Region requests could not be confirmed. Check Regions for a saved request before retrying. Wait a minute if the service remains unavailable.",
            status: 503,
            retry_after_seconds: 60,
          });
        },
      }),
    (connection) =>
      Effect.tryPromise({
        try: () => connection.$client.end({ timeout: 5 }),
        catch: () =>
          new DataError({
            message:
              "Region requests could not be confirmed. Check Regions for a saved request before retrying. Wait a minute if the service remains unavailable.",
            status: 503,
            retry_after_seconds: 60,
          }),
      }),
  );
});

export async function digest(value: string) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function hashRegionGeometry(value: typeof RegionSelection.Type) {
  return digest(
    JSON.stringify({
      ra: value.ra === 360 ? 0 : value.ra || 0,
      dec: value.dec || 0,
      size_deg: value.size_deg,
      pixel_scale_arcsec: 6.2,
    }),
  );
}

export function quotaError(quota: typeof QuotaState.Type, wakeOnly: boolean) {
  const daily = wakeOnly
    ? quota.wakes[PROCESSING_QUOTAS.shared_wakes - 1]
    : quota.attempts[PROCESSING_QUOTAS.shared - 1];
  const hourly = wakeOnly
    ? quota.client_wakes[PROCESSING_QUOTAS.connection_wakes - 1]
    : quota.client_attempts[PROCESSING_QUOTAS.connection - 1];
  if (daily === undefined && hourly === undefined) return;
  const windows = [];
  const limits = [];
  if (daily !== undefined) {
    windows.push(daily + 86_400_000);
    limits.push(wakeOnly ? "the daily shared retry limit" : "the daily shared region processing limit");
  }
  if (hourly !== undefined) {
    windows.push(Math.min(hourly + 3_600_000, quota.midnight_ms));
    limits.push(
      wakeOnly
        ? "the hourly retry limit for your connection"
        : "the hourly region processing limit for your connection",
    );
  }
  const until = Math.ceil(Math.max(...windows));
  const name = limits.join(" and ");
  return new DataError({
    message: `${name[0].toUpperCase()}${name.slice(1)} ${limits.length === 1 ? "has" : "have"} been reached.`,
    status: 429,
    retry_at: DateTime.formatIso(DateTime.makeUnsafe(until)),
    retry_after_seconds: Math.max(1, Math.ceil((until - quota.now_ms) / 1000)),
  });
}

export async function enforceQuota(connection: Connection, client: string, wakeOnly = false) {
  if (import.meta.env.DEV) return;
  await connection.execute(sql`UPDATE atlas_region_requests r SET attempt_history=coalesce((
    SELECT jsonb_agg(entry) FROM jsonb_array_elements(r.attempt_history) entry
    WHERE (entry->>'at')::timestamptz >= now()-interval '24 hours'
  ),'[]'::jsonb) WHERE EXISTS (
    SELECT 1 FROM jsonb_array_elements(r.attempt_history) entry WHERE (entry->>'at')::timestamptz < now()-interval '24 hours'
  )`);
  await connection.execute(sql`UPDATE atlas_product_requests r SET attempt_history=coalesce((
    SELECT jsonb_agg(entry) FROM jsonb_array_elements(r.attempt_history) entry
    WHERE (entry->>'at')::timestamptz >= now()-interval '24 hours'
  ),'[]'::jsonb) WHERE EXISTS (
    SELECT 1 FROM jsonb_array_elements(r.attempt_history) entry WHERE (entry->>'at')::timestamptz < now()-interval '24 hours'
  )`);
  const [quota] = await rows(connection, quotaQuery(client), QuotaState);
  const error = quotaError(quota, wakeOnly);
  if (error) throw error;
}

const quotaQuery = (client: string) => sql`WITH events AS MATERIALIZED (
      SELECT coalesce(entry->>'kind','attempt') AS kind,entry->>'client' AS client,
        (entry->>'at')::timestamptz AS happened_at
      FROM (SELECT attempt_history FROM atlas_region_requests UNION ALL SELECT attempt_history FROM atlas_product_requests) r
      CROSS JOIN LATERAL jsonb_array_elements(r.attempt_history) entry
      WHERE (entry->>'at')::timestamptz > now()-interval '24 hours'
    ) SELECT (extract(epoch FROM now())*1000)::float8 AS now_ms,
      (extract(epoch FROM ((date_trunc('day',now() AT TIME ZONE 'UTC')+interval '1 day') AT TIME ZONE 'UTC'))*1000)::float8 AS midnight_ms,
      ARRAY(SELECT (extract(epoch FROM happened_at)*1000)::float8 FROM events WHERE kind='attempt' ORDER BY happened_at DESC) AS attempts,
      ARRAY(SELECT (extract(epoch FROM happened_at)*1000)::float8 FROM events WHERE kind='attempt' AND client=${client} AND happened_at>now()-interval '1 hour' ORDER BY happened_at DESC) AS client_attempts,
      ARRAY(SELECT (extract(epoch FROM happened_at)*1000)::float8 FROM events WHERE kind='wake' ORDER BY happened_at DESC) AS wakes,
      ARRAY(SELECT (extract(epoch FROM happened_at)*1000)::float8 FROM events WHERE kind='wake' AND client=${client} AND happened_at>now()-interval '1 hour' ORDER BY happened_at DESC) AS client_wakes`;

export const getProcessingQuota = Effect.fn("getProcessingQuota")(function* (request: Request) {
  const now = yield* DateTime.now;
  const client = yield* Effect.tryPromise({
    try: () => digest(`${DateTime.formatIsoDateUtc(now)}:${request.headers.get("CF-Connecting-IP") ?? "unknown"}`),
    catch: () =>
      new DataError({ message: "Processing quotas could not be checked. Reopen the menu to retry.", status: 503 }),
  });
  const [state] = yield* query(quotaQuery(client), QuotaState);
  if (!state)
    return yield* new DataError({
      message: "Processing quotas are temporarily unavailable. Reopen the menu to retry.",
      status: 503,
    });
  return quotaStatus(state, !import.meta.env.DEV);
});

async function wakeExisting(connection: Connection, id: string, client: string) {
  const [row] = await rows(
    connection,
    sql`UPDATE atlas_region_requests SET updated_at=now() WHERE id=${id}::uuid
    AND (state='queued' OR lease_expires_at<now()) AND updated_at<now()-interval '30 seconds' RETURNING id`,
    Id,
  );
  if (!row) return false;
  await enforceQuota(connection, client, true);
  await connection.execute(sql`UPDATE atlas_region_requests SET attempt_history=attempt_history ||
    jsonb_build_array(jsonb_build_object('at',now(),'client',${client}::text,'kind','wake')) WHERE id=${id}::uuid`);
  return true;
}

export async function body(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin)
    throw new DataError({ message: "Region requests must come from this site.", status: 403 });
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json")
    throw new DataError({ message: "Send a JSON region request.", status: 415 });
  if (!request.body) throw new DataError({ message: "Enter a region request.", status: 400 });
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 2048) {
        await reader.cancel();
        throw new DataError({ message: "Region request is too large.", status: 413 });
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch (error) {
    if (error instanceof DataError) throw error;
    throw new DataError({ message: "Invalid region request.", status: 400 });
  } finally {
    reader.releaseLock();
  }
}

export function origin(request: Request) {
  return request.headers.get("origin") === new URL(request.url).origin;
}

const snapshotList = sql`coalesce((SELECT jsonb_agg(jsonb_build_object(
  'id', s.id, 'freq', s.freq,
  'cutoff_at', to_char(s.cutoff_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
  'coverage', (s.metadata->'coverage'->>'atlas_fraction')::float8
) ORDER BY s.cutoff_at DESC, s.id) FROM atlas_region_generations g
JOIN atlas_snapshots s ON g.snapshot_ids ? s.id::text
WHERE g.id=r.published_generation_id AND g.request_id=r.id),'[]'::jsonb)`;

const requestColumns = sql`r.id,r.region_id,r.parameters,r.state,r.counts,
    CASE WHEN r.state='failed' AND r.parameters->>'processing_version' IS DISTINCT FROM ${PROCESSING_VERSION} THEN ${versionError}
         WHEN r.state='failed' AND r.error LIKE 'This request uses a different processing version.%' THEN 'The processing worker is updating. Retry shortly; if this continues, refresh the analysis.'
         WHEN r.state='failed' THEN 'Processing failed. Try again.'
         WHEN r.state='canceled' THEN 'Processing was canceled.'
         WHEN r.state='limited' THEN coalesce(r.error,'This request exceeded its processing limit. Select a smaller region or date range.')
         WHEN r.state='empty' AND r.counts->'index_partial'='1'::jsonb AND coalesce((r.counts->>'discovered')::int,0)=0 THEN 'No observations were found in the incomplete index.'
         WHEN r.state='empty' AND r.counts->'index_partial'='1'::jsonb THEN 'No usable pixels were found among indexed observations.'
         WHEN r.state='empty' AND coalesce((r.counts->>'discovered')::int,0)=0 THEN 'No observations were found for this region and period.'
         WHEN r.state='empty' THEN 'No usable pixels were found at this wavelength.' ELSE NULL END AS error,
    to_char(r.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
    to_char(r.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at,
    r.published_generation_id,${snapshotList} AS snapshots`;

export const getRegionRequest = Effect.fn("getRegionRequest")(function* (id: string) {
  yield* Schema.decodeUnknownEffect(Uuid)(id).pipe(
    Effect.mapError(() => new DataError({ message: "Invalid region request ID.", status: 400 })),
  );
  const [request] = yield* query(
    sql`SELECT ${requestColumns} FROM atlas_region_requests r WHERE r.id=${id}::uuid`,
    RegionRequest,
  );
  if (!request) return yield* new DataError({ message: "This region request is not available.", status: 404 });
  return request;
});

export const listRegions = Effect.fn("listRegions")(function* (cursor: string | null) {
  if (cursor && !/^(0|[1-9]\d{0,4})$/.test(cursor))
    return yield* new DataError({ message: "Invalid region cursor.", status: 400 });
  const offset = cursor ? Number(cursor) : 0;
  const [regions, processing, failed] = yield* Effect.all(
    [
      query(
        sql`SELECT p.id,r.id AS request_id,p.geometry,r.parameters,r.state,
    to_char(r.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
    to_char(g.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at,
    ${snapshotList} AS snapshots FROM atlas_region_requests r
    JOIN atlas_regions p ON p.id=r.region_id
    JOIN atlas_region_generations g ON g.id=r.published_generation_id AND g.request_id=r.id
    WHERE jsonb_array_length(g.snapshot_ids)>0 ORDER BY g.created_at DESC,r.id LIMIT 101 OFFSET ${offset}`,
        CachedRegion,
      ),
      query(
        sql`SELECT ${requestColumns} FROM atlas_region_requests r
      WHERE r.state IN ('queued','discovering','reading','processing','publishing')
      ORDER BY r.updated_at DESC,r.id LIMIT 100`,
        RegionRequest,
      ),
      query(
        sql`SELECT ${requestColumns} FROM atlas_region_requests r
      WHERE r.state IN ('failed','limited','canceled')
      ORDER BY r.updated_at DESC,r.id LIMIT 100`,
        RegionRequest,
      ),
    ],
    { concurrency: "unbounded" },
  );
  return {
    regions: regions.slice(0, 100),
    processing,
    failed,
    next_cursor: regions.length > 100 ? String(offset + 100) : null,
  };
});

export const regionObservations = Effect.fn("regionObservations")(function* (
  id: string,
  generation: string | null,
  offsetText: string | null,
  snapshot: string | null,
) {
  yield* Schema.decodeUnknownEffect(Uuid)(id).pipe(
    Effect.mapError(() => new DataError({ message: "Invalid region request ID.", status: 400 })),
  );
  if (generation)
    yield* Schema.decodeUnknownEffect(Uuid)(generation).pipe(
      Effect.mapError(() => new DataError({ message: "Invalid generation ID.", status: 400 })),
    );
  if (snapshot)
    yield* Schema.decodeUnknownEffect(Uuid)(snapshot).pipe(
      Effect.mapError(() => new DataError({ message: "Invalid snapshot ID.", status: 400 })),
    );
  if (offsetText && !/^(0|[1-9]\d{0,3})$/.test(offsetText))
    return yield* new DataError({ message: "Invalid observation offset.", status: 400 });
  const [row] = yield* query(
    sql`SELECT g.evidence,coalesce(s.metadata->'observations','[]'::jsonb) AS snapshot_observations
    FROM atlas_region_requests r JOIN atlas_region_generations g ON g.request_id=r.id
    LEFT JOIN atlas_snapshots s ON s.id=${snapshot}::uuid AND g.snapshot_ids ? s.id::text WHERE r.id=${id}::uuid
    AND (${generation}::uuid IS NULL OR g.id=${generation}::uuid)
    AND (${snapshot}::text IS NULL OR g.snapshot_ids ? lower(${snapshot}::text))
    AND (${generation}::uuid IS NOT NULL OR ${snapshot}::text IS NOT NULL OR g.id=r.published_generation_id)
    ORDER BY (g.id=r.published_generation_id) DESC,g.created_at DESC,g.id DESC LIMIT 1`,
    Schema.Struct({
      evidence: Schema.mutable(Schema.Array(RegionEvidence)),
      snapshot_observations: Schema.Array(
        Schema.Struct({ source_id: Schema.String, processing_version: Schema.String }),
      ),
    }),
  );
  if (!row) return yield* new DataError({ message: "Observation metadata is not available.", status: 404 });
  const offset = offsetText ? Number(offsetText) : 0;
  const used = new Set(
    row.snapshot_observations.map((item) => JSON.stringify([item.source_id, item.processing_version])),
  );
  const evidence = snapshot
    ? row.evidence.filter((item) => used.has(JSON.stringify([item.source_id, item.processing_version])))
    : row.evidence;
  return {
    observations: evidence.slice(offset, offset + 25),
    next_offset: evidence.length > offset + 25 ? offset + 25 : null,
  };
});

export const getExactRegion = Effect.fn("getExactRegion")(function* (params: URLSearchParams) {
  const input = yield* Schema.decodeUnknownEffect(RegionInput)({
    ra: searchNumber(params, "ra"),
    dec: searchNumber(params, "dec"),
    size_deg: searchNumber(params, "size_deg"),
    start_date: params.get("start_date"),
    end_date: params.get("end_date"),
    freq: params.get("freq"),
  }).pipe(
    Effect.mapError(
      () => new DataError({ message: "Enter valid region settings to check cached imagery.", status: 400 }),
    ),
  );
  const hash = yield* Effect.tryPromise({
    try: () => digest(regionRequestKey(regionParameters(input))),
    catch: () => new DataError({ message: "Cached imagery could not be checked. Try again shortly.", status: 503 }),
  });
  const [match] = yield* query(
    sql`SELECT r.id FROM atlas_region_requests r
    JOIN atlas_region_generations g ON g.id=r.published_generation_id AND g.request_id=r.id
    WHERE r.request_hash=${hash} AND r.parameters->>'processing_version'=${PROCESSING_VERSION} AND EXISTS (
      SELECT 1 FROM atlas_snapshots s WHERE g.snapshot_ids ? s.id::text
      AND s.freq=${input.freq} AND s.metadata->>'region_request_id'=r.id::text
    ) LIMIT 1`,
    Id,
  );
  if (!match) return { region: null };
  const region = yield* getRegionRequest(match.id);
  return { region: region.snapshots.length ? region : null };
});

export const createRegion = Effect.fn("createRegion")(function* (request: Request) {
  const raw = yield* Effect.tryPromise({
    try: () => body(request),
    catch: (error) =>
      error instanceof DataError ? error : new DataError({ message: "Invalid region request.", status: 400 }),
  });
  const input = yield* Schema.decodeUnknownEffect(RegionInput)(raw).pipe(
    Effect.mapError(
      () =>
        new DataError({
          message: "Enter valid coordinates, a width from 0.05° to 1°, and at most 31 UTC days.",
          status: 400,
        }),
    ),
  );
  const now = yield* DateTime.now;
  if (input.end_date > DateTime.formatIsoDateUtc(now))
    return yield* new DataError({ message: "Observation dates cannot be in the future.", status: 400 });
  const parameters = regionParameters(input);
  const geometry = {
    ra: parameters.ra,
    dec: parameters.dec,
    size_deg: parameters.size_deg,
    pixel_scale_arcsec: 6.2,
    footprint: regionFootprint(parameters.ra, parameters.dec, parameters.size_deg),
  };
  const [geometryHash, requestHash, client] = yield* Effect.tryPromise({
    try: () =>
      Promise.all([
        hashRegionGeometry(input),
        digest(regionRequestKey(input)),
        digest(`${DateTime.formatIsoDateUtc(now)}:${request.headers.get("CF-Connecting-IP") ?? "unknown"}`),
      ]),
    catch: () =>
      new DataError({
        message:
          "Region requests could not be confirmed. Check Regions for a saved request before retrying. Wait a minute if the service remains unavailable.",
        status: 503,
        retry_after_seconds: 60,
      }),
  });
  const result = yield* transaction(async (connection) => {
    const [existing] = await rows(
      connection,
      sql`SELECT id,state,attempts FROM atlas_region_requests WHERE request_hash=${requestHash}`,
      Existing,
    );
    if (existing) {
      const wake = existing.state === "queued" && (await wakeExisting(connection, existing.id, client));
      return { id: existing.id, wake };
    }
    await enforceQuota(connection, client);
    const [region] = await rows(
      connection,
      sql`INSERT INTO atlas_regions (id,geometry_hash,geometry)
      VALUES (${crypto.randomUUID()}::uuid,${geometryHash},${JSON.stringify(geometry)}::jsonb)
      ON CONFLICT (geometry_hash) DO UPDATE SET geometry_hash=excluded.geometry_hash RETURNING id`,
      Id,
    );
    const [created] = await rows(
      connection,
      sql`INSERT INTO atlas_region_requests (id,region_id,request_hash,parameters,attempt_history)
      VALUES (${crypto.randomUUID()}::uuid,${region.id}::uuid,${requestHash},${JSON.stringify(parameters)}::jsonb,
      jsonb_build_array(jsonb_build_object('at',now(),'client',${client}::text))) RETURNING id`,
      Id,
    );
    return { id: created.id, wake: true };
  });
  if (result.wake) yield* startWorkers();
  const region = yield* getRegionRequest(result.id);
  return Response.json(region, { status: region.state === "ready" ? 200 : 202, headers });
});

export const requeueRegion = Effect.fn("requeueRegion")(function* (request: Request, id: string, refresh: boolean) {
  if (!origin(request))
    return yield* new DataError({ message: "Region requests must come from this site.", status: 403 });
  yield* Schema.decodeUnknownEffect(Uuid)(id).pipe(
    Effect.mapError(() => new DataError({ message: "Invalid region request ID.", status: 400 })),
  );
  const now = yield* DateTime.now;
  const client = yield* Effect.tryPromise({
    try: () => digest(`${DateTime.formatIsoDateUtc(now)}:${request.headers.get("CF-Connecting-IP") ?? "unknown"}`),
    catch: () =>
      new DataError({
        message:
          "Region requests could not be confirmed. Check Regions for a saved request before retrying. Wait a minute if the service remains unavailable.",
        status: 503,
        retry_after_seconds: 60,
      }),
  });
  const wake = yield* transaction(async (connection) => {
    const [current] = await rows(
      connection,
      sql`SELECT id,state,attempts,parameters->>'processing_version' AS processing_version,
        coalesce(inventory IS NULL OR inventory->>'processing_version'=${PROCESSING_VERSION},false) AS inventory_compatible
        FROM atlas_region_requests WHERE id=${id}::uuid`,
      Resumable,
    );
    if (!current) throw new DataError({ message: "This region request is not available.", status: 404 });
    if (current.processing_version !== PROCESSING_VERSION || !current.inventory_compatible)
      throw new DataError({ message: versionError, status: 409 });
    if (["queued", "discovering", "reading", "processing", "publishing"].includes(current.state)) {
      return wakeExisting(connection, id, client);
    }
    if (!refresh && current.state !== "failed" && current.state !== "canceled" && current.state !== "limited")
      throw new DataError({
        message: "This region request cannot be retried. Choose Refresh or adjust the region.",
        status: 409,
      });
    if (!refresh && current.attempts >= 3)
      throw new DataError({ message: "This region request has reached its retry limit.", status: 409 });
    await enforceQuota(connection, client);
    await connection.execute(sql`UPDATE atlas_region_requests SET state='queued', error=NULL, lease_token=NULL, lease_expires_at=NULL,
      inventory=CASE WHEN ${refresh} THEN NULL ELSE inventory END,
      attempts=CASE WHEN ${refresh} THEN 0 ELSE attempts END,
      counts=CASE WHEN ${refresh} THEN '{}'::jsonb ELSE counts - 'detecting' END,
      attempt_history=attempt_history || jsonb_build_array(jsonb_build_object('at',now(),'client',${client}::text)), updated_at=now()
      WHERE id=${id}::uuid`);
    return true;
  });
  if (wake) yield* startWorkers();
  return Response.json(yield* getRegionRequest(id), { status: 202, headers });
});

export const cancelRegion = Effect.fn("cancelRegion")(function* (request: Request, id: string) {
  if (!origin(request))
    return yield* new DataError({ message: "Region requests must come from this site.", status: 403 });
  yield* Schema.decodeUnknownEffect(Uuid)(id).pipe(
    Effect.mapError(() => new DataError({ message: "Invalid region request ID.", status: 400 })),
  );
  yield* transaction(async (connection) => {
    const [updated] = await rows(
      connection,
      sql`UPDATE atlas_region_requests
      SET state='canceled',error='Processing was canceled.',lease_token=NULL,lease_expires_at=NULL,updated_at=now()
      WHERE id=${id}::uuid AND state IN ('queued','discovering','reading','processing','publishing') RETURNING id`,
      Id,
    );
    if (!updated) {
      const [existing] = await rows(connection, sql`SELECT id FROM atlas_region_requests WHERE id=${id}::uuid`, Id);
      if (!existing) throw new DataError({ message: "This region request is not available.", status: 404 });
    }
  });
  return Response.json(yield* getRegionRequest(id), { status: 200, headers });
});

const searchNumber = (params: URLSearchParams, key: string) => {
  const value = params.get(key)?.trim();
  return value ? Number(value) : Number.NaN;
};

export const estimateRegion = Effect.fn("estimateRegion")(function* (params: URLSearchParams) {
  const coverage = params.get("coverage") === "1";
  const selection = {
    ra: searchNumber(params, "ra"),
    dec: searchNumber(params, "dec"),
    size_deg: searchNumber(params, "size_deg"),
  };
  const invalidRegion = () => new DataError({ message: "Enter valid region coordinates and dates.", status: 400 });
  const input = coverage
    ? {
        kind: "coverage" as const,
        value: yield* Schema.decodeUnknownEffect(RegionSelection)(selection).pipe(Effect.mapError(invalidRegion)),
      }
    : {
        kind: "estimate" as const,
        value: yield* Schema.decodeUnknownEffect(RegionInput)({
          ...selection,
          start_date: params.get("start_date"),
          end_date: params.get("end_date"),
          freq: params.get("freq"),
        }).pipe(Effect.mapError(invalidRegion)),
      };
  const now = yield* DateTime.now;
  if (input.kind === "estimate" && input.value.end_date > DateTime.formatIsoDateUtc(now))
    return yield* new DataError({ message: "Observation dates cannot be in the future.", status: 400 });
  if (input.kind === "coverage" && params.get("cached") === "1") {
    const freq = yield* Schema.decodeUnknownEffect(RegionInput.fields.freq)(params.get("freq")).pipe(
      Effect.mapError(invalidRegion),
    );
    const hash = yield* Effect.tryPromise({
      try: () => hashRegionGeometry(input.value),
      catch: () => new DataError({ message: "Cached regions are temporarily unavailable.", status: 503 }),
    });
    const regions = yield* query(
      sql`SELECT p.id,r.id AS request_id,p.geometry,r.parameters,r.state,
      to_char(r.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
      to_char(g.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at,
      coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', s.id, 'freq', s.freq,
        'cutoff_at', to_char(s.cutoff_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'coverage', (s.metadata->'coverage'->>'atlas_fraction')::float8
      ) ORDER BY s.cutoff_at DESC,s.id) FROM atlas_snapshots s
      WHERE g.snapshot_ids ? s.id::text AND s.freq=${freq}
      AND s.metadata->>'region_request_id'=r.id::text),'[]'::jsonb) AS snapshots FROM atlas_regions p
      JOIN atlas_region_requests r ON r.region_id=p.id
      JOIN atlas_region_generations g ON g.id=r.published_generation_id AND g.request_id=r.id
      WHERE p.geometry_hash=${hash} AND r.parameters->>'freq'=${freq}
      AND jsonb_array_length(g.snapshot_ids)>0 AND EXISTS (
        SELECT 1 FROM atlas_snapshots s WHERE g.snapshot_ids ? s.id::text
        AND s.freq=${freq} AND s.metadata->>'region_request_id'=r.id::text
      ) ORDER BY g.created_at DESC,r.id LIMIT 21`,
      CachedRegion,
    );
    return { cached: true as const, regions: regions.slice(0, 20), has_more: regions.length > 20 };
  }
  if (input.kind === "estimate") {
    const requestHash = yield* Effect.tryPromise({
      try: () => digest(regionRequestKey(input.value)),
      catch: () => new DataError({ message: "Observation estimate is unavailable.", status: 503 }),
    });
    const [ready] = yield* query(
      sql`SELECT id FROM atlas_region_requests WHERE request_hash=${requestHash} AND state='ready'`,
      Id,
    );
    if (ready) return { cached: true as const, photos: null };
  }
  if (input.kind === "coverage") {
    const freq = params.has("freq")
      ? yield* Schema.decodeUnknownEffect(RegionInput.fields.freq)(params.get("freq")).pipe(
          Effect.mapError(invalidRegion),
        )
      : undefined;
    const coverage = yield* getRegionCoverage(input.value, freq);
    return { cached: false as const, photos: null, coverage };
  }
  const photos = yield* countRegionPhotos(input.value);
  return { cached: false as const, photos };
});
