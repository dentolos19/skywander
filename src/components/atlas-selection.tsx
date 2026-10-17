import { Effect } from "effect";
import { useEffect, useRef, useState } from "react";

import { Button } from "#/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu";
import { getJson } from "#/lib/atlas/client";
import { AtlasPage, type AtlasGroup, type AtlasSelection } from "#/lib/atlas/types";
import type { Manifest } from "#/lib/manifest";

export function AtlasSelectionControls({
  groups,
  group,
  page: initialPage,
  manifest,
  onSelect,
}: {
  groups: AtlasGroup[];
  group: AtlasGroup | null;
  page: AtlasPage;
  manifest: Manifest | null;
  onSelect: (selection: AtlasSelection) => void;
}) {
  const [page, setPage] = useState(initialPage);
  const [loading, setLoading] = useState(false);
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), []);
  const [error, setError] = useState<string | null>(null);
  const regions = groups.filter((entry, index) => groups.findIndex((other) => other.region === entry.region) === index);
  const wavelengths = groups.filter((entry) => entry.region === group?.region);
  const frames = manifest?.frames || [];
  const options = [...page.observations];
  for (const frame of frames) {
    if (!options.some((entry) => entry.id === frame.id))
      options.unshift({
        id: frame.id,
        observedAt: frame.obs_date,
        processingVersion: frame.release_version,
        wavelengthUm: frame.wavelength_um || 0,
      });
  }
  const dateLabel = (date: string) =>
    new Date(date).toLocaleString("en-US", { timeZone: "UTC", dateStyle: "medium", timeStyle: "medium" });
  const loadMore = () => {
    if (!group || !page.nextCursor || loading) return;
    setLoading(true);
    setError(null);
    const query = new URLSearchParams({
      region: group.region,
      freq: group.freq,
      grid: group.grid,
      cursor: page.nextCursor,
    });
    cancel.current = Effect.runCallback(
      Effect.gen(function* () {
        const next = yield* getJson(
          AtlasPage,
          `/api/sky/observations?${query}`,
          "Could not load more observations. Try again.",
        );
        setPage((current) => ({
          observations: [
            ...current.observations,
            ...next.observations.filter((entry) => !current.observations.some((existing) => existing.id === entry.id)),
          ],
          nextCursor: next.nextCursor,
        }));
      }).pipe(
        Effect.catch((error) => Effect.sync(() => setError(error.message))),
        Effect.ensuring(Effect.sync(() => setLoading(false))),
      ),
    );
  };
  return (
    <div className="dark text-foreground flex max-w-full flex-wrap gap-1" aria-label="Atlas Dataset Selection">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" aria-label="Select region">
            {group?.name || "Region"}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="dark max-h-80 w-64">
          {regions.map((entry) => (
            <DropdownMenuItem key={entry.region} onSelect={() => onSelect({ region: entry.region })}>
              {entry.name}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" aria-label="Select wavelength">
            {group?.freq || "Wavelength"}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="dark max-h-80 w-64">
          {wavelengths.map((entry) => (
            <DropdownMenuItem
              key={entry.grid}
              onSelect={() => onSelect({ region: entry.region, freq: entry.freq, grid: entry.grid })}
            >
              {entry.freq} · {entry.count} {entry.count === 1 ? "observation" : "observations"}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {frames.map((frame, index) => (
        <DropdownMenu key={index}>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" aria-label={`Select observation ${index + 1}`}>
              {" "}
              {index + 1}: {new Date(frame.obs_date).toLocaleDateString("en-US", { timeZone: "UTC" })}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="dark max-h-80 w-80">
            {options.map((entry) => (
              <DropdownMenuItem
                key={entry.id}
                disabled={entry.id === frames[1 - index].id || entry.observedAt === frames[1 - index].obs_date}
                onSelect={() =>
                  onSelect({
                    region: group?.region,
                    freq: group?.freq,
                    grid: group?.grid,
                    frameA: index === 0 ? entry.id : frames[0].id,
                    frameB: index === 1 ? entry.id : frames[1].id,
                  })
                }
              >
                {dateLabel(entry.observedAt)} UTC
              </DropdownMenuItem>
            ))}
            {page.nextCursor && (
              <DropdownMenuItem
                disabled={loading}
                onSelect={(event) => {
                  event.preventDefault();
                  void loadMore();
                }}
              >
                {loading ? "Loading…" : "Load More Observations"}
              </DropdownMenuItem>
            )}
            {error && (
              <p role="alert" className="p-2 text-sm">
                {error}
              </p>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ))}
    </div>
  );
}
