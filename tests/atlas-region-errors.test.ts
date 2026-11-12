import { expect, test } from "bun:test";

import { regionRequestError } from "../src/components/atlas-regions";

test("region quota errors show a local retry time while ordinary errors remain unchanged", () => {
  const error = "The hourly request limit has been reached.";
  const message = regionRequestError({ error, retry_at: "2026-11-09T12:00:00Z" });
  expect(message).toStartWith(`${error} Try again `);
  expect(message).toContain("2026");
  expect(message).not.toContain("2026-11-09T12:00:00Z");
  expect(regionRequestError({ error })).toBe(error);
  expect(regionRequestError({ error, retry_at: "invalid" })).toBe(error);
});
