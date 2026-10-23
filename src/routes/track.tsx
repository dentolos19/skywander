import { createFileRoute, useRouter } from "@tanstack/react-router";

import { AtlasTrackViewer } from "#/components/atlas-track-viewer";
import { Button } from "#/components/ui/button";
import { loadAtlasTrack } from "#/lib/atlas/manifest";
import { parseTrackSearch, trackQuery } from "#/lib/atlas/track";

export const Route = createFileRoute("/track")({
  validateSearch: parseTrackSearch,
  loaderDeps: ({ search }) => ({ region: search.region, freq: search.freq, grid: search.grid }),
  loader: ({ deps }) => loadAtlasTrack({ data: deps }),
  component: TrackPage,
  pendingComponent: () => (
    <main className="atlas-empty" aria-live="polite">
      <p>Loading Moving-Object Frames…</p>
    </main>
  ),
});

function TrackPage() {
  const { track, error, tracks } = Route.useLoaderData();
  const search = Route.useSearch();
  const router = useRouter();
  if (!track)
    return (
      <main className="atlas-empty">
        <p className="atlas-brand">Space Tekong</p>
        <h1>Moving-Object Frames Unavailable</h1>
        <p role="status">{error || "No moving-object frames have been published yet."}</p>
        {tracks.length > 0 && (
          <ul>
            {tracks.map((entry) => (
              <li key={entry.grid}>
                <a className="underline underline-offset-4" href={`/track?${trackQuery(entry)}`}>
                  {entry.name}
                </a>
              </li>
            ))}
          </ul>
        )}
        <div className="flex gap-2">
          <Button onClick={() => void router.invalidate()}>Try Again</Button>
          <Button variant="outline" asChild>
            <a href="/?mode=spherex">Atlas Map</a>
          </Button>
        </div>
      </main>
    );
  return (
    <AtlasTrackViewer
      key={`${track.grid}/${track.frames.map((frame) => frame.id).join("/")}`}
      track={track}
      tracks={tracks}
      initialFrame={search.frame}
    />
  );
}
