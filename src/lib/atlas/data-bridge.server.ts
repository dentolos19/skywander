import { Schema } from "effect";

import { bind, d1Executor, type Executor } from "#/lib/database/sqlite";

// The Python container cannot use Worker bindings, so it reaches D1 and R2 through this protocol (decision 0112).
// `DataBridge` in `backend.ts` serves it to the container.

// An IP address, not a hostname: local workerd resolves an intercepted hostname through DNS and fails to start the
// container when it doesn't exist. 192.0.2.1 is reserved for documentation (RFC 5737), so it never reaches a real host.
export const DATA_HOST = "192.0.2.1";

type Bindings = { executor: Executor; bucket: R2Bucket };

const Parameter = Schema.Union([Schema.String, Schema.Finite, Schema.Boolean, Schema.Null]);
const Statement = Schema.Struct({ sql: Schema.NonEmptyString, params: Schema.optional(Schema.Array(Parameter)) });
const Query = Schema.fromJsonString(Statement);
const Batch = Schema.fromJsonString(Schema.Struct({ statements: Schema.Array(Statement) }));

const failure = (status: number, error: string) => Response.json({ error }, { status });
const statement = (value: typeof Statement.Type) => ({ sql: value.sql, params: (value.params ?? []).map(bind) });

function objectHeaders(object: R2Object) {
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("ETag", object.httpEtag);
  headers.set("Last-Modified", object.uploaded.toUTCString());
  return headers;
}

async function serveObject(request: Request, key: string, bucket: R2Bucket) {
  if (!key) return failure(400, "An object key is required.");
  if (request.method === "PUT") {
    const object = await bucket.put(key, request.body, {
      httpMetadata: { contentType: request.headers.get("Content-Type") ?? "application/octet-stream" },
    });
    return Response.json({ etag: object.etag });
  }
  if (request.method === "DELETE") {
    await bucket.delete(key);
    return new Response(null, { status: 204 });
  }
  if (request.method === "HEAD") {
    const object = await bucket.head(key);
    if (!object) return new Response(null, { status: 404 });
    const headers = objectHeaders(object);
    headers.set("Content-Length", String(object.size));
    return new Response(null, { headers });
  }
  if (request.method !== "GET") return failure(405, "Use GET, HEAD, PUT, or DELETE for objects.");
  const object = await bucket.get(key, { range: request.headers, onlyIf: request.headers });
  if (!object) return failure(404, "The object does not exist.");
  const headers = objectHeaders(object);
  if (!("body" in object)) return new Response(null, { status: 412, headers });
  const range = object.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (range && request.headers.has("Range")) {
    const length = range.suffix ?? range.length ?? object.size - (range.offset ?? 0);
    const offset = range.suffix === undefined ? (range.offset ?? 0) : object.size - range.suffix;
    headers.set("Content-Range", `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set("Content-Length", String(length));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set("Content-Length", String(object.size));
  return new Response(object.body, { headers });
}

async function listObjects(url: URL, bucket: R2Bucket) {
  const listed = await bucket.list({
    prefix: url.searchParams.get("prefix") ?? undefined,
    cursor: url.searchParams.get("cursor") ?? undefined,
    limit: 1000,
  });
  return Response.json({
    objects: listed.objects.map((object) => ({
      key: object.key,
      size: object.size,
      etag: object.etag,
      uploaded: object.uploaded.toISOString(),
    })),
    cursor: listed.truncated ? listed.cursor : null,
    truncated: listed.truncated,
  });
}

/** Serves one bridge request; `path` is the part after the bridge root, such as `query` or `objects/a/b.png`. */
export async function serveData(request: Request, path: string, { executor, bucket }: Bindings): Promise<Response> {
  try {
    if (path === "query" || path === "batch") {
      if (request.method !== "POST") return failure(405, "Use POST for SQL.");
      const body = await request.text();
      if (path === "query") {
        const decoded = Schema.decodeUnknownOption(Query)(body);
        if (decoded._tag === "None") return failure(400, "Send a JSON body with `sql` and `params`.");
        return Response.json(await executor.all(statement(decoded.value)));
      }
      const decoded = Schema.decodeUnknownOption(Batch)(body);
      if (decoded._tag === "None") return failure(400, "Send a JSON body with `statements`.");
      return Response.json({ results: await executor.batch(decoded.value.statements.map(statement)) });
    }
    const url = new URL(request.url);
    if (path === "objects") {
      if (request.method !== "GET") return failure(405, "Use GET to list objects.");
      return await listObjects(url, bucket);
    }
    if (path.startsWith("objects/")) {
      const key = path.slice("objects/".length).split("/").map(decodeURIComponent).join("/");
      return await serveObject(request, key, bucket);
    }
    return failure(404, "Unknown data bridge path.");
  } catch (error) {
    // SQL and storage errors go back to the trusted container so its logs show the failing statement.
    return failure(500, error instanceof Error ? error.message : "The data bridge failed.");
  }
}

export function serveBindings(request: Request, path: string, env: { DATABASE: D1Database; BUCKET: R2Bucket }) {
  return serveData(request, path, { executor: d1Executor(env.DATABASE), bucket: env.BUCKET });
}
