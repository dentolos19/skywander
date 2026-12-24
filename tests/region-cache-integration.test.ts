import { expect, test } from "bun:test";

import { Effect } from "effect";

import "./helpers/container";
import { layer, sqlite } from "./helpers/sqlite";

const { estimateRegion } = await import("../src/lib/atlas/regions.server");

test("cached recovery returns only owned committed snapshots for the exact field and wavelength", async () => {
  const database = sqlite(false);
  const id = (value: number) => `abcdef00-0000-5000-8000-${String(value).padStart(12, "0")}`;
  const geometry = { ra: 0, dec: 0, size_deg: 0.3, pixel_scale_arcsec: 6.2, footprint: [] };
  const hash = Array.from(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(JSON.stringify({ ra: 0, dec: 0, size_deg: 0.3, pixel_scale_arcsec: 6.2 })),
      ),
    ),
  )
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  const parameters = {
    ra: 0,
    dec: 0,
    size_deg: 0.3,
    start_date: "2026-07-20",
    end_date: "2026-07-21",
    freq: "0.910um",
    collection: "spherex_dr1_qr3",
    processing_version: "5",
    pixel_scale_arcsec: 6.2,
    private_key: "do-not-return",
  };
  database.run(`CREATE TABLE atlas_regions (id text PRIMARY KEY, geometry_hash text, geometry text)`);
  database.run(
    `CREATE TABLE atlas_region_requests (id text PRIMARY KEY, region_id text, published_generation_id text, parameters text, state text, created_at text)`,
  );
  database.run(
    `CREATE TABLE atlas_region_generations (id text PRIMARY KEY, request_id text, snapshot_ids text, created_at text)`,
  );
  database.run(`CREATE TABLE atlas_snapshots (id text PRIMARY KEY, freq text, cutoff_at text, metadata text)`);
  database.run(
    `INSERT INTO atlas_regions VALUES (?, ?, ?),
      (?, 'different-geometry', ?)`,
    [id(1), hash, JSON.stringify(geometry), id(2), JSON.stringify(geometry)],
  );

  const add = async (
    n: number,
    options: { band?: string; region?: string; owner?: string; published?: boolean; generationOwner?: string } = {},
  ) => {
    const request = id(100 + n);
    const generation = id(200 + n);
    const image = id(300 + n);
    const band = options.band ?? "0.910um";
    database.run(
      `INSERT INTO atlas_region_requests VALUES (?, ?,
        ?, ?,
        'failed', '2026-07-22T00:00:00.000Z')`,
      [
        request,
        options.region ?? id(1),
        options.published === false ? null : generation,
        JSON.stringify({ ...parameters, freq: band }),
      ],
    );
    database.run(
      `INSERT INTO atlas_region_generations VALUES (?, ?,
        ?, '2026-07-22T00:00:00.000Z')`,
      [generation, options.generationOwner ?? request, JSON.stringify([image])],
    );
    database.run(
      `INSERT INTO atlas_snapshots VALUES (?, ?, '2026-07-21T00:00:00.000Z',
        ?)`,
      [
        image,
        band,
        JSON.stringify({
          region_request_id: options.owner ?? request,
          coverage: { atlas_fraction: 0.25 },
          secret: "do-not-return",
        }),
      ],
    );
  };
  await add(1);
  await add(2, { band: "0.931um" });
  await add(3, { region: id(2) });
  await add(4, { owner: id(101) });
  await add(5, { published: false });
  await add(6, { generationOwner: id(101) });

  const input = new URLSearchParams({
    coverage: "1",
    cached: "1",
    ra: "360",
    dec: "-0",
    size_deg: "0.3",
    freq: "0.910um",
  });
  const find = () => Effect.runPromise(estimateRegion(input).pipe(Effect.provide(layer(database))));
  const first = await find();
  if (!("regions" in first) || !first.regions) throw new Error("Expected cached-region response.");
  expect(first.regions.map((region) => region.request_id)).toEqual([id(101)]);
  expect(first.regions[0].snapshots.map((snapshot) => snapshot.id)).toEqual([id(301)]);
  expect(first.has_more).toBe(false);
  expect(JSON.stringify(first)).not.toContain("do-not-return");

  input.set("freq", "0.931um");
  const otherBand = await find();
  if (!("regions" in otherBand) || !otherBand.regions) throw new Error("Expected cached-region response.");
  expect(otherBand.regions.map((region) => region.request_id)).toEqual([id(102)]);
  input.set("freq", "0.910um");
  input.set("ra", "1");
  const unmatched = await find();
  if (!("regions" in unmatched) || !unmatched.regions) throw new Error("Expected cached-region response.");
  expect(unmatched.regions).toEqual([]);
  input.set("ra", "360");
  for (let n = 10; n < 31; n++) await add(n);
  const bounded = await find();
  if (!("regions" in bounded) || !bounded.regions) throw new Error("Expected cached-region response.");
  expect(bounded.regions).toHaveLength(20);
  expect(bounded.has_more).toBe(true);
});
