import { expect, test } from "bun:test";

import { sql } from "drizzle-orm";
import { Effect, Schema } from "effect";

import { layer, sqlite } from "./helpers/sqlite";

const { query } = await import("../src/lib/database/database.server");
const { observationSearch } = await import("../src/lib/atlas/photo-count.server");

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const unit = (ra: number, dec: number) => ({
  x: Math.cos(radians(dec)) * Math.cos(radians(ra)),
  y: Math.cos(radians(dec)) * Math.sin(radians(ra)),
  z: Math.sin(radians(dec)),
});

function catalog() {
  const database = sqlite();
  database.run("INSERT INTO spherex_releases VALUES ('qr3', '2026-12-18T00:00:00.000Z'), ('dr2', NULL)");
  database.run(`INSERT INTO spherex_partitions (prefix,release,published_scan,updated_at) VALUES
    ('qr3/a','qr3','scan-1','2026-12-18T00:00:00.000Z'),('dr2/a','dr2','scan-2','2026-12-18T00:00:00.000Z')`);
  let id = 0;
  const add = (
    key: string,
    ra: number,
    dec: number,
    options: { scan?: string; partition?: string; at?: string } = {},
  ) => {
    const radius = 0.1;
    const { x, y, z } = unit(ra, dec);
    database.run(
      `INSERT INTO spherex_observations (id,scan,key,partition,etag,bytes,detector,observed_at,em_min,em_max,x,y,z,radius,chord,metadata)
      VALUES (?,?,?,?,'etag',1,1,?,1,2,?,?,?,?,?,'{}')`,
      [
        ++id,
        options.scan ?? "scan-1",
        key,
        options.partition ?? "qr3/a",
        options.at ?? "2026-08-27T06:00:00.000Z",
        x,
        y,
        z,
        radius,
        2 * Math.sin(radians(radius) / 2),
      ],
    );
  };
  return { database, add };
}

const keys = (database: ReturnType<typeof sqlite>, search: Parameters<typeof observationSearch>[0]) =>
  Effect.runPromise(
    query(
      sql`SELECT o.key FROM ${observationSearch(search)} ORDER BY o.key`,
      Schema.Struct({ key: Schema.String }),
    ).pipe(Effect.provide(layer(database))),
  ).then((rows) => rows.map((row) => row.key));

test("sky search matches overlapping footprints from published scans of searched releases", async () => {
  const { database, add } = catalog();
  add("center", 331, -56);
  add("edge", 331.3, -56);
  add("far", 331, -50);
  add("wrapped", 359.95, 0);
  add("stale", 331, -56, { scan: "scan-0" });
  add("other-release", 331, -56, { partition: "dr2/a", scan: "scan-2" });
  const search = { ra: 331, dec: -56, radius: 0.3 / Math.SQRT2, low: 0.75, high: 5 };
  expect(await keys(database, search)).toEqual(["center", "edge"]);
  expect(await keys(database, { ...search, ra: 0.05, dec: 0 })).toEqual(["wrapped"]);
  expect(await keys(database, { ...search, low: 3 })).toEqual([]);
  expect(
    await keys(database, { ...search, start: "2026-08-27T00:00:00.000Z", end: "2026-08-27T06:00:00.000Z" }),
  ).toEqual([]);
  expect(
    await keys(database, { ...search, start: "2026-08-27T00:00:00.000Z", end: "2026-08-28T00:00:00.000Z" }),
  ).toEqual(["center", "edge"]);
});

test("the bounds index follows observation updates and deletes", async () => {
  const { database, add } = catalog();
  add("moving", 331, -56);
  const { x, y, z } = unit(10, 10);
  database.run("UPDATE spherex_observations SET x=?,y=?,z=? WHERE key='moving'", [x, y, z]);
  const search = { ra: 331, dec: -56, radius: 0.2, low: 0.75, high: 5 };
  expect(await keys(database, search)).toEqual([]);
  expect(await keys(database, { ...search, ra: 10, dec: 10 })).toEqual(["moving"]);
  database.run("DELETE FROM spherex_observations");
  expect(database.query("SELECT count(*) AS n FROM spherex_observation_bounds").get()).toEqual({ n: 0 });
});
