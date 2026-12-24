import { expect, test } from "bun:test";

import { Effect } from "effect";

import { layer, sqlite } from "./helpers/sqlite";

const { getComparisons } = await import("../src/lib/atlas/comparison.server");

test("comparison requires committed ownership, matching geometry, bands and scientific processing", async () => {
  const database = sqlite(false);
  const compare = (request: string, snapshot: string, requested: string | null = null) =>
    Effect.runPromise(getComparisons(request, snapshot, requested).pipe(Effect.provide(layer(database))));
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
  database.run(
    `CREATE TABLE atlas_region_requests (id text PRIMARY KEY, region_id text, published_generation_id text, parameters text)`,
  );
  database.run(
    `CREATE TABLE atlas_region_generations (id text PRIMARY KEY, request_id text, snapshot_ids text, created_at text)`,
  );
  database.run(`CREATE TABLE atlas_snapshots (id text PRIMARY KEY, freq text, cutoff_at text, metadata text)`);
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
      brightness_scale: 1,
      private_key: "never-return-this",
    };
    database.run(
      `INSERT INTO atlas_region_requests VALUES (?, ?,
        ?, ?)`,
      [
        request,
        options.regionId ?? region,
        options.published === false ? null : generation,
        JSON.stringify(parameters),
      ],
    );
    database.run(
      `INSERT INTO atlas_region_generations VALUES (?, ?,
        ?, '2026-01-01T00:00:00.000Z')`,
      [generation, request, JSON.stringify([image])],
    );
    database.run(
      `INSERT INTO atlas_snapshots VALUES (?,
        ?, '2025-08-05T00:00:00.000Z', ?)`,
      [image, "freq" in parameters ? String(parameters.freq) : "0.910um", JSON.stringify(metadata)],
    );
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
  database.run(
    `INSERT INTO atlas_region_generations VALUES (?, ?,
      ?, '2025-01-01T00:00:00.000Z')`,
    [id(112), source, JSON.stringify([id(212)])],
  );
  database.run(
    `INSERT INTO atlas_snapshots VALUES (?, '0.910um', '2025-01-01T00:00:00.000Z',
      ?)`,
    [
      id(212),
      JSON.stringify({
        region_request_id: source,
        wavelength_limits_um: [0.9075, 0.9125],
        coverage: { atlas_fraction: 0.5 },
        brightness_scale: 1,
      }),
    ],
  );
  // Older generations of a comparison request are not mixed into its current timeline.
  database.run(
    `INSERT INTO atlas_region_generations VALUES (?, ?,
      ?, '2025-01-01T00:00:00.000Z')`,
    [id(113), matching, JSON.stringify([id(213)])],
  );
  database.run(
    `INSERT INTO atlas_snapshots VALUES (?, '0.910um', '2025-01-02T00:00:00.000Z',
      ?)`,
    [
      id(213),
      JSON.stringify({
        region_request_id: matching,
        wavelength_limits_um: [0.9075, 0.9125],
        coverage: { atlas_fraction: 0.5 },
        brightness_scale: 1,
      }),
    ],
  );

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
    database.run(
      `INSERT INTO atlas_snapshots VALUES (?, '0.910um', '2026-01-01T00:00:00.000Z',
          ?)`,
      [
        image,
        JSON.stringify({
          region_request_id: matching,
          wavelength_limits_um: [0.9075, 0.9125],
          coverage: { atlas_fraction: 0.5 },
          brightness_scale: 1,
        }),
      ],
    );
  database.run(
    `UPDATE atlas_region_generations SET snapshot_ids=(SELECT json_group_array(value) FROM (SELECT value FROM json_each(snapshot_ids) UNION ALL SELECT value FROM json_each(?)))
        WHERE id=?`,
    [JSON.stringify(newer), id(102)],
  );
  const beyondLimit = await compare(source, id(212), id(202));
  expect(beyondLimit.truncated).toBe(true);
  expect(beyondLimit.snapshots).toHaveLength(100);
  expect(beyondLimit.snapshots.some((row) => row.id === id(202))).toBe(false);
  expect(beyondLimit.requested?.id).toBe(id(202));

  // Matching missing wavelength metadata cannot establish scientific compatibility.
  database.run(
    `INSERT INTO atlas_region_generations VALUES (?, ?,
      ?, '2025-01-01T00:00:00.000Z')`,
    [id(115), source, JSON.stringify([id(215)])],
  );
  database.run(
    `INSERT INTO atlas_snapshots VALUES (?, '0.910um', '2025-01-01T00:00:00.000Z',
      ?)`,
    [
      id(215),
      JSON.stringify({
        region_request_id: source,
        wavelength_limits_um: null,
        coverage: { atlas_fraction: 0.5 },
        brightness_scale: 1,
      }),
    ],
  );
  expect((await compare(source, id(215))).snapshots).toEqual([]);
});
