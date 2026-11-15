import { expect, test } from "bun:test";

import type { SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { Effect, Layer } from "effect";
import postgres from "postgres";

import "./database";

const { Database } = await import("../src/lib/database/database.server");
const { getComparisons } = await import("../src/lib/atlas/comparison.server");
const testUrl = process.env.ATLAS_TEST_DATABASE_URL;

test.skipIf(!testUrl)(
  "comparison requires committed ownership, matching geometry, bands and scientific processing",
  async () => {
    const client = postgres(testUrl!, { max: 1 });
    const database = drizzle({ client });
    const layer = Layer.succeed(Database, {
      connect: Effect.succeed({
        execute: (statement: SQL) => database.execute(statement),
        $client: { end: async () => {} },
      }),
    });
    const compare = (request: string, snapshot: string, requested: string | null = null) =>
      Effect.runPromise(getComparisons(request, snapshot, requested).pipe(Effect.provide(layer)));
    const id = (value: number) => `abcdef00-0000-5000-8000-${String(value).padStart(12, "0")}`;
    const [
      source,
      matching,
      wrongBand,
      wrongVersion,
      wrongCollection,
      wrongGeometry,
      wrongRegion,
      uncommitted,
      wrongRange,
      noVersion,
    ] = Array.from({ length: 10 }, (_, index) => id(index + 1));
    const region = id(50);
    const otherRegion = id(51);
    const base = {
      ra: 270,
      dec: 66,
      size_deg: 0.3,
      pixel_scale_arcsec: 6.2,
      freq: "0.910um",
      collection: "spherex_dr1_qr3",
      processing_version: "8",
      start_date: "2025-08-01",
      end_date: "2025-08-07",
    };
    try {
      await client`CREATE TEMP TABLE atlas_region_requests (id uuid PRIMARY KEY, region_id uuid, published_generation_id uuid, parameters jsonb)`;
      await client`CREATE TEMP TABLE atlas_region_generations (id uuid PRIMARY KEY, request_id uuid, snapshot_ids jsonb, created_at timestamptz)`;
      await client`CREATE TEMP TABLE atlas_snapshots (id uuid PRIMARY KEY, freq text, cutoff_at timestamptz, metadata jsonb)`;
      const add = async (
        request: string,
        generation: string,
        image: string,
        parameters: object,
        options: { owner?: string; range?: number[] | null; regionId?: string; published?: boolean } = {},
      ) => {
        const metadata = {
          region_request_id: options.owner ?? request,
          wavelength_limits_um: options.range === undefined ? [0.9075, 0.9125] : options.range,
          coverage: { atlas_fraction: 0.5 },
          private_key: "never-return-this",
        };
        await client`INSERT INTO atlas_region_requests VALUES (${request}::uuid, ${options.regionId ?? region}::uuid,
        ${options.published === false ? null : generation}::uuid, ${JSON.stringify(parameters)}::jsonb)`;
        await client`INSERT INTO atlas_region_generations VALUES (${generation}::uuid, ${request}::uuid,
        ${JSON.stringify([image])}::jsonb, '2026-01-01'::timestamptz)`;
        await client`INSERT INTO atlas_snapshots VALUES (${image}::uuid,
        ${"freq" in parameters ? String(parameters.freq) : "0.910um"}, '2025-08-05'::timestamptz, ${JSON.stringify(metadata)}::jsonb)`;
      };
      await add(source, id(101), id(201), base);
      await add(matching, id(102), id(202), base);
      await add(wrongBand, id(103), id(203), { ...base, freq: "0.931um" });
      await add(wrongVersion, id(104), id(204), { ...base, processing_version: "9" });
      await add(wrongCollection, id(105), id(205), { ...base, collection: "spherex_qr3" });
      await add(wrongGeometry, id(106), id(206), { ...base, size_deg: 0.5 });
      await add(wrongRegion, id(107), id(207), base, { regionId: otherRegion });
      await add(uncommitted, id(108), id(208), base, { published: false });
      await add(wrongRange, id(109), id(209), base, { range: [0.908, 0.912] });
      await add(noVersion, id(110), id(210), { ...base, processing_version: "" });
      await add(id(11), id(111), id(211), base, { owner: source });
      await add(id(12), id(114), id(214), base, { range: null });

      // The selected request may refer to an older committed generation.
      await client`INSERT INTO atlas_region_generations VALUES (${id(112)}::uuid, ${source}::uuid,
      ${JSON.stringify([id(212)])}::jsonb, '2025-01-01'::timestamptz)`;
      await client`INSERT INTO atlas_snapshots VALUES (${id(212)}::uuid, '0.910um', '2025-01-01'::timestamptz,
      ${JSON.stringify({ region_request_id: source, wavelength_limits_um: [0.9075, 0.9125], coverage: { atlas_fraction: 0.5 } })}::jsonb)`;
      // Older generations of a comparison request are not mixed into its current timeline.
      await client`INSERT INTO atlas_region_generations VALUES (${id(113)}::uuid, ${matching}::uuid,
      ${JSON.stringify([id(213)])}::jsonb, '2025-01-01'::timestamptz)`;
      await client`INSERT INTO atlas_snapshots VALUES (${id(213)}::uuid, '0.910um', '2025-01-02'::timestamptz,
      ${JSON.stringify({ region_request_id: matching, wavelength_limits_um: [0.9075, 0.9125], coverage: { atlas_fraction: 0.5 } })}::jsonb)`;

      const result = await compare(source, id(212));
      expect(result.truncated).toBe(false);
      expect(result.snapshots.map((row) => row.id)).toEqual([id(202)]);
      expect(result.snapshots[0].request_id).toBe(matching);
      expect(result.requested).toBeNull();
      expect(JSON.stringify(result)).not.toContain("never-return-this");
      await expect(compare(source, id(202))).rejects.toThrow("does not belong");

      // A shared comparison can retain a historical committed image without mixing its old timeline into the list.
      const historical = await compare(source, id(212), id(213));
      expect(historical.snapshots.map((row) => row.id)).toEqual([id(202)]);
      expect(historical.requested?.id).toBe(id(213));
      expect(historical.requested?.request_id).toBe(matching);
      expect(JSON.stringify(historical)).not.toContain("never-return-this");
      expect((await compare(source, id(212), id(203))).requested).toBeNull();
      expect((await compare(source, id(212), id(212))).requested).toBeNull();
      expect((await compare(source, id(212), id(211))).requested).toBeNull();

      // A compatible snapshot outside the newest 100 remains explicitly restorable.
      const newer = Array.from({ length: 101 }, (_, index) => id(1000 + index));
      for (const image of newer)
        await client`INSERT INTO atlas_snapshots VALUES (${image}::uuid, '0.910um', '2026-01-01'::timestamptz,
          ${JSON.stringify({ region_request_id: matching, wavelength_limits_um: [0.9075, 0.9125], coverage: { atlas_fraction: 0.5 } })}::jsonb)`;
      await client`UPDATE atlas_region_generations SET snapshot_ids=snapshot_ids || ${JSON.stringify(newer)}::jsonb
        WHERE id=${id(102)}::uuid`;
      const beyondLimit = await compare(source, id(212), id(202));
      expect(beyondLimit.truncated).toBe(true);
      expect(beyondLimit.snapshots).toHaveLength(100);
      expect(beyondLimit.snapshots.some((row) => row.id === id(202))).toBe(false);
      expect(beyondLimit.requested?.id).toBe(id(202));

      // Matching missing wavelength metadata cannot establish scientific compatibility.
      await client`INSERT INTO atlas_region_generations VALUES (${id(115)}::uuid, ${source}::uuid,
      ${JSON.stringify([id(215)])}::jsonb, '2025-01-01'::timestamptz)`;
      await client`INSERT INTO atlas_snapshots VALUES (${id(215)}::uuid, '0.910um', '2025-01-01'::timestamptz,
      ${JSON.stringify({ region_request_id: source, wavelength_limits_um: null, coverage: { atlas_fraction: 0.5 } })}::jsonb)`;
      expect((await compare(source, id(215))).snapshots).toEqual([]);
    } finally {
      await client.end();
    }
  },
);
