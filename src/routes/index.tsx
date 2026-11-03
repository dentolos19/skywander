import { createFileRoute, useRouter } from "@tanstack/react-router";
import { Effect } from "effect";
import { useEffect, useRef, useState } from "react";

import { AtlasMap } from "#/components/atlas-map";
import { AtlasSelectionControls } from "#/components/atlas-selection";
import { AtlasViewer } from "#/components/atlas-viewer";
import { Button } from "#/components/ui/button";
import { loadAtlasManifest } from "#/lib/atlas/manifest";
import { INITIAL_CAMERA, LABEL_KINDS, parseMapSearch } from "#/lib/atlas/map";
import type { AtlasSelection } from "#/lib/atlas/types";

export const Route = createFileRoute("/")({
  validateSearch: parseMapSearch,
  loaderDeps: ({ search }) =>
    search.frameA
      ? { region: search.region, freq: search.freq, grid: search.grid, frameA: search.frameA, frameB: search.frameB }
      : {},
  loader: ({ deps }) => (deps.frameA ? loadAtlasManifest({ data: deps }) : null),
  component: App,
  pendingComponent: () => (
    <main className="atlas-empty" aria-live="polite">
      <p>Loading Observations…</p>
    </main>
  ),
});

function App() {
  const search = Route.useSearch();
  return search.frameA ? <LegacyViewer /> : <AtlasMap initial={search} />;
}

function LegacyViewer() {
  const result = Route.useLoaderData();
  const navigate = Route.useNavigate();
  const router = useRouter();
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), []);
  if (!result) return null;
  const { manifest, error, groups, group, page } = result;
  const select = (selection: AtlasSelection) => {
    cancel.current?.();
    setSelectionError(null);
    cancel.current = Effect.runCallback(
      Effect.gen(function* () {
        if (!selection.frameA) {
          const next = yield* Effect.tryPromise(() => loadAtlasManifest({ data: selection }));
          if (!next.manifest) {
            setSelectionError(next.error || "This observation group is unavailable.");
            return;
          }
          selection = { ...selection, frameA: next.manifest.frames[0].id, frameB: next.manifest.frames[1].id };
        }
        yield* Effect.tryPromise(() =>
          navigate({
            search: {
              ...INITIAL_CAMERA,
              comparison: undefined,
              labels: [...LABEL_KINDS],
              mode: "spherex",
              projection: "AIT",
              ...selection,
            },
          }),
        );
      }).pipe(
        Effect.catch(() =>
          Effect.sync(() => setSelectionError("Could not load this observation group. Please try again.")),
        ),
      ),
    );
  };
  const controls = (
    <>
      <AtlasSelectionControls
        key={group?.grid || "empty"}
        groups={groups}
        group={group}
        page={page}
        manifest={manifest}
        onSelect={select}
      />
      {selectionError && (
        <p className="text-xs text-red-300" role="status">
          {selectionError}
        </p>
      )}
    </>
  );
  if (!manifest || !manifest.comparison.suitable)
    return (
      <main className="atlas-empty">
        <p className="atlas-brand">Space Tekong</p>
        <h1>Observations Unavailable</h1>
        {groups.length > 0 && controls}
        <p role="status">{error || "This observation pair is unsuitable for comparison."}</p>
        <Button onClick={() => void router.invalidate()}>Try Again</Button>
      </main>
    );
  return (
    <AtlasViewer key={manifest.frames.map((frame) => frame.id).join("/")} manifest={manifest} controls={controls} />
  );
}
