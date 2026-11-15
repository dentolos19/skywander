import { describe, expect, test } from "bun:test";

import { Effect, Exit } from "effect";

import {
  bestBand,
  contaminationSummary,
  describeFlags,
  isCacheableSpectrum,
  matchedPoints,
  mJy,
  plotPoints,
  plotTime,
  SPECTRUM_ENGINE,
  spectrumCounts,
  spectrumEmptyMessage,
  spectrumErrorMessage,
  type SpectrumPoint,
} from "../src/lib/atlas/spectrum";
import { localSpectrumUrl, normalizeSpectrumQuery, readSpectrumReply } from "../src/lib/atlas/spectrum.server";

const point = (wavelength_um: number, flux_jy: number, error_jy: number): SpectrumPoint => ({
  wavelength_um,
  bandwidth_um: 0.01,
  flux_jy,
  error_jy,
  snr: flux_jy / error_jy,
  chi2: 1,
  pixels: 441,
  flags_near: [],
  flags_at_source: [],
  detector: "SPHEREx-D1",
  observed_at: "2026-07-10T00:00:00+00:00",
});

const failure = <A, E>(effect: Effect.Effect<A, E>) => {
  const exit = Effect.runSyncExit(effect);
  return Exit.isFailure(exit) ? exit.cause : undefined;
};

describe("spectrum query", () => {
  test("the optional Python server is used only when a valid development port is configured", () => {
    expect(localSpectrumUrl(true, undefined)).toBeUndefined();
    expect(localSpectrumUrl(true, "8765")).toBe("http://127.0.0.1:8765/spectrum");
    expect(localSpectrumUrl(false, "8765")).toBeUndefined();
    for (const port of ["0", "65536", "8765/example", "not-a-port"]) {
      expect(localSpectrumUrl(true, port)).toBeUndefined();
    }
  });

  test("rounds the position so near-identical clicks share one cached result", () => {
    const query = Effect.runSync(
      normalizeSpectrumQuery({ ra: "248.16750012", dec: "66.755049", start: "2026-07-01", end: "2026-08-01" }),
    );
    expect(query).toBe("ra=248.1675&dec=66.7550&start=2026-07-01&end=2026-08-01");
  });

  test("rejects bad positions, dates and spans over 125 days", () => {
    const bad: Record<string, string>[] = [
      { ra: "400", dec: "0", start: "2026-07-01", end: "2026-08-01" },
      { ra: "10", dec: "95", start: "2026-07-01", end: "2026-08-01" },
      { ra: "10", dec: "0", start: "July 1", end: "2026-08-01" },
      { ra: "10", dec: "0", start: "2026-02-30", end: "2026-03-03" },
      { ra: "10", dec: "0", start: "0000-01-01", end: "0000-01-02" },
      { ra: "10", dec: "0", start: "2026-02-01", end: "2026-02-30" },
      { ra: "10", dec: "0", start: "2026-08-01", end: "2026-07-01" },
      { ra: "10", dec: "0", start: "2026-01-01", end: "2026-12-01" },
      { ra: "10" },
    ];
    for (const params of bad) expect(failure(normalizeSpectrumQuery(params))).toBeDefined();
    expect(
      Effect.runSync(normalizeSpectrumQuery({ ra: "10", dec: "0", start: "2024-02-29", end: "2024-03-01" })),
    ).toContain("start=2024-02-29&end=2024-03-01");
  });
});

describe("spectrum reply", () => {
  test("decodes a good reply", () => {
    const body = JSON.stringify({ engine: SPECTRUM_ENGINE, covering: 1, points: [point(1, 0.2, 0.02)] });
    expect(Effect.runSync(readSpectrumReply({ status: 200, body })).points).toHaveLength(1);
  });

  test("refuses a reply from a container running another measurement version", () => {
    const old = JSON.stringify({ covering: 1, points: [point(1, 0.2, 0.02)] });
    const wrong = JSON.stringify({ engine: SPECTRUM_ENGINE - 1, covering: 1, points: [] });
    for (const body of [old, wrong]) {
      const cause = failure(readSpectrumReply({ status: 200, body }));
      expect(JSON.stringify(cause)).toContain("updating");
      expect(JSON.stringify(cause)).toContain("503");
    }
  });

  test("turns container errors into plain messages and keeps busy as 429", () => {
    const busy = failure(readSpectrumReply({ status: 429, body: JSON.stringify({ error: "Spectra are busy" }) }));
    expect(JSON.stringify(busy)).toContain("Spectra are busy");
    expect(JSON.stringify(busy)).toContain("429");
    expect(JSON.stringify(failure(readSpectrumReply({ status: 200, body: "not json" })))).toContain("502");
    expect(JSON.stringify(failure(readSpectrumReply({ status: 500, body: "" })))).toContain("could not be read");
  });

  test("keeps outages retryable and hides raw server errors and HTML", () => {
    for (const [status, body] of [
      [503, "<html>private proxy address</html>"],
      [502, JSON.stringify({ error: "private database password" })],
    ] as const) {
      const result = JSON.stringify(failure(readSpectrumReply({ status, body })));
      expect(result).toContain(String(status));
      expect(result).toContain("retry_after_seconds");
      expect(result).toContain("minute");
      expect(result).not.toContain("private");
      expect(result).not.toContain("<html>");
    }
  });
});

describe("spectrum panel text", () => {
  // R Draconis, July 2026: 47 exposures cover the star, 46 put it on saturated pixels, 1 at the detector edge.
  const draconis = { covering: 47, points: [], masked: 46, edge: 1, failed: 0 };

  test("counts every reason against the covering exposures", () => {
    expect(spectrumCounts(draconis)).toBe(
      "0 usable of 47 exposures (46 on saturated or masked pixels) (1 at the detector edge)",
    );
    expect(spectrumCounts({ covering: 10, points: [point(1, 0.2, 0.02)], masked: 2, failed: 3 })).toBe(
      "1 usable of 10 exposures (2 on saturated or masked pixels) (3 could not be read)",
    );
    expect(spectrumCounts({ covering: 4, points: [] })).toBe("0 usable of 4 exposures");
  });

  test("the empty message uses the same covering count as the header", () => {
    expect(spectrumEmptyMessage(draconis)).toBe(
      "47 exposures cover this position, but the source's light falls on saturated or masked pixels in 46 of them (1 has the position at the detector edge), so no brightness could be measured. Very bright stars saturate the detector; try a fainter star nearby.",
    );
    expect(spectrumEmptyMessage({ covering: 5, points: [], masked: 5 })).toContain("in all of them");
    expect(spectrumEmptyMessage({ covering: 3, points: [], failed: 3, first_error: "OSError: x" })).toContain(
      "none could be read from NASA's archive right now (OSError: x). This is not caused by your choice.",
    );
    expect(spectrumEmptyMessage({ covering: 3, points: [], edge: 2, failed: 1 })).toContain(
      "1 could not be read and 2 are at the detector edge",
    );
    expect(spectrumEmptyMessage({ covering: 2, points: [], edge: 2 })).toContain("edge of the detector in all of them");
    expect(spectrumEmptyMessage({ covering: 0, points: [] })).toBe(
      "No exposures cover this position for these dates. Try a wider date range or another position.",
    );
  });

  test("each failure says what happened, whether the visitor caused it, and what to do", () => {
    expect(spectrumErrorMessage(429)).toContain("busy");
    expect(spectrumErrorMessage(429)).toContain("Nothing is wrong with your choice");
    expect(spectrumErrorMessage(429)).toContain("press Plot again");
    expect(spectrumErrorMessage(503)).toContain("temporarily unavailable");
    expect(spectrumErrorMessage(503, "All processing containers are busy. Wait a minute.")).toBe(
      "All processing containers are busy. Wait a minute.",
    );
    expect(spectrumErrorMessage(400, "The date range must be 1 to 125 days long, with the end after the start.")).toBe(
      "The date range must be 1 to 125 days long, with the end after the start. Change the dates or choose another region with Change, then press Plot again.",
    );
    expect(spectrumErrorMessage(502, "OSError: x")).toContain("(OSError: x). This is not caused by your choice.");
    expect(spectrumErrorMessage("timeout")).toContain("took too long");
    expect(spectrumErrorMessage("network")).toContain("Check your connection");
  });

  test("spectra with unreadable exposures are not cached", () => {
    expect(isCacheableSpectrum(draconis)).toBe(true);
    expect(isCacheableSpectrum({ covering: 0, points: [] })).toBe(true);
    expect(isCacheableSpectrum({ covering: 1, points: [point(1, 0.2, 0.02)], index_complete: false })).toBe(false);
    expect(isCacheableSpectrum({ covering: 3, points: [], masked: 1, failed: 2 })).toBe(false);
    expect(isCacheableSpectrum({ covering: 3, points: [point(1, 0.2, 0.02)], failed: 2 })).toBe(false);
  });
});

describe("spectrum plot", () => {
  test("covers the error bars and starts at zero", () => {
    const shape = plotPoints([point(1, 0.2, 0.05), point(3, 0.1, 0.02)], 320, 160);
    expect(shape.x).toEqual([1, 3]);
    expect(shape.y[0]).toBe(0);
    expect(shape.y[1]).toBeCloseTo(mJy(0.25));
    const [first, second] = shape.marks;
    expect(first?.cx).toBe(0);
    expect(second?.cx).toBe(320);
    expect(first!.top).toBeCloseTo(0);
    expect(first!.top).toBeLessThan(first!.cy);
    expect(first!.cy).toBeLessThan(first!.bottom);
  });

  test("handles no points", () => {
    expect(plotPoints([], 320, 160).marks).toEqual([]);
  });
});

describe("brightness over time", () => {
  test("matches nearby passbands on the same detector and orders measured dates", () => {
    const first = { ...point(1, 0.2, 0.05), observed_at: "2026-07-10T12:00:00Z", release: "dr1" as const };
    const later = { ...point(1.004, 0.3, 0.04), observed_at: "2026-07-12T00:00:00Z", release: "qr3" as const };
    const otherBand = { ...point(1.02, 0.4, 0.01), observed_at: "2026-07-13T00:00:00Z" };
    const otherDetector = { ...later, detector: "SPHEREx-D2" };
    const badDate = { ...later, observed_at: "invalid" };
    const points = [otherBand, later, otherDetector, badDate, first];
    expect(matchedPoints(points, first)).toEqual([later, first]);
    expect(bestBand(points)).toBe(1);
    const result = plotTime(matchedPoints(points, first), 320, 160);
    expect(result.marks.map(({ point }) => point.observed_at)).toEqual([first.observed_at, later.observed_at]);
    expect(result.marks[0]!.cx).toBe(0);
    expect(result.marks[1]!.cx).toBe(320);
    expect(result.marks[0]!.top).toBeLessThan(result.marks[0]!.cy);
    expect(result.marks[0]!.bottom).toBeGreaterThan(result.marks[0]!.cy);
    expect(result.y[1]).toBeCloseTo(mJy(0.34));
  });

  test("does not fabricate dates or include points without positive bandwidth", () => {
    const one = point(1, 0.2, 0.02);
    expect(matchedPoints([one, { ...one, bandwidth_um: 0 }], one)).toEqual([one]);
    const result = plotTime([one], 320, 160);
    expect(result.x[0]).toBe(result.x[1]);
    expect(result.marks).toHaveLength(1);
    expect(plotTime([{ ...one, observed_at: "bad date" }], 320, 160).marks).toEqual([]);
  });
});

describe("contamination flags", () => {
  test("summarises exposures flagged at the source", () => {
    const flagged = { ...point(1, 0.2, 0.02), flags_at_source: ["BLOOM"], flags_near: ["BLOOM", "HALO"] };
    const summary = contaminationSummary([flagged, point(2, 0.2, 0.02), { ...flagged, flags_at_source: ["HALO"] }]);
    expect(summary).toEqual({ flagged: 2, total: 3, names: ["BLOOM", "HALO"] });
    expect(contaminationSummary([point(1, 0.2, 0.02)]).flagged).toBe(0);
  });

  test("explains known flags and passes unknown ones through", () => {
    expect(describeFlags(["BLOOM"])[0]).toContain("saturated");
    expect(describeFlags(["NEWFLAG"])).toEqual(["NEWFLAG: NEWFLAG"]);
  });
});
