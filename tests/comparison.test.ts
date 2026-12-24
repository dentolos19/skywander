import { afterEach, expect, test } from "bun:test";

import { comparisonDates } from "../src/lib/atlas/comparison";
import { execute, run } from "./helpers/database";

const { getComparisons } = await import("../src/lib/atlas/comparison.server");
const request = "abcdef00-0000-5000-8000-000000000001";
const snapshot = "abcdef00-0000-5000-8000-000000000002";
const candidate = {
  id: snapshot,
  request_id: request,
  freq: "0.910um",
  cutoff_at: "2025-08-05T12:00:00Z",
  coverage: 0.5,
  start_date: "2025-08-01",
  end_date: "2025-08-07",
  collection: "spherex_dr1_qr3",
  private_key: "must-not-be-exposed",
};

afterEach(() => execute.mockReset());

test("comparison rejects malformed addresses and snapshots outside the selected request", async () => {
  await expect(run(getComparisons("invalid", snapshot))).rejects.toThrow("Invalid comparison address.");
  await expect(run(getComparisons(request, null))).rejects.toThrow("Invalid comparison address.");
  await expect(run(getComparisons(request, snapshot, "../other"))).rejects.toThrow("Invalid comparison address.");
  expect(execute).not.toHaveBeenCalled();
  execute.mockResolvedValueOnce([]);
  await expect(run(getComparisons(request, snapshot))).rejects.toThrow("does not belong");
});

test("comparison metadata is bounded and excludes unrelated fields", async () => {
  execute.mockResolvedValueOnce([{ id: snapshot }]);
  execute.mockResolvedValueOnce(Array.from({ length: 101 }, () => candidate));
  const result = await run(getComparisons(request, snapshot));
  expect(result.snapshots).toHaveLength(100);
  expect(result.truncated).toBe(true);
  expect(result.snapshots[0]).not.toHaveProperty("private_key");
  expect(result.snapshots[0].request_id).toBe(request);
  expect(result.requested).toBeNull();
});

test("only the explicitly requested compatible date is added to the current catalog", () => {
  const first = { ...candidate, id: "abcdef00-0000-5000-8000-000000000003" };
  expect(comparisonDates([first], snapshot, candidate).map((row) => row.id)).toEqual([first.id, snapshot]);
  expect(comparisonDates([first], first.id, candidate).map((row) => row.id)).toEqual([first.id]);
  expect(comparisonDates([candidate], snapshot, candidate)).toHaveLength(1);
  expect(comparisonDates([first], undefined, candidate).map((row) => row.id)).toEqual([first.id]);
});
