import { sql } from "drizzle-orm";
import { DateTime, Effect, Option, Schema } from "effect";

import { query } from "#/lib/database/database.server";

import { DataError } from "../errors";
import { CANDIDATE_VERSION } from "./candidates";
import { CandidateResult, ImageResult, ProductInput, ProductRequest } from "./products";
import { PROCESSING_VERSION } from "./regions";
import { body, digest, enforceQuota, origin, rows, startWorkers, transaction } from "./regions.server";
import { Uuid } from "./selection";

const VERSION = "2";
const versionFor = (kind: typeof ProductInput.Type.kind) => (kind === "candidates" ? CANDIDATE_VERSION : VERSION);
const headers = { "Cache-Control": "no-store" };
const active = ["queued", "discovering", "reading", "processing", "publishing"];
const assetName = /^[A-Za-z0-9][A-Za-z0-9._-]{0,100}\.(?:png|fits|json)$/;
const Result = Schema.Record(Schema.String, Schema.Unknown);
const Row = Schema.Struct({
  ...ProductRequest.fields,
  result: Schema.NullOr(Result),
  assets: Schema.Array(Schema.String),
});
const Id = Schema.Struct({ id: Uuid });
const Existing = Schema.Struct({ id: Uuid, state: Schema.String, attempts: Schema.Int });
const Recoverable = Schema.Struct({
  ...Existing.fields,
  version: Schema.String,
  kind: Schema.Literals(["candidates", "cube", "rgb", "difference"]),
});
const Parent = Schema.Struct({ id: Uuid, result: Result, assets: Schema.Array(Schema.String) });
const Channel = Schema.Struct({ index: Schema.Int, available: Schema.Boolean });
const Cube = Schema.Struct({ kind: Schema.Literal("cube"), channels: Schema.Array(Channel) });
const columns = (detail = true) => sql`id,parameters,state,counts,
  CASE WHEN state='failed' THEN 'Product processing failed. Try again.'
       WHEN state='canceled' THEN 'Processing was canceled.'
       WHEN state IN ('limited','empty') THEN coalesce(error,'This product could not be prepared.')
       ELSE NULL END AS error,
  to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
  to_char(updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at,
  ${detail ? sql`result,assets` : sql`NULL::jsonb AS result,'[]'::jsonb AS assets`}`;

function publicProduct(row: typeof Row.Type): typeof ProductRequest.Type {
  const { assets, result, ...product } = row;
  if (row.parameters.kind === "candidates") {
    if (row.state === "ready") {
      const parsed = Schema.decodeUnknownOption(CandidateResult)(result);
      if (
        Option.isNone(parsed) ||
        parsed.value.request_id !== row.parameters.request_id ||
        parsed.value.generation_id !== row.parameters.generation_id
      )
        throw new DataError({ message: "The candidate result is invalid.", status: 502 });
      return { ...product, result: parsed.value };
    }
    return { ...product, result: null };
  }
  if (row.state === "ready" && (!result || result.kind !== row.parameters.kind || !assets.length))
    throw new DataError({ message: "The product manifest is invalid.", status: 502 });
  if (assets.some((name) => !assetName.test(name)))
    throw new DataError({ message: "The product manifest is invalid.", status: 502 });
  const value = {
    ...product,
    result: result
      ? {
          ...result,
          assets: Object.fromEntries(assets.map((name) => [name, `/api/sky/products/${row.id}/assets/${name}`])),
        }
      : null,
  };
  if (row.state === "ready") {
    const decoded = Schema.decodeUnknownOption(ImageResult)(value.result);
    if (Option.isNone(decoded)) throw new DataError({ message: "The product manifest is invalid.", status: 502 });
    const image = decoded.value;
    const required =
      image.kind === "cube"
        ? ["cube.fits"]
        : image.kind === "rgb"
          ? ["rgb.png", "rgb.fits"]
          : ["difference.png", "difference.fits"];
    if (
      required.some((name) => !assets.includes(name)) ||
      (image.kind === "cube" &&
        image.channels.some(
          (channel) =>
            (channel.available && (!channel.preview || !assets.includes(channel.preview))) ||
            (!channel.available && channel.preview !== null) ||
            ([50, 51].includes(channel.index) && channel.available),
        ))
    )
      throw new DataError({ message: "The product manifest is invalid.", status: 502 });
  }
  return value;
}

export const getProduct = Effect.fn("getProduct")(function* (id: string) {
  yield* Schema.decodeUnknownEffect(Uuid)(id).pipe(
    Effect.mapError(() => new DataError({ message: "Invalid product ID.", status: 400 })),
  );
  const [row] = yield* query(sql`SELECT ${columns()} FROM atlas_product_requests WHERE id=${id}::uuid`, Row);
  if (!row) return yield* new DataError({ message: "This product is not available.", status: 404 });
  return yield* Effect.try({
    try: () => publicProduct(row),
    catch: (error) =>
      error instanceof DataError ? error : new DataError({ message: "Invalid product.", status: 502 }),
  });
});

export const listProducts = Effect.fn("listProducts")(function* () {
  const products = yield* query(
    sql`SELECT ${columns(false)} FROM atlas_product_requests WHERE kind<>'candidates' ORDER BY updated_at DESC,id DESC LIMIT 100`,
    Row,
  );
  return { products: products.map(({ assets: _assets, ...product }) => product) };
});

export const createProduct = Effect.fn("createProduct")(function* (request: Request) {
  const raw = yield* Effect.tryPromise({
    try: () => body(request),
    catch: (error) =>
      error instanceof DataError ? error : new DataError({ message: "Invalid product request.", status: 400 }),
  });
  const parsed = yield* Schema.decodeUnknownEffect(ProductInput, { onExcessProperty: "error" })(raw).pipe(
    Effect.mapError(
      () => new DataError({ message: "Enter valid product settings and observation dates.", status: 400 }),
    ),
  );
  const parameters =
    parsed.kind === "candidates"
      ? { ...parsed, request_id: parsed.request_id.toLowerCase(), generation_id: parsed.generation_id.toLowerCase() }
      : parsed.kind === "rgb"
        ? { ...parsed, cube_id: parsed.cube_id.toLowerCase() }
        : { ...parsed, ra: parsed.ra === 360 ? 0 : parsed.ra || 0, dec: parsed.dec || 0 };
  const now = yield* DateTime.now;
  if (parameters.kind === "difference" && parameters.epoch_b.end_date > DateTime.formatIsoDateUtc(now))
    return yield* new DataError({ message: "Observation dates cannot be in the future.", status: 400 });
  const [hash, client] = yield* Effect.tryPromise({
    try: () =>
      Promise.all([
        digest(JSON.stringify({ version: versionFor(parameters.kind), ...parameters })),
        digest(`${DateTime.formatIsoDateUtc(now)}:${request.headers.get("CF-Connecting-IP") ?? "unknown"}`),
      ]),
    catch: () => new DataError({ message: "Products are temporarily unavailable.", status: 503 }),
  });
  const result = yield* transaction(async (connection) => {
    const [existing] = await rows(
      connection,
      sql`SELECT id,state,attempts FROM atlas_product_requests WHERE request_hash=${hash}`,
      Existing,
    );
    if (existing) {
      if (existing.state === "queued") {
        const [wake] = await rows(
          connection,
          sql`UPDATE atlas_product_requests SET updated_at=now()
          WHERE id=${existing.id}::uuid AND updated_at<now()-interval '30 seconds' RETURNING id`,
          Id,
        );
        if (wake) {
          await enforceQuota(connection, client, true);
          await connection.execute(sql`UPDATE atlas_product_requests SET attempt_history=attempt_history ||
            jsonb_build_array(jsonb_build_object('at',now(),'client',${client}::text,'kind','wake')) WHERE id=${existing.id}::uuid`);
        }
        return { id: existing.id, wake: Boolean(wake) };
      }
      return { id: existing.id, wake: false };
    }
    if (parameters.kind === "rgb") {
      const [parent] = await rows(
        connection,
        sql`SELECT id,result,assets FROM atlas_product_requests
        WHERE id=${parameters.cube_id}::uuid AND kind='cube' AND state='ready'`,
        Parent,
      );
      const cube = parent && Schema.decodeUnknownOption(Cube)(parent.result);
      if (
        !parent ||
        !cube ||
        Option.isNone(cube) ||
        !parent.assets.includes("cube.fits") ||
        [parameters.red, parameters.green, parameters.blue].some(
          (index) => !cube.value.channels.some((channel) => channel.index === index && channel.available),
        )
      )
        throw new DataError({ message: "Choose available channels from a completed cube.", status: 400 });
    }
    let inventory: unknown = null;
    if (parameters.kind === "candidates") {
      const [generation] = await rows(
        connection,
        sql`SELECT g.inventory,q.parameters->>'processing_version' AS version
        FROM atlas_region_generations g JOIN atlas_region_requests q ON q.id=g.request_id
        WHERE g.id=${parameters.generation_id}::uuid AND q.id=${parameters.request_id}::uuid
          AND jsonb_array_length(g.snapshot_ids)>0
          AND g.inventory->>'fingerprint'=g.inventory_fingerprint`,
        Schema.Struct({ inventory: Schema.Unknown, version: Schema.String }),
      );
      if (!generation || generation.version !== PROCESSING_VERSION)
        throw new DataError({
          message: "Reload this region to prepare a searchable generation, then run the candidate search.",
          status: 409,
        });
      inventory = generation.inventory;
    }
    await enforceQuota(connection, client);
    const [created] = await rows(
      connection,
      sql`INSERT INTO atlas_product_requests
      (id,request_hash,kind,version,parameters,inventory,attempt_history)
      VALUES (${crypto.randomUUID()}::uuid,${hash},${parameters.kind},${versionFor(parameters.kind)},${JSON.stringify(parameters)}::jsonb,${JSON.stringify(inventory)}::jsonb,
        jsonb_build_array(jsonb_build_object('at',now(),'client',${client}::text))) RETURNING id`,
      Id,
    );
    return { id: created.id, wake: true };
  });
  if (result.wake) yield* startWorkers();
  const product = yield* getProduct(result.id);
  return Response.json(product, { status: product.state === "ready" ? 200 : 202, headers });
});

export const retryProduct = Effect.fn("retryProduct")(function* (request: Request, id: string, refresh = false) {
  if (!origin(request))
    return yield* new DataError({ message: "Product requests must come from this site.", status: 403 });
  yield* Schema.decodeUnknownEffect(Uuid)(id).pipe(
    Effect.mapError(() => new DataError({ message: "Invalid product ID.", status: 400 })),
  );
  const now = yield* DateTime.now;
  const client = yield* Effect.tryPromise({
    try: () => digest(`${DateTime.formatIsoDateUtc(now)}:${request.headers.get("CF-Connecting-IP") ?? "unknown"}`),
    catch: () => new DataError({ message: "Products are temporarily unavailable.", status: 503 }),
  });
  const wake = yield* transaction(async (connection) => {
    const [current] = await rows(
      connection,
      sql`SELECT id,state,attempts,version,kind FROM atlas_product_requests WHERE id=${id}::uuid`,
      Recoverable,
    );
    if (!current) throw new DataError({ message: "This product is not available.", status: 404 });
    if (current.version !== versionFor(current.kind))
      throw new DataError({ message: "This product uses an incompatible version.", status: 409 });
    if (current.state === "ready") throw new DataError({ message: "Completed products are immutable.", status: 409 });
    if (active.includes(current.state)) {
      if (refresh) throw new DataError({ message: "Cancel processing before starting again.", status: 409 });
      const [updated] = await rows(
        connection,
        sql`UPDATE atlas_product_requests SET updated_at=now()
        WHERE id=${id}::uuid AND (state='queued' OR lease_expires_at<now())
          AND updated_at<now()-interval '30 seconds' RETURNING id`,
        Id,
      );
      if (!updated) return false;
      await enforceQuota(connection, client, true);
      await connection.execute(sql`UPDATE atlas_product_requests SET attempt_history=attempt_history ||
        jsonb_build_array(jsonb_build_object('at',now(),'client',${client}::text,'kind','wake')) WHERE id=${id}::uuid`);
      return true;
    }
    if (!["failed", "canceled", "limited", "empty"].includes(current.state) || (!refresh && current.attempts >= 3))
      throw new DataError({ message: "This product cannot be retried.", status: 409 });
    await enforceQuota(connection, client);
    await connection.execute(sql`UPDATE atlas_product_requests SET state='queued',error=NULL,lease_token=NULL,lease_expires_at=NULL,
      inventory=CASE WHEN ${refresh} AND kind<>'candidates' THEN NULL ELSE inventory END,
      counts=CASE WHEN ${refresh} THEN '{}'::jsonb ELSE counts END,
      attempts=CASE WHEN ${refresh} THEN 0 ELSE attempts END,
      result=CASE WHEN ${refresh} THEN NULL ELSE result END,
      attempt_history=attempt_history || jsonb_build_array(jsonb_build_object('at',now(),'client',${client}::text)),updated_at=now()
      WHERE id=${id}::uuid`);
    return true;
  });
  if (wake) yield* startWorkers();
  return Response.json(yield* getProduct(id), { status: 202, headers });
});

export const cancelProduct = Effect.fn("cancelProduct")(function* (request: Request, id: string) {
  if (!origin(request))
    return yield* new DataError({ message: "Product requests must come from this site.", status: 403 });
  yield* Schema.decodeUnknownEffect(Uuid)(id).pipe(
    Effect.mapError(() => new DataError({ message: "Invalid product ID.", status: 400 })),
  );
  yield* transaction(async (connection) => {
    const [updated] = await rows(
      connection,
      sql`UPDATE atlas_product_requests SET state='canceled',error='Processing was canceled.',
      lease_token=NULL,lease_expires_at=NULL,updated_at=now() WHERE id=${id}::uuid
      AND state IN ('queued','discovering','reading','processing','publishing') RETURNING id`,
      Id,
    );
    if (!updated) {
      const [existing] = await rows(connection, sql`SELECT id FROM atlas_product_requests WHERE id=${id}::uuid`, Id);
      if (!existing) throw new DataError({ message: "This product is not available.", status: 404 });
    }
  });
  return Response.json(yield* getProduct(id), { status: 200, headers });
});

export const productAsset = Effect.fn("productAsset")(function* (id: string, name: string) {
  yield* Schema.decodeUnknownEffect(Uuid)(id).pipe(
    Effect.mapError(() => new DataError({ message: "Invalid product ID.", status: 400 })),
  );
  if (!assetName.test(name)) return yield* new DataError({ message: "Invalid product asset.", status: 404 });
  const [row] = yield* query(
    sql`SELECT id,object_prefix,assets FROM atlas_product_requests
    WHERE id=${id}::uuid AND state='ready'`,
    Schema.Struct({ id: Uuid, object_prefix: Schema.String, assets: Schema.Array(Schema.String) }),
  );
  if (!row || !row.assets.includes(name))
    return yield* new DataError({ message: "This product asset is not available.", status: 404 });
  const prefix = `products/${row.id}/`;
  if (!row.object_prefix.startsWith(prefix) || !/^[0-9a-f-]{36}$/.test(row.object_prefix.slice(prefix.length)))
    return yield* new DataError({ message: "Invalid product assets.", status: 503 });
  return `${row.object_prefix}/${name}`;
});
