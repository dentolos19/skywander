import { createFileRoute } from "@tanstack/react-router";

import { AtlasMap } from "#/components/atlas-map";
import { parseMapSearch } from "#/lib/atlas/map";

export const Route = createFileRoute("/")({
  validateSearch: parseMapSearch,
  component: App,
});

function App() {
  return <AtlasMap initial={Route.useSearch()} />;
}
