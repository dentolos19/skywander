import { afterEach, expect, test } from "bun:test";

import { execute, end, run } from "./database";
const { getAtlasTrack, getAtlasTracks } = await import("../src/lib/atlas/catalog.server");
const {
  MAX_TRACK_FRAMES,
  differenceImage,
  elapsedLabel,
  medianBackground,
  parseTrackSearch,
  pathMotion,
  pixelToWorld,
  previewPoint,
  referenceFrame,
  sbdbUrl,
  separation,
  trackPaths,
  trackQuery,
  validFraction,
} = await import("../src/lib/atlas/track");

const id = (index) => `00000000-0000-5000-8000-${String(index).padStart(12, "0")}`;
const summary = {
  region: "amphitrite",
  name: "Asteroid 29 Amphitrite",
  freq: "0.75-1.15um",
  grid: "grid",
  count: 3,
  first_observed_at: "2026-08-06T03:00:00.000000Z",
  last_observed_at: "2026-08-08T03:00:00.000000Z",
  ra: 237.58,
  dec: -27.57,
  size_deg: 1,
};
const object = (x, { covered = true, name = "29 Amphitrite (A854 EB)", vmag = 10.9 } = {}) => ({
  name,
  ra: 237.58 + x / 600,
  dec: -27.57,
  x,
  y: 20,
  vmag,
  ra_rate_arcsec_h: -40.1,
  dec_rate_arcsec_h: null,
  covered,
});
const observed = (index) => new Date(Date.UTC(2026, 7, 5 + index, 3)).toISOString();
const row = (index, objects = [object(10 * index)]) => ({
  id: id(index),
  observedAt: observed(index),
  sourceId: `2026W32_2A_000${index}_1/D1`,
  processingVersion: "l2b-v27-2026-222",
  grid: "grid",
  previewKey: `sky/2026-08-0${index}/${id(index)}/0.75-1.15um/preview-hash.png`,
  sourceUrl: "https://irsa.ipac.caltech.edu/ibe/data/spherex/qr3/test.fits",
  metadata: {
    region: {
      id: "amphitrite",
      name: "Asteroid 29 Amphitrite",
      ra: 237.58,
      dec: -27.57,
      size_deg: 1,
      pixel_scale_arcsec: 6.2,
      order: 3,
    },
    image: {
      width: 60,
      height: 60,
      crpix: [30.5, 30.5],
      crval: [237.58, -27.57],
      cdelt: [-1 / 600, 1 / 600],
      projection: "TAN",
      origin: "lower",
    },
    wavelength_um: 0.95,
    bandwidth_um: 0.03,
    ra_range: [237.0, 238.1],
    dec_range: [-28.1, -27.0],
    quality: {
      registration_shift_pixels: [0.1, 0],
      registration_offset_pixels: 0.1,
      registration_reference: "accepted-coverage",
      reference_id: id(1),
      valid_fraction: 0.4,
    },
    display_scale: [1, 90],
    warnings: ["This exposure covers 40% of the region; uncovered sky is transparent."],
    known_objects: {
      source: "NASA/JPL Small-Body Identification API",
      observer: "spacecraft",
      predicted_at: observed(index).replace("Z", "+00:00"),
      vmag_limit: 19,
      objects,
    },
  },
});
afterEach(() => {
  execute.mockReset();
  end.mockClear();
});

test("track summaries list published moving-object groups and close the connection", async () => {
  execute.mockResolvedValueOnce([summary]);
  expect(await run(getAtlasTracks())).toEqual([summary]);
  expect(end).toHaveBeenCalledTimes(1);
  execute.mockResolvedValueOnce([{ ...summary, count: 0 }]);
  await expect(run(getAtlasTracks())).rejects.toThrow("invalid");
});

test("track returns every preferred frame in time order with predictions and evidence", async () => {
  execute.mockResolvedValueOnce([
    row(1),
    row(2),
    row(3, [object(30), object(5, { covered: false, name: "15688 (1981 UW23)", vmag: 17.4 })]),
  ]);
  const track = await run(getAtlasTrack({ region: "amphitrite" }, [summary]));
  expect(track.frames.map((frame) => frame.id)).toEqual([id(1), id(2), id(3)]);
  expect(track.frames[0].preview_url).toBe(`/api/sky/frames/${id(1)}`);
  expect(track.frames[0].observer).toBe("spacecraft");
  expect(track.frames[0].valid_fraction).toBe(0.4);
  expect(track.frames[0].registration_offset_pixels).toBe(0.1);
  expect(track.frames[2].known_objects).toHaveLength(2);
  expect(track.frames[2].quality_flags[0]).toContain("uncovered sky is transparent");
  expect(track.source).toBe("NASA/JPL Small-Body Identification API");
  expect(track.vmag_limit).toBe(19);
  expect(track.warnings).toEqual([]);
  expect(track).not.toHaveProperty("frames.0.previewKey");
  expect(JSON.stringify(track)).not.toContain("sky/2026");
});

test("track keeps the shared calibration and truncates oversized groups", async () => {
  const odd = row(2);
  odd.metadata.display_scale = [0, 50];
  execute.mockResolvedValueOnce([row(1), odd, row(3)]);
  const track = await run(getAtlasTrack({}, [summary]));
  expect(track.frames.map((frame) => frame.id)).toEqual([id(1), id(3)]);
  expect(track.warnings).toEqual(["1 frames use a different calibration and are hidden."]);
  execute.mockResolvedValueOnce(Array.from({ length: MAX_TRACK_FRAMES + 1 }, (_, index) => row(index + 1)));
  const large = await run(getAtlasTrack({}, [summary]));
  expect(large.frames).toHaveLength(MAX_TRACK_FRAMES);
  expect(large.warnings[0]).toContain(`first ${MAX_TRACK_FRAMES} frames`);
});

test("track rejects unknown groups, empty groups, and malformed predictions", async () => {
  await expect(run(getAtlasTrack({ region: "missing" }, [summary]))).rejects.toThrow("No moving-object frames");
  expect(execute).not.toHaveBeenCalled();
  execute.mockResolvedValueOnce([]);
  await expect(run(getAtlasTrack({}, [summary]))).rejects.toThrow("No moving-object frames");
  const malformed = row(1);
  malformed.metadata.known_objects.observer = "moon";
  execute.mockResolvedValueOnce([malformed]);
  await expect(run(getAtlasTrack({}, [summary]))).rejects.toThrow("invalid");
  const missing = row(1);
  delete missing.metadata.known_objects.objects[0].covered;
  execute.mockResolvedValueOnce([missing]);
  await expect(run(getAtlasTrack({}, [summary]))).rejects.toThrow("invalid");
});

test("predictions group into brightest-first paths with coverage counts and motion", async () => {
  execute.mockResolvedValueOnce([
    row(1, [object(10, { name: "15688 (1981 UW23)", vmag: 17.4 }), object(10)]),
    row(2, [object(20, { covered: false })]),
    row(3, [object(30)]),
  ]);
  const { frames } = await run(getAtlasTrack({}, [summary]));
  const [amphitrite, faint] = trackPaths(frames);
  expect(amphitrite.name).toBe("29 Amphitrite (A854 EB)");
  expect(amphitrite.covered).toBe(2);
  expect(amphitrite.points.map((point) => point.frame)).toEqual([0, 1, 2]);
  expect(faint.points).toHaveLength(1);
  expect(pathMotion(faint, frames)).toBeNull();
  const motion = pathMotion(amphitrite, frames);
  expect(motion.hours).toBe(48);
  expect(motion.arcmin).toBeCloseTo(separation(amphitrite.points[0], amphitrite.points[2]) * 60);
});

test("geometry helpers flip the preview origin and measure great-circle separation", () => {
  expect(previewPoint({ height: 60 }, { x: 0, y: 0 })).toEqual({ x: 0.5, y: 59.5 });
  expect(previewPoint({ height: 60 }, { x: 59, y: 59 })).toEqual({ x: 59.5, y: 0.5 });
  expect(separation({ ra: 359.9, dec: 0 }, { ra: 0.1, dec: 0 })).toBeCloseTo(0.2);
  expect(separation({ ra: 10, dec: 89.9 }, { ra: 190, dec: 89.9 })).toBeCloseTo(0.2);
  expect(elapsedLabel("2026-08-05T00:00:00Z", "2026-08-06T04:12:00Z")).toBe("1 d 4 h 12 min");
  expect(elapsedLabel("2026-08-05T00:00:00Z", "2026-08-05T00:00:00+00:00")).toBe("0 min");
});

test("JPL lookup links use numbers, provisional designations, or comet designations", () => {
  const query = (name) => decodeURIComponent(new URL(sbdbUrl(name)).hash.split("sstr=")[1]);
  expect(query("29 Amphitrite (A854 EB)")).toBe("29");
  expect(query("15688 (1981 UW23)")).toBe("15688");
  expect(query("(2000 OW5)")).toBe("2000 OW5");
  expect(query("C/2025 N1 (ATLAS)")).toBe("C/2025 N1");
  expect(query("29P/Schwassmann-Wachmann")).toBe("29P/Schwassmann-Wachmann");
  expect(sbdbUrl("29 Amphitrite (A854 EB)")).toStartWith("https://ssd.jpl.nasa.gov/tools/sbdb_lookup.html#/");
});

test("median background removes a passing object and keeps sparse pixels transparent", () => {
  // Pixels: a constant star, a moving object present only in frame 2, and sky observed by only two frames.
  const frame = (moving, sparse) =>
    new Uint8ClampedArray([200, 200, 200, 255, moving, moving, moving, 255, 40, 40, 40, sparse]);
  const frames = [frame(10, 255), frame(14, 0), frame(250, 255), frame(12, 0)];
  const median = medianBackground(frames);
  expect(Array.from(median.slice(0, 4))).toEqual([200, 200, 200, 255]);
  expect(median[4]).toBe(13);
  expect(median[11]).toBe(0);
  const changed = differenceImage(frames[2], median);
  expect(changed[0]).toBe(0);
  expect(changed[3]).toBe(255);
  expect(changed[4]).toBe(255);
  expect(Array.from(changed.slice(8))).toEqual([0, 0, 0, 0]);
  expect(differenceImage(frames[1], median)[4]).toBe(2);
  expect(differenceImage(frames[0], median)[4]).toBe(0);
});

test("track URLs validate regions and frame IDs and drop empty parameters", () => {
  const search = parseTrackSearch({ region: "amphitrite", freq: "", frame: id(1) });
  expect(search).toEqual({ region: "amphitrite", frame: id(1) });
  expect(parseTrackSearch({})).toEqual({});
  for (const input of [{ region: "../secret" }, { frame: "unsafe" }, { grid: "a/b" }, null])
    expect(() => parseTrackSearch(input)).toThrow();
});

test("output pixels convert to ICRS through the grid's TAN projection", () => {
  // A real 29 Amphitrite prediction whose pixel position the pipeline computed with astropy.
  const image = {
    width: 581,
    height: 581,
    crpix: [291, 291],
    crval: [237.58, -27.57],
    cdelt: [-0.0017222222222222222, 0.0017222222222222222],
    projection: "TAN",
    origin: "lower",
  };
  const world = pixelToWorld(image, 89.82, 310.59);
  expect(separation(world, { ra: 237.968792, dec: -27.534 }) * 3600).toBeLessThan(1);
  const center = pixelToWorld(image, 290, 290);
  expect(center.ra).toBeCloseTo(237.58, 9);
  expect(center.dec).toBeCloseTo(-27.57, 9);
  const wrapped = pixelToWorld({ ...image, crval: [0.01, 0] }, 300, 290);
  expect(wrapped.ra).toBeGreaterThan(359.9);
});

test("before/after references observed the patch while the object was elsewhere, nearest in time", () => {
  const current = { frame: 2, time: 1000 };
  const candidates = [
    { frame: 0, time: 0, valid: 1, distance: 200 },
    { frame: 1, time: 900, valid: 1, distance: 10 },
    { frame: 2, time: 1000, valid: 1, distance: 0 },
    { frame: 3, time: 1200, valid: 0.5, distance: null },
    { frame: 4, time: 1300, valid: 0.95, distance: null },
  ];
  expect(referenceFrame(candidates, current).frame).toBe(4);
  expect(referenceFrame(candidates.slice(0, 3), current).frame).toBe(0);
  expect(referenceFrame(candidates.slice(1, 4), current)).toBeUndefined();
  expect(validFraction(new Uint8ClampedArray([0, 0, 0, 255, 0, 0, 0, 0]))).toBe(0.5);
  expect(validFraction(new Uint8ClampedArray())).toBe(0);
});

test("track queries select one group for the page and the API", () => {
  expect(trackQuery(summary)).toBe("region=amphitrite&freq=0.75-1.15um&grid=grid");
  expect(parseTrackSearch(Object.fromEntries(new URLSearchParams(trackQuery(summary))))).toEqual({
    region: "amphitrite",
    freq: "0.75-1.15um",
    grid: "grid",
  });
});
