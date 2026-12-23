import { expect, test } from "bun:test";

import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { renderToString } from "react-dom/server";

import ErrorPage from "../src/components/error";
import NotFound from "../src/components/not-found";
import { parseMapSearch } from "../src/lib/sky/map";

async function render(path: string): Promise<string> {
  const root = createRootRoute();
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({
        getParentRoute: () => root,
        path: "/",
        validateSearch: parseMapSearch,
        component: () => <p>Sky Viewer</p>,
      }),
      createRoute({
        getParentRoute: () => root,
        path: "/broken",
        loader: () => {
          throw new Error("private cause");
        },
      }),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
    defaultErrorComponent: ErrorPage,
    defaultNotFoundComponent: NotFound,
    isServer: true,
  });
  await router.load();
  // The server first redirects a link to its complete form, as a browser would follow.
  const result = router._serverResult;
  if (result?.type === "redirect") return render(result.redirect.headers.get("Location") ?? "/missing");
  return renderToString(<RouterProvider router={router} />);
}

test("a malformed view link still opens the sky", async () => {
  for (const search of ["ra=abc", "mode=nope", "request=..%2Fprivate"]) {
    const html = await render(`/?${search}`);
    expect(html).toContain("Sky Viewer");
    expect(html).not.toContain("Try Again");
  }
});

test("a failed page shows a recoverable error without its cause", async () => {
  const html = await render("/broken");
  expect(html).toContain("Try Again");
  expect(html).toContain('href="/"');
  expect(html).not.toContain("private cause");
});

test("an unknown page links home", async () => {
  const html = await render("/missing");
  expect(html).toContain("Page Not Found");
  expect(html).toContain('href="/"');
});
