import { afterEach, expect, mock, test } from "bun:test";

const execute = mock(async () => []);
const end = mock(async () => {});
mock.module("cloudflare:workers", () => ({ env: {} }));
mock.module("../src/lib/database/database.server", () => ({
  getDatabase: () => ({ execute, $client: { end } }),
}));
const { parseSelection } = await import("../src/lib/sky/selection");
const { getSkyManifest, getSkyObservations, getSkyPreview, resolveGroup } =
  await import("../src/lib/sky/catalog.server");
const group = { region: "test", name: "Test Field", freq: "0.910um", grid: "grid", count: 52, order: 0 };
const id = (index) => `00000000-0000-5000-8000-${String(index).padStart(12, "0")}`;
const metadata = {
  region: { id: "test", name: "Test Field", ra: 270, dec: 66.5607, order: 0 },
  image: {
    width: 60,
    height: 60,
    crpix: [30.5, 30.5],
    crval: [270, 66.5607],
    cdelt: [-1 / 600, 1 / 600],
    projection: "TAN",
    origin: "lower",
  },
  wavelength_um: 0.91,
  bandwidth_um: 0.024,
  wavelength_range_um: [0.909, 0.911],
  ra_range: [269.9, 270.1],
  dec_range: [66.5, 66.6],
  quality: { registration_shift_pixels: [0, 0], reference_id: id(1) },
  display_scale: [10, 100],
  warnings: ["Wavelength varies across the field."],
};
const row = (index) => ({
  id: id(index),
  observedAt: `2026-07-${String(index).padStart(2, "0")}T03:00:00Z`,
  sourceId: `exposure-${index}/D1`,
  processingVersion: "l2b-v27-2026-222",
  grid: "grid",
  previewKey: `sky/2026-07-01/${id(index)}/0.910um/preview-hash.png`,
  sourceUrl: "https://irsa.ipac.caltech.edu/ibe/data/spherex/qr3/test.fits",
  metadata: structuredClone(metadata),
});
afterEach(() => {
  execute.mockReset();
  end.mockClear();
});

test("selection rejects malformed or incomplete pairs", () => {
  for (const input of [
    null,
    [],
    { region: "../test" },
    { frameA: id(1) },
    { frameA: id(1), frameB: id(1) },
    { frameA: "unsafe", frameB: id(2) },
  ]) {
    expect(() => parseSelection(input)).toThrow();
  }
  expect(parseSelection({ region: "test", frameA: id(1), frameB: id(2) }).frameB).toBe(id(2));
});

test("default selection chooses the first group with two observation times", () => {
  const singleton = { ...group, region: "single", count: 1 };
  expect(resolveGroup([singleton, group], {})).toBe(group);
  expect(resolveGroup([singleton, group], { region: "single" })).toBe(singleton);
  expect(() => resolveGroup([], {})).toThrow();
});

test("observations return fifty rows and a cursor while closing the database client", async () => {
  execute.mockResolvedValueOnce(Array.from({ length: 51 }, (_, index) => row(index + 1)));
  const page = await getSkyObservations(group);
  expect(page.observations).toHaveLength(50);
  expect(page.nextCursor).toBe(id(50));
  expect(end).toHaveBeenCalledTimes(1);
  await expect(getSkyObservations(group, "invalid")).rejects.toThrow("cursor");
});

test("database errors still close the request's connection", async () => {
  execute.mockRejectedValueOnce(new Error("database unavailable"));
  await expect(getSkyObservations(group)).rejects.toThrow("database unavailable");
  expect(end).toHaveBeenCalledTimes(1);
});

test("manifest returns only the selected pair with a valid comparison and evidence", async () => {
  execute.mockResolvedValueOnce([row(1), row(2)]);
  const manifest = await getSkyManifest({ frameA: id(1), frameB: id(2) }, [group]);
  expect(manifest.frames.map((frame) => frame.id)).toEqual([id(1), id(2)]);
  expect(manifest.frames[0].preview_url).toBe(`/api/sky/frames/${id(1)}`);
  expect(manifest.comparison.status).toBe("valid");
  expect(manifest.comparison.candidates).toEqual([]);
  expect(manifest.comparison.warnings).toContain("Wavelength varies across the field.");
});

test("manifest rejects incompatible scales, reference grids, dates, and pair residuals", async () => {
  for (const change of [
    (b) => {
      b.metadata.display_scale = [0, 1];
    },
    (b) => {
      b.metadata.image.width = 61;
    },
    (b) => {
      b.metadata.quality.reference_id = id(3);
    },
    (b) => {
      b.observedAt = row(1).observedAt;
    },
    (b) => {
      b.metadata.quality.registration_shift_pixels = [0.45, 0.45];
    },
  ]) {
    const b = row(2);
    change(b);
    execute.mockResolvedValueOnce([row(1), b]);
    await expect(getSkyManifest({ frameA: id(1), frameB: id(2) }, [group])).rejects.toThrow();
  }
});

test("unpublished frames and unsafe preview paths cannot be streamed", async () => {
  execute.mockResolvedValueOnce([]);
  await expect(getSkyPreview(id(1))).rejects.toThrow("not found");
  execute.mockResolvedValueOnce([{ preview_key: "sky/../private" }]);
  await expect(getSkyPreview(id(1))).rejects.toThrow("not found");
  await expect(getSkyPreview("../unsafe")).rejects.toThrow("not found");
});
