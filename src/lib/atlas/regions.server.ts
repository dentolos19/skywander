import { type SQL, sql } from "drizzle-orm";
import { DateTime, Effect, Schedule, Schema } from "effect";

import { Database, query } from "#/lib/database/database.server";
import { at, type Connection, contains, currentTimestamp } from "#/lib/database/sqlite";
import { clientKey, digest, readJson, requireOrigin } from "#/lib/http.server";

import { DataError } from "../errors";
import { wakeWorker } from "./backend";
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
import { decodeId, Uuid } from "./selection";
import { WORKER_LIMIT } from "./worker-pool";

const Id = Schema.Struct({ id: Uuid });
const Existing = Schema.Struct({ id: Uuid, state: Schema.String, attempts: Schema.Int });
const Resumable = Schema.Struct({
  ...Existing.fields,
  processing_version: Schema.NullOr(Schema.String),
  inventory_compatible: Schema.BooleanFromBit,
});
const versionError =
  "This request uses a different processing version. Choose Regions → New Region → Load Region to create a new request.";
const headers = { "Cache-Control": "no-store" };

export const startWorkers = Effect.fn("startWorkers")(function* () {
  const [pool] = yield* query(
    sql`SELECT min(${WORKER_LIMIT},count(*)) AS slots FROM (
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
  return Schema.decodeUnknownSync(Schema.Array(schema))(await connection.all(statement));
}

const REQUEST_LOCK = "atlas/requests";
const unconfirmed = () =>
  new DataError({
    message:
      "Region requests could not be confirmed. Check Regions for a saved request before retrying. Wait a minute if the service remains unavailable.",
    status: 503,
    retry_after_seconds: 60,
  });

// D1 has no interactive transactions, so request changes hold the `atlas/requests` lease instead (decision 0112).
// The work must leave the catalog consistent after each statement because nothing rolls back on failure.
export const exclusive = Effect.fn("exclusiveRequests")(function* <T>(work: (connection: Connection) => Promise<T>) {
  const database = yield* Database;
  const connection = yield* database.connect;
  const token = crypto.randomUUID();
  const claim = Effect.tryPromise({
    try: () =>
      connection.all(sql`INSERT INTO atlas_locks (key,token,expires_at) VALUES (${REQUEST_LOCK},${token},${at("+30 seconds")})
        ON CONFLICT (key) DO UPDATE SET token=excluded.token,expires_at=excluded.expires_at
        WHERE atlas_locks.expires_at<${currentTimestamp} RETURNING token`),
    catch: unconfirmed,
  }).pipe(
    Effect.flatMap(([held]) =>
      held?.token === token
        ? Effect.void
        : Effect.fail(
            new DataError({
              message: "Another request change is in progress. Wait a few seconds, then retry.",
              status: 503,
              retry_after_seconds: 5,
            }),
          ),
    ),
    Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 50 }),
  );
  return yield* Effect.acquireUseRelease(
    claim,
    () =>
      Effect.tryPromise({
        try: () => work(connection),
        catch: (error) => {
          if (error instanceof DataError) return error;
          console.error("Region request change failed.", error instanceof Error ? error.name : "Unknown error");
          return unconfirmed();
        },
      }),
    () =>
      Effect.tryPromise(() =>
        connection.all(sql`DELETE FROM atlas_locks WHERE key=${REQUEST_LOCK} AND token=${token}`),
      ).pipe(
        Effect.catch(() => Effect.logWarning("The request lease could not be released; it expires in 30 seconds.")),
      ),
  );
});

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

const pruneHistory = (table: "atlas_region_requests" | "atlas_product_requests") =>
  sql`UPDATE ${sql.identifier(table)} SET attempt_history=(
    SELECT json_group_array(json(entry.value)) FROM json_each(attempt_history) entry
    WHERE entry.value->>'at'>=${at("-24 hours")}
  ) WHERE EXISTS (
    SELECT 1 FROM json_each(attempt_history) entry WHERE entry.value->>'at'<${at("-24 hours")}
  )`;

/** Development builds skip processing quotas; tests switch them on to cover enforcement. */
export const quotaPolicy = { enforced: !import.meta.env.DEV };

export async function enforceQuota(connection: Connection, client: string, wakeOnly = false) {
  if (!quotaPolicy.enforced) return;
  await connection.batch([pruneHistory("atlas_region_requests"), pruneHistory("atlas_product_requests")]);
  const [quota] = await rows(connection, quotaQuery(client), QuotaState);
  const error = quotaError(quota, wakeOnly);
  if (error) throw error;
}

const epochMs = (value: SQL) => sql`round((julianday(${value})-2440587.5)*86400000)`;
const timeline = (filter: SQL) =>
  sql`(SELECT json_group_array(at_ms) FROM (SELECT at_ms FROM events WHERE ${filter} ORDER BY at_ms DESC))`;
const quotaQuery = (client: string) => sql`WITH events AS MATERIALIZED (
      SELECT coalesce(entry.value->>'kind','attempt') AS kind,entry.value->>'client' AS client,
        entry.value->>'at' AS happened_at,${epochMs(sql`entry.value->>'at'`)} AS at_ms
      FROM (SELECT attempt_history FROM atlas_region_requests UNION ALL SELECT attempt_history FROM atlas_product_requests) r
      CROSS JOIN json_each(r.attempt_history) entry
      WHERE entry.value->>'at'>${at("-24 hours")}
    ) SELECT ${epochMs(sql`'now'`)} AS now_ms,${epochMs(sql`date('now','+1 day')`)} AS midnight_ms,
      ${timeline(sql`kind='attempt'`)} AS attempts,
      ${timeline(sql`kind='attempt' AND client=${client} AND happened_at>${at("-1 hours")}`)} AS client_attempts,
      ${timeline(sql`kind='wake'`)} AS wakes,
      ${timeline(sql`kind='wake' AND client=${client} AND happened_at>${at("-1 hours")}`)} AS client_wakes`;

export const getProcessingQuota = Effect.fn("getProcessingQuota")(function* (request: Request) {
  const now = yield* DateTime.now;
  const client = yield* Effect.tryPromise({
    try: () => clientKey(request, now),
    catch: () =>
      new DataError({ message: "Processing quotas could not be checked. Reopen the menu to retry.", status: 503 }),
  });
  const [state] = yield* query(quotaQuery(client), QuotaState);
  if (!state)
    return yield* new DataError({
      message: "Processing quotas are temporarily unavailable. Reopen the menu to retry.",
      status: 503,
    });
  return quotaStatus(state, quotaPolicy.enforced);
});

export const appendAttempt = (client: string, kind?: "wake") =>
  sql`attempt_history=json_insert(attempt_history,'$[#]',json_object('at',${currentTimestamp},'client',${client}${kind ? sql`,'kind',${kind}` : sql``}))`;

async function wakeExisting(connection: Connection, id: string, client: string) {
  const [row] = await rows(
    connection,
    sql`SELECT id FROM atlas_region_requests WHERE id=${id}
    AND (state='queued' OR lease_expires_at<${currentTimestamp}) AND updated_at<${at("-30 seconds")}`,
    Id,
  );
  if (!row) return false;
  await enforceQuota(connection, client, true);
  await connection.all(
    sql`UPDATE atlas_region_requests SET updated_at=${currentTimestamp},${appendAttempt(client, "wake")} WHERE id=${id}`,
  );
  return true;
}

const snapshotObject = sql`json_object('id',s.id,'freq',s.freq,'cutoff_at',s.cutoff_at,
  'coverage',s.metadata->>'$.coverage.atlas_fraction')`;

const snapshotList = sql`coalesce((SELECT json_group_array(${snapshotObject}) FROM (
  SELECT s.* FROM atlas_region_generations g
  JOIN json_each(g.snapshot_ids) member JOIN atlas_snapshots s ON s.id=member.value
  WHERE g.id=r.published_generation_id AND g.request_id=r.id ORDER BY s.cutoff_at DESC,s.id
) s),'[]')`;

const requestColumns = sql`r.id,r.region_id,r.parameters,r.state,r.counts,
    CASE WHEN r.state='failed' AND r.parameters->>'processing_version' IS NOT ${PROCESSING_VERSION} THEN ${versionError}
         WHEN r.state='failed' AND r.error LIKE 'This request uses a different processing version.%' THEN 'The processing worker is updating. Retry shortly; if this continues, refresh the analysis.'
         WHEN r.state='failed' THEN 'Processing failed. Try again.'
         WHEN r.state='canceled' THEN 'Processing was canceled.'
         WHEN r.state='limited' THEN coalesce(r.error,'This request exceeded its processing limit. Select a smaller region or date range.')
         WHEN r.state='empty' AND r.counts->'index_partial'='1' AND coalesce(r.counts->>'discovered',0)=0 THEN 'No observations were found in the incomplete index.'
         WHEN r.state='empty' AND r.counts->'index_partial'='1' THEN 'No usable pixels were found among indexed observations.'
         WHEN r.state='empty' AND coalesce(r.counts->>'discovered',0)=0 THEN 'No observations were found for this region and period.'
         WHEN r.state='empty' THEN 'No usable pixels were found at this wavelength.' ELSE NULL END AS error,
r.created_at,r.updated_at,r.published_generation_id,${snapshotList} AS snapshots`;

export const getRegionRequest = Effect.fn("getRegionRequest")(function* (id: string) {
  yield* decodeId(id, "Invalid region request ID.");
  const [request] = yield* query(
    sql`SELECT ${requestColumns} FROM atlas_region_requests r WHERE r.id=lower(${id})`,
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
        sql`SELECT p.id,r.id AS request_id,p.geometry,r.parameters,r.state,r.created_at,g.created_at AS published_at,
    ${snapshotList} AS snapshots FROM atlas_region_requests r
    JOIN atlas_regions p ON p.id=r.region_id
    JOIN atlas_region_generations g ON g.id=r.published_generation_id AND g.request_id=r.id
    WHERE json_array_length(g.snapshot_ids)>0 ORDER BY g.created_at DESC,r.id LIMIT 101 OFFSET ${offset}`,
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
  yield* decodeId(id, "Invalid region request ID.");
  if (generation) yield* decodeId(generation, "Invalid generation ID.");
  if (snapshot) yield* decodeId(snapshot, "Invalid snapshot ID.");
  if (offsetText && !/^(0|[1-9]\d{0,3})$/.test(offsetText))
    return yield* new DataError({ message: "Invalid observation offset.", status: 400 });
  const [row] = yield* query(
    sql`SELECT g.evidence,coalesce(s.metadata->'observations','[]') AS snapshot_observations
    FROM atlas_region_requests r JOIN atlas_region_generations g ON g.request_id=r.id
    LEFT JOIN atlas_snapshots s ON s.id=lower(${snapshot}) AND ${contains(sql`g.snapshot_ids`, sql`s.id`)}
    WHERE r.id=lower(${id})
    AND (${generation} IS NULL OR g.id=lower(${generation}))
    AND (${snapshot} IS NULL OR ${contains(sql`g.snapshot_ids`, sql`lower(${snapshot})`)})
    AND (${generation} IS NOT NULL OR ${snapshot} IS NOT NULL OR g.id=r.published_generation_id)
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
      SELECT 1 FROM json_each(g.snapshot_ids) member JOIN atlas_snapshots s ON s.id=member.value
      WHERE s.freq=${input.freq} AND s.metadata->>'region_request_id'=r.id
    ) LIMIT 1`,
    Id,
  );
  if (!match) return { region: null };
  const region = yield* getRegionRequest(match.id);
  return { region: region.snapshots.length ? region : null };
});

export const createRegion = Effect.fn("createRegion")(function* (request: Request) {
  const raw = yield* Effect.tryPromise({
    try: () => readJson(request, "Region"),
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
    try: () => Promise.all([hashRegionGeometry(input), digest(regionRequestKey(input)), clientKey(request, now)]),
    catch: () =>
      new DataError({
        message:
          "Region requests could not be confirmed. Check Regions for a saved request before retrying. Wait a minute if the service remains unavailable.",
        status: 503,
        retry_after_seconds: 60,
      }),
  });
  const result = yield* exclusive(async (connection) => {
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
      VALUES (${crypto.randomUUID()},${geometryHash},${JSON.stringify(geometry)})
      ON CONFLICT (geometry_hash) DO UPDATE SET geometry_hash=excluded.geometry_hash RETURNING id`,
      Id,
    );
    const [created] = await rows(
      connection,
      sql`INSERT INTO atlas_region_requests (id,region_id,request_hash,parameters,attempt_history)
      VALUES (${crypto.randomUUID()},${region.id},${requestHash},${JSON.stringify(parameters)},
      json_array(json_object('at',${currentTimestamp},'client',${client}))) RETURNING id`,
      Id,
    );
    return { id: created.id, wake: true };
  });
  if (result.wake) yield* startWorkers();
  const region = yield* getRegionRequest(result.id);
  return Response.json(region, { status: region.state === "ready" ? 200 : 202, headers });
});

export const requeueRegion = Effect.fn("requeueRegion")(function* (request: Request, id: string, refresh: boolean) {
  yield* requireOrigin(request, "Region");
  yield* decodeId(id, "Invalid region request ID.");
  const now = yield* DateTime.now;
  const client = yield* Effect.tryPromise({
    try: () => clientKey(request, now),
    catch: () =>
      new DataError({
        message:
          "Region requests could not be confirmed. Check Regions for a saved request before retrying. Wait a minute if the service remains unavailable.",
        status: 503,
        retry_after_seconds: 60,
      }),
  });
  const wake = yield* exclusive(async (connection) => {
    const [current] = await rows(
      connection,
      sql`SELECT id,state,attempts,parameters->>'processing_version' AS processing_version,
        (inventory IS NULL OR coalesce(inventory->>'processing_version'=${PROCESSING_VERSION},0)) AS inventory_compatible
        FROM atlas_region_requests WHERE id=lower(${id})`,
      Resumable,
    );
    if (!current) throw new DataError({ message: "This region request is not available.", status: 404 });
    if (current.processing_version !== PROCESSING_VERSION || !current.inventory_compatible)
      throw new DataError({ message: versionError, status: 409 });
    if (["queued", "discovering", "reading", "processing", "publishing"].includes(current.state)) {
      return wakeExisting(connection, current.id, client);
    }
    if (!refresh && current.state !== "failed" && current.state !== "canceled" && current.state !== "limited")
      throw new DataError({
        message: "This region request cannot be retried. Choose Refresh or adjust the region.",
        status: 409,
      });
    if (!refresh && current.attempts >= 3)
      throw new DataError({ message: "This region request has reached its retry limit.", status: 409 });
    await enforceQuota(connection, client);
    await connection.all(sql`UPDATE atlas_region_requests SET state='queued', error=NULL, lease_token=NULL, lease_expires_at=NULL,
      inventory=CASE WHEN ${refresh} THEN NULL ELSE inventory END,
      attempts=CASE WHEN ${refresh} THEN 0 ELSE attempts END,
      counts=CASE WHEN ${refresh} THEN '{}' ELSE json_remove(counts,'$.detecting') END,
      ${appendAttempt(client)}, updated_at=${currentTimestamp}
      WHERE id=${current.id}`);
    return true;
  });
  if (wake) yield* startWorkers();
  return Response.json(yield* getRegionRequest(id), { status: 202, headers });
});

export const cancelRegion = Effect.fn("cancelRegion")(function* (request: Request, id: string) {
  yield* requireOrigin(request, "Region");
  yield* decodeId(id, "Invalid region request ID.");
  yield* exclusive(async (connection) => {
    const [updated] = await rows(
      connection,
      sql`UPDATE atlas_region_requests
      SET state='canceled',error='Processing was canceled.',lease_token=NULL,lease_expires_at=NULL,updated_at=${currentTimestamp}
      WHERE id=lower(${id}) AND state IN ('queued','discovering','reading','processing','publishing') RETURNING id`,
      Id,
    );
    if (!updated) {
      const [existing] = await rows(connection, sql`SELECT id FROM atlas_region_requests WHERE id=lower(${id})`, Id);
      if (!existing) throw new DataError({ message: "This region request is not available.", status: 404 });
    }
  });
  return Response.json(yield* getRegionRequest(id), { status: 200, headers });
});

const searchNumber = (params: URLSearchParams, key: string) => {
  const value = params.get(key)?.trim();
  return value ? Number(value) : Number.NaN;
};

export const estimateRegion = Effect.fn("estimateRegion")(function* (
  params: URLSearchParams,
  /** Runs before an outside search, so stored answers are never limited. */
  limit: Effect.Effect<void, DataError> = Effect.void,
) {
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
      sql`SELECT p.id,r.id AS request_id,p.geometry,r.parameters,r.state,r.created_at,g.created_at AS published_at,
      (SELECT json_group_array(${snapshotObject}) FROM (
        SELECT s.* FROM json_each(g.snapshot_ids) member JOIN atlas_snapshots s ON s.id=member.value
        WHERE s.freq=${freq} AND s.metadata->>'region_request_id'=r.id ORDER BY s.cutoff_at DESC,s.id
      ) s) AS snapshots FROM atlas_regions p
      JOIN atlas_region_requests r ON r.region_id=p.id
      JOIN atlas_region_generations g ON g.id=r.published_generation_id AND g.request_id=r.id
      WHERE p.geometry_hash=${hash} AND r.parameters->>'freq'=${freq}
      AND json_array_length(g.snapshot_ids)>0 AND EXISTS (
        SELECT 1 FROM json_each(g.snapshot_ids) member JOIN atlas_snapshots s ON s.id=member.value
        WHERE s.freq=${freq} AND s.metadata->>'region_request_id'=r.id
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
    yield* limit;
    const coverage = yield* getRegionCoverage(input.value, freq);
    return { cached: false as const, photos: null, coverage };
  }
  yield* limit;
  const photos = yield* countRegionPhotos(input.value);
  return { cached: false as const, photos };
});
