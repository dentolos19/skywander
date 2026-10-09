import { createFileRoute, useRouter } from "@tanstack/react-router";

import { SkySelectionControls } from "#/components/sky/sky-selection";
import { SkyViewer } from "#/components/sky/sky-viewer";
import { Button } from "#/components/ui/button";
import { loadSkyManifest } from "#/lib/sky/manifest";
import { parseSelection } from "#/lib/sky/selection";
import type { SkySelection } from "#/lib/sky/types";

export const Route = createFileRoute("/")({
  validateSearch: parseSelection,
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => loadSkyManifest({ data: deps }),
  component: App,
  pendingComponent: () => (
    <main className="sky-empty" aria-live="polite">
      <p>Loading Observations…</p>
    </main>
  ),
});

function App() {
  const { manifest, error, groups, group, page } = Route.useLoaderData();
  const navigate = Route.useNavigate();
  const router = useRouter();
  const select = (selection: SkySelection) => {
    void navigate({ search: selection });
  };
  const controls = (
    <SkySelectionControls
      key={group?.grid || "empty"}
      groups={groups}
      group={group}
      page={page}
      manifest={manifest}
      onSelect={select}
    />
  );
  if (!manifest || !manifest.comparison.suitable)
    return (
      <main className="sky-empty">
        <p className="sky-brand">Space Tekong</p>
        <h1>Observations Unavailable</h1>
        {groups.length > 0 && controls}
        <p role="status">{error || "This observation pair is unsuitable for comparison."}</p>
        <Button onClick={() => void router.invalidate()}>Try Again</Button>
      </main>
    );
  return <SkyViewer key={manifest.frames.map((frame) => frame.id).join("/")} manifest={manifest} controls={controls} />;
}
