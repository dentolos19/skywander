import { createFileRoute, stripSearchParams } from "@tanstack/react-router";

import { SkyViewer } from "#/components/sky-viewer";
import { parseMapSearch } from "#/lib/sky/map";

export const Route = createFileRoute("/")({
  validateSearch: parseMapSearch,
  // Defaults stay out of the address, so a visit without a link is answered at once instead of redirected.
  search: { middlewares: [stripSearchParams(parseMapSearch({}))] },
  component: App,
});

function App() {
  return <SkyViewer initial={Route.useSearch()} />;
}
