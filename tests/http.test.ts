import { expect, test } from "bun:test";

import { secureResponse } from "../src/lib/http.server";

test("adds the security headers and keeps a policy the route already set", async () => {
  const response = secureResponse(
    new Response("Missing", { status: 404, headers: { "Content-Security-Policy": "sandbox" } }),
  );
  expect(response.status).toBe(404);
  expect(await response.text()).toBe("Missing");
  expect(response.headers.get("Content-Security-Policy")).toBe("sandbox");
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(response.headers.get("Strict-Transport-Security")).toBe("max-age=31536000");
});

test("static assets send the same headers as the Worker", async () => {
  const [, block] = (await Bun.file("public/_headers").text()).split(/^\/\*\n/m);
  const headers = block
    .split("\n\n")[0]
    .split("\n")
    .map((line) => line.trim().split(/:\s(.*)/));
  expect(Object.fromEntries(headers.map(([name, value]) => [name.toLowerCase(), value]))).toEqual(
    Object.fromEntries(secureResponse(new Response()).headers),
  );
});
