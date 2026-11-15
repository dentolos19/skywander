import { expect, test } from "bun:test";

import type { SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { Effect, Layer } from "effect";
import postgres from "postgres";

import "./container";
import "./database";

const { Database } = await import("../src/lib/database/database.server");
const { estimateRegion } = await import("../src/lib/atlas/regions.server");
const testUrl = process.env.ATLAS_TEST_DATABASE_URL;

test.skipIf(!testUrl)(
  "cached recovery returns only owned committed snapshots for the exact field and wavelength",
  async () => {
    const client = postgres(testUrl!, { max: 1 });
    const database = drizzle({ client });
    const layer = Layer.succeed(Database, {
      connect: Effect.succeed({
        execute: (statement: SQL) => database.execute(statement),
        $client: { end: async () => {} },
      }),
    });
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
    try {
      await client`CREATE TEMP TABLE atlas_regions (id uuid PRIMARY KEY, geometry_hash text, geometry jsonb)`;
      await client`CREATE TEMP TABLE atlas_region_requests (id uuid PRIMARY KEY, region_id uuid, published_generation_id uuid, parameters jsonb, state text, created_at timestamptz)`;
      await client`CREATE TEMP TABLE atlas_region_generations (id uuid PRIMARY KEY, request_id uuid, snapshot_ids jsonb, created_at timestamptz)`;
      await client`CREATE TEMP TABLE atlas_snapshots (id uuid PRIMARY KEY, freq text, cutoff_at timestamptz, metadata jsonb)`;
      await client`INSERT INTO atlas_regions VALUES (${id(1)}::uuid, ${hash}, ${JSON.stringify(geometry)}::jsonb),
      (${id(2)}::uuid, 'different-geometry', ${JSON.stringify(geometry)}::jsonb)`;

      const add = async (
        n: number,
        options: { band?: string; region?: string; owner?: string; published?: boolean; generationOwner?: string } = {},
      ) => {
        const request = id(100 + n);
        const generation = id(200 + n);
        const image = id(300 + n);
        const band = options.band ?? "0.910um";
        await client`INSERT INTO atlas_region_requests VALUES (${request}::uuid, ${options.region ?? id(1)}::uuid,
        ${options.published === false ? null : generation}::uuid, ${JSON.stringify({ ...parameters, freq: band })}::jsonb,
        'failed', '2026-07-22'::timestamptz)`;
        await client`INSERT INTO atlas_region_generations VALUES (${generation}::uuid, ${options.generationOwner ?? request}::uuid,
        ${JSON.stringify([image])}::jsonb, '2026-07-22'::timestamptz)`;
        await client`INSERT INTO atlas_snapshots VALUES (${image}::uuid, ${band}, '2026-07-21'::timestamptz,
        ${JSON.stringify({ region_request_id: options.owner ?? request, coverage: { atlas_fraction: 0.25 }, secret: "do-not-return" })}::jsonb)`;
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
      const find = () => Effect.runPromise(estimateRegion(input).pipe(Effect.provide(layer)));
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
    } finally {
      await client.end();
    }
  },
);
