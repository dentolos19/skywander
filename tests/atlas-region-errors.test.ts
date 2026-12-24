import { expect, test } from "bun:test";

import { regionInputProblem, regionSendError } from "../src/lib/atlas/region-guide";
import { regionRequestError } from "../src/lib/atlas/region-requests";

test("region quota errors show a local retry time while ordinary errors remain unchanged", () => {
  const error = "The hourly request limit has been reached.";
  const message = regionRequestError({ error, retry_at: "2026-11-09T12:00:00Z" });
  expect(message).toStartWith(`${error} Try again `);
  expect(message).toContain("2026");
  expect(message).not.toContain("2026-11-09T12:00:00Z");
  expect(regionRequestError({ error })).toBe(error);
  expect(regionRequestError({ error, retry_at: "invalid" })).toBe(error);
});

test("the region form names the one field to fix", () => {
  const good = { ra: "248.1675", dec: "66.755", width: "0.3", start: "2026-08-27", end: "2026-09-02" };
  expect(regionInputProblem(good)).toBeNull();
  expect(regionInputProblem({ ...good, ra: "" })).toBe("RA must be a number from 0 to 360 degrees.");
  expect(regionInputProblem({ ...good, dec: "95" })).toBe("Dec must be a number from −90 to 90 degrees.");
  expect(regionInputProblem({ ...good, width: "2" })).toBe("Region width must be from 0.05° to 1°.");
  expect(regionInputProblem({ ...good, end: "" })).toBe("Choose both a start date and an end date.");
  expect(regionInputProblem({ ...good, end: "2026-08-01" })).toBe("The end date must be on or after the start date.");
  expect(regionInputProblem({ ...good, end: "2026-09-30" })).toBe("The dates span 35 days; choose at most 31.");
});

test("sending failures say the visitor's choices were fine", () => {
  expect(regionSendError(new DOMException("timed out", "TimeoutError"))).toContain(
    "Nothing is wrong with your choices",
  );
  expect(regionSendError(new TypeError("Failed to fetch"))).toContain("could not be reached");
  expect(regionSendError(new Error("Invalid region request."))).toBeUndefined();
});
