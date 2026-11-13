import { createFileRoute } from "@tanstack/react-router";

import { SkyViewer } from "#/components/sky-viewer";
import { parseMapSearch } from "#/lib/sky/map";

export const Route = createFileRoute("/")({
  validateSearch: parseMapSearch,
  component: App,
});

function App() {
  return <SkyViewer initial={Route.useSearch()} />;
}
