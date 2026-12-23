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

async function render(path: string) {
  const root = createRootRoute();
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: "/", validateSearch: parseMapSearch }),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
    defaultErrorComponent: ErrorPage,
    defaultNotFoundComponent: NotFound,
    isServer: true,
  });
  await router.load();
  return renderToString(<RouterProvider router={router} />);
}

test("a malformed view link shows a recoverable error without its cause", async () => {
  const html = await render("/?ra=abc");
  expect(html).toContain("Try Again");
  expect(html).toContain('href="/"');
  expect(html).not.toContain("finite number");
});

test("an unknown page links home", async () => {
  const html = await render("/missing");
  expect(html).toContain("Page Not Found");
  expect(html).toContain('href="/"');
});
