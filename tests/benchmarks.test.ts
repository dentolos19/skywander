import { expect, test } from "bun:test";

import { benchmarks, targetName } from "../src/lib/atlas/benchmarks";

test("names regions centered on a suggested target", () => {
  for (const target of benchmarks) expect(targetName({ ra: target.ra, dec: target.dec })).toBe(target.name);
  expect(targetName({ ra: benchmarks[0].ra + 0.01, dec: benchmarks[0].dec })).toBeUndefined();
});
