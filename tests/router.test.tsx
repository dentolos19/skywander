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

test("the opening address answers directly, and a link keeps its position", async () => {
  const { Route } = await import("../src/routes/index");
  const redirect = async (path: string) => {
    const root = createRootRoute();
    const index = createRoute({
      getParentRoute: () => root,
      path: "/",
      validateSearch: Route.options.validateSearch,
      search: Route.options.search,
      component: () => null,
    });
    const router = createRouter({
      routeTree: root.addChildren([index]),
      history: createMemoryHistory({ initialEntries: [path] }),
      isServer: true,
    });
    await router.load();
    const result = router._serverResult;
    return result?.type === "redirect" ? result.redirect.headers.get("Location") : null;
  };
  // A redirect would fix the camera before the browser could frame it for its window.
  expect(await redirect("/")).toBeNull();
  const link = new URLSearchParams((await redirect("/?ra=83&dec=-5&fov=2"))?.split("?")[1] ?? "ra=83&dec=-5&fov=2");
  expect(Object.fromEntries(link)).toEqual({ ra: "83", dec: "-5", fov: "2" });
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
