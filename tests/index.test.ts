import { expect, test } from "bun:test";

import { Route } from "../src/routes/index";

test("legacy frame links open the map with the remaining search state", () => {
  const frame = "00000000-0000-5000-8000-000000000001";
  const request = "00000000-0000-5000-8000-000000000002";
  const frames = [{ frameA: frame }, { frameB: frame }, { frameA: "invalid", frameB: "invalid" }];
  const validateSearch = Route.options.validateSearch;
  if (typeof validateSearch !== "function") throw new Error("Map search validator is unavailable.");

  for (const selection of frames) {
    const search = validateSearch({
      ...selection,
      request,
      mode: "spherex",
      ra: 12,
      dec: -20,
      fov: 42,
    });
    expect(search).toMatchObject({ request, mode: "spherex", ra: 12, dec: -20, fov: 42 });
    expect(search).not.toHaveProperty("frameA");
    expect(search).not.toHaveProperty("frameB");
  }
});
