import { expect, test } from "bun:test";

import { spectrumEndExclusive } from "../src/components/atlas-spectrum";

test("spectrum dates include the selected last UTC day", () => {
  expect(spectrumEndExclusive("2026-07-23")).toBe("2026-07-24");
  expect(spectrumEndExclusive("2026-12-31")).toBe("2027-01-01");
  expect(spectrumEndExclusive("2028-02-28")).toBe("2028-02-29");
});
