import { createFileRoute, useRouter } from "@tanstack/react-router";

import { SkyViewer } from "#/components/sky/sky-viewer";
import { Button } from "#/components/ui/button";
import { loadSkyManifest } from "#/lib/sky/manifest";

export const Route = createFileRoute("/")({
  loader: () => loadSkyManifest(),
  component: App,
  pendingComponent: () => (
    <main className="sky-empty" aria-live="polite">
      <p>Loading Observations…</p>
    </main>
  ),
});

function App() {
  const { manifest, error } = Route.useLoaderData();
  const router = useRouter();
  if (!manifest || !manifest.comparison.suitable) {
    return (
      <main className="sky-empty">
        <p className="sky-brand">Space Tekong</p>
        <h1>Observations Unavailable</h1>
        <p role="status">
          {error || manifest?.comparison.rejection_reason || "This observation pair is unsuitable for comparison."}
        </p>
        <Button onClick={() => void router.invalidate()}>Try Again</Button>
      </main>
    );
  }
  return <SkyViewer key={manifest.frames.map((frame) => frame.id + frame.obs_date).join("/")} manifest={manifest} />;
}
