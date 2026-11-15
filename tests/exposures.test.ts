import { afterEach, expect, test } from "bun:test";

import { end, execute, run } from "./database";
const { getRegionExposures, getExposureImage } = await import("../src/lib/atlas/exposures.server");

const request = "00000000-0000-4000-8000-000000000001";
const generation = "00000000-0000-4000-8000-000000000002";
const runId = "00000000-0000-4000-8000-000000000003";
const region = "00000000-0000-4000-8000-000000000004";
const version = "a".repeat(24);
const key = `regions/${region}/${version}/exposures/${runId}-2.png`;
const row = {
  generation,
  region,
  version,
  run: runId,
  key,
  metadata: {
    available: true,
    generation,
    width: 2,
    height: 2,
    frames_total: 2,
    key,
    frames: [
      { observation_id: "one", t: "2026-08-05T10:00:00Z", coverage: 1, wavelength_min_um: 1, wavelength_max_um: 1.1 },
      {
        observation_id: "two",
        t: "2026-08-06T10:00:00Z",
        coverage: 0.5,
        wavelength_min_um: 1.1,
        wavelength_max_um: 1.2,
      },
    ],
  },
};

afterEach(() => {
  execute.mockReset();
  end.mockClear();
});

test("metadata strips private keys and returns a generation-scoped two-frame sequence", async () => {
  execute.mockResolvedValueOnce([row]);
  const metadata = await run(getRegionExposures(request, undefined, generation));
  expect(metadata.available).toBe(true);
  expect(JSON.stringify(metadata)).not.toContain(key);
  if (metadata.available) expect(metadata.frames).toHaveLength(2);
  execute.mockResolvedValueOnce([row]);
  expect(await run(getExposureImage(request, generation))).toBe(key);
});

test("missing, malformed or differently owned images are unavailable", async () => {
  execute.mockResolvedValueOnce([]);
  await expect(run(getRegionExposures(request, undefined, generation))).rejects.toThrow("unavailable");
  execute.mockResolvedValueOnce([{ ...row, key: `regions/${request}/${version}/exposures/${runId}-2.png` }]);
  expect(await run(getRegionExposures(request, undefined, generation))).toEqual({ available: false, generation });
  execute.mockResolvedValueOnce([{ ...row, metadata: { ...row.metadata, frames: [] } }]);
  await expect(run(getExposureImage(request, generation))).rejects.toThrow("unavailable");
  await expect(run(getExposureImage(request, ""))).rejects.toThrow("Invalid exposure address");
  await expect(run(getRegionExposures("../etc"))).rejects.toThrow("Invalid exposure address");
});

test("preview counts disclose the inventory without accepting impossible preparation counts", async () => {
  execute.mockResolvedValueOnce([
    { ...row, metadata: { ...row.metadata, frames_available: 69, frames_examined: 12 } },
  ]);
  expect(await run(getRegionExposures(request))).toMatchObject({
    available: true,
    frames_total: 2,
    frames_available: 69,
    frames_examined: 12,
  });
  for (const counts of [
    { frames_available: 1 },
    { frames_examined: 1 },
    { frames_available: 12, frames_examined: 13 },
  ]) {
    execute.mockResolvedValueOnce([{ ...row, metadata: { ...row.metadata, ...counts } }]);
    expect(await run(getRegionExposures(request))).toEqual({ available: false, generation });
  }
});
