import { expect, test } from "bun:test";

import { candidateAnchor, candidateAt, candidateTrack } from "../src/lib/atlas/candidate-layout";
import type { Candidate } from "../src/lib/atlas/candidates";

const candidate = (id: string, points: [number, number][]) =>
  ({
    id,
    ra: points[0][0],
    dec: points[0][1],
    evidence: {
      detections: points.map(([ra, dec], index) => ({ ra, dec, t: `2026-08-0${index + 1}T00:00:00Z` })),
      fit: {
        path: [
          { ra: -50, dec: -50, t: "2026-07-30T00:00:00Z" },
          ...points.map(([ra, dec], index) => ({ ra, dec, t: `2026-08-0${index + 1}T00:00:00Z` })),
          { ra: 500, dec: 500, t: "2026-08-20T00:00:00Z" },
        ],
      },
    },
  }) as unknown as Candidate;
// Sky degrees double as screen pixels here.
const project = (ra: number, dec: number): [number, number] => [ra, dec];
const a = candidate("a", [
  [10, 10],
  [60, 10],
  [110, 10],
]);
const b = candidate("b", [
  [10, 40],
  [60, 40],
  [110, 40],
]);

test("the track covers only the detected span, in time order", () => {
  expect(candidateTrack(a)).toEqual([
    [10, 10],
    [60, 10],
    [110, 10],
  ]);
  expect(candidateAnchor(a)).toEqual([60, 10]);
});

test("a click selects the nearest marker or trajectory within reach", () => {
  expect(candidateAt([a, b], project, 12, 14)).toBe("a");
  expect(candidateAt([a, b], project, 35, 44)).toBe("b");
  expect(candidateAt([a, b], project, 35, 25)).toBeUndefined();
  expect(candidateAt([a, b], project, 300, 300)).toBeUndefined();
});

test("points outside the projection are ignored", () => {
  expect(candidateAt([a], () => null, 10, 10)).toBeUndefined();
});
