import { createFileRoute, stripSearchParams } from "@tanstack/react-router";

import { SkyViewer } from "#/components/sky-viewer";
import { homeHead } from "#/lib/seo";
import { parseMapSearch } from "#/lib/sky/map";

export const Route = createFileRoute("/")({
  validateSearch: parseMapSearch,
  // Defaults stay out of the address, so a visit without a link is answered at once instead of redirected.
  search: { middlewares: [stripSearchParams(parseMapSearch({}))] },
  component: App,
  head: homeHead,
});

function App() {
  return <SkyViewer initial={Route.useSearch()} />;
}
