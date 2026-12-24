import { expect, test } from "bun:test";

import { Route } from "../src/routes/index";

test("a link with unknown parameters still opens the rest of its view", () => {
  const validateSearch = Route.options.validateSearch;
  if (typeof validateSearch !== "function") throw new Error("Map search validator is unavailable.");
  const view = { request: "00000000-0000-5000-8000-000000000002", mode: "spherex", ra: 12, dec: -20, fov: 42 };
  const search = validateSearch({ ...view, frameA: "00000000-0000-5000-8000-000000000001" });
  expect(search).toMatchObject(view);
  expect(search).not.toHaveProperty("frameA");
});
