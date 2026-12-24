import { expect, test } from "bun:test";

import { MemoryBucket } from "./helpers/bucket";
import { executor, sqlite } from "./helpers/sqlite";

const { serveData } = await import("../src/lib/atlas/data-bridge.server");

function bridge() {
  const database = sqlite();
  const bucket = new MemoryBucket();
  const send = (path: string, init?: RequestInit) =>
    serveData(new Request(`http://192.0.2.1/${path}`, init), path.split("?")[0], {
      executor: executor(database),
      bucket: bucket.binding(),
    });
  const post = (path: string, body: unknown) => send(path, { method: "POST", body: JSON.stringify(body) });
  return { database, bucket, send, post };
}

test("queries bind JSON parameters and report changed rows", async () => {
  const { post } = bridge();
  const inserted = await post("query", {
    sql: "INSERT INTO spherex_releases (release,listed_at) VALUES (?,?),(?,?) RETURNING release",
    params: ["qr3", "2026-12-19T00:00:00.000Z", "dr1", null],
  });
  expect(await inserted.json()).toEqual({ rows: [{ release: "qr3" }, { release: "dr1" }], changes: 2 });
  const selected = await post("query", {
    sql: "SELECT release, ? AS flag FROM spherex_releases WHERE listed_at IS NULL",
    params: [true],
  });
  expect(await selected.json()).toEqual({ rows: [{ release: "dr1", flag: 1 }], changes: 0 });
});

test("batches apply atomically", async () => {
  const { post } = bridge();
  const failed = await post("batch", {
    statements: [
      { sql: "INSERT INTO spherex_releases (release) VALUES (?)", params: ["qr3"] },
      { sql: "INSERT INTO spherex_releases (release) VALUES (?)", params: ["qr3"] },
    ],
  });
  expect(failed.status).toBe(500);
  expect(((await failed.json()) as { error: string }).error).toContain("UNIQUE");
  const count = await post("query", { sql: "SELECT count(*) AS n FROM spherex_releases" });
  expect(((await count.json()) as { rows: unknown[] }).rows).toEqual([{ n: 0 }]);
  const applied = await post("batch", {
    statements: [
      { sql: "INSERT INTO spherex_releases (release) VALUES (?)", params: ["qr3"] },
      { sql: "SELECT release FROM spherex_releases" },
    ],
  });
  expect(await applied.json()).toEqual({
    results: [
      { rows: [], changes: 1 },
      { rows: [{ release: "qr3" }], changes: 0 },
    ],
  });
});

test("invalid requests are rejected", async () => {
  const { send, post } = bridge();
  expect((await post("query", { params: [] })).status).toBe(400);
  expect((await post("query", { sql: "SELECT ?", params: [{ nested: true }] })).status).toBe(400);
  expect((await send("query")).status).toBe(405);
  expect((await send("tables")).status).toBe(404);
});

test("objects round-trip with metadata, ranges, preconditions, listing, and deletion", async () => {
  const { send } = bridge();
  const key = "regions/a%20b/cube.fits";
  const put = await send(`objects/${key}`, {
    method: "PUT",
    body: "0123456789",
    headers: { "Content-Type": "application/fits" },
  });
  const { etag } = (await put.json()) as { etag: string };
  expect(etag).toMatch(/^[0-9a-f]{32}$/);

  const whole = await send(`objects/${key}`);
  expect(await whole.text()).toBe("0123456789");
  expect(whole.headers.get("Content-Type")).toBe("application/fits");
  expect(whole.headers.get("Content-Length")).toBe("10");
  expect(whole.headers.get("ETag")).toBe(`"${etag}"`);

  const range = await send(`objects/${key}`, { headers: { Range: "bytes=2-5", "If-Match": `"${etag}"` } });
  expect(range.status).toBe(206);
  expect(await range.text()).toBe("2345");
  expect(range.headers.get("Content-Range")).toBe("bytes 2-5/10");
  const suffix = await send(`objects/${key}`, { headers: { Range: "bytes=-3" } });
  expect(await suffix.text()).toBe("789");
  expect(suffix.headers.get("Content-Range")).toBe("bytes 7-9/10");
  expect((await send(`objects/${key}`, { headers: { "If-Match": '"changed"' } })).status).toBe(412);

  const head = await send(`objects/${key}`, { method: "HEAD" });
  expect(head.headers.get("Content-Length")).toBe("10");
  expect(head.headers.get("Last-Modified")).not.toBeNull();

  const listed = await send("objects?prefix=regions/");
  expect(await listed.json()).toMatchObject({
    objects: [{ key: "regions/a b/cube.fits", size: 10, etag }],
    cursor: null,
    truncated: false,
  });

  expect((await send(`objects/${key}`, { method: "DELETE" })).status).toBe(204);
  expect((await send(`objects/${key}`)).status).toBe(404);
  expect((await send(`objects/${key}`, { method: "HEAD" })).status).toBe(404);
});
