import { ChevronRightIcon, OrbitIcon, XIcon } from "lucide-react";

import { regionDates } from "#/components/atlas-region-directory";
import { ObjectPreview } from "#/components/sky-library";
import { Button } from "#/components/ui/button";
import { Skeleton } from "#/components/ui/skeleton";
import { targetName } from "#/lib/atlas/benchmarks";
import { type CachedRegion, readyRegions } from "#/lib/atlas/regions";
import { SKY_HIGHLIGHTS } from "#/lib/sky/library";
import type { SkyObject } from "#/lib/sky/objects";
import type { WalkthroughMode } from "#/lib/sky/walkthrough";

/** Greets a new visitor without covering the sky: what is on screen, where to go next, and an optional walkthrough. */
export function SkyGuide({
  atOpening,
  mode,
  onClose,
  onNewRegion,
  onOpenRegion,
  onSelect,
  onWalkthrough,
  onWholeSky,
  regions,
  regionsBusy,
}: {
  /** The view still shows Orion, so the card can explain it. */
  atOpening: boolean;
  mode: WalkthroughMode;
  onClose: () => void;
  onNewRegion: () => void;
  onOpenRegion: (region: CachedRegion) => void;
  onSelect: (object: SkyObject) => void;
  onWalkthrough: () => void;
  onWholeSky: () => void;
  regions: readonly CachedRegion[];
  regionsBusy: boolean;
}) {
  const places = SKY_HIGHLIGHTS.filter(({ name }) => !atOpening || !name.startsWith("Orion")).slice(0, 3);
  const ready = readyRegions(regions);
  return (
    <aside className="sky-guide" aria-label="Getting Started">
      <div className="flex items-start justify-between gap-4">
        <h2 className="text-lg leading-6 font-medium tracking-tight">
          {mode === "spherex" ? "Explore the Infrared Sky" : atOpening ? "This Is Orion" : "Where to Next?"}
        </h2>
        <Button
          variant="ghost"
          size="icon-sm"
          className="-mt-0.5 -mr-1"
          aria-label="Dismiss Getting Started"
          onClick={onClose}
        >
          <XIcon />
        </Button>
      </div>
      <p className="mt-1 text-sm leading-5 text-muted-foreground">
        {mode === "spherex"
          ? ready.length || regionsBusy
            ? "NASA’s SPHEREx telescope maps the sky in infrared. These regions are ready to open."
            : "NASA’s SPHEREx telescope maps the sky in infrared. Choose a region to load its images."
          : atOpening
            ? "Three stars make the Belt. New stars are forming in the nebula below it."
            : "Zoom in for more names, or fly to one of these."}
      </p>
      {mode === "explore" && (
        <ul className="sky-guide-places">
          {places.map((place) => (
            <li key={place.name}>
              <button
                type="button"
                aria-label={`Fly to ${place.name.split(" · ")[0]}`}
                className="block w-full overflow-hidden rounded-lg border bg-card text-left transition-colors outline-none hover:border-ring focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => onSelect(place)}
              >
                <ObjectPreview object={place} />
                <span className="block truncate px-2 py-1.5 text-xs font-medium">
                  {place.name.split(" · ")[0].replace(/ (Galaxy|Nebula)$/, "")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {mode === "spherex" && (ready.length > 0 || regionsBusy) && (
        <ul className="sky-guide-regions" aria-label="Regions Ready to Open" aria-busy={!ready.length}>
          {ready.length
            ? ready.map((region) => {
                const { parameters, snapshots } = region;
                const name =
                  targetName(parameters) ?? `RA ${parameters.ra.toFixed(1)}°, Dec ${parameters.dec.toFixed(1)}°`;
                return (
                  <li key={region.request_id}>
                    <button
                      type="button"
                      className="flex min-h-13 w-full items-center gap-3 px-3 py-2 text-left transition-colors outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                      onClick={() => onOpenRegion(region)}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm leading-5 font-medium">{name}</span>
                        <span className="block text-xs leading-4 text-muted-foreground">
                          {snapshots.length} {snapshots.length === 1 ? "date" : "dates"} · {regionDates(parameters)}
                        </span>
                      </span>
                      <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    </button>
                  </li>
                );
              })
            : [0, 1, 2].map((row) => (
                <li key={row} aria-hidden="true" className="flex min-h-13 flex-col justify-center gap-2 px-3">
                  <Skeleton className="h-3.5 w-2/5" />
                  <Skeleton className="h-3 w-3/5" />
                </li>
              ))}
        </ul>
      )}
      <div className="mt-3 flex gap-2">
        <Button className="min-h-10 flex-1" onClick={onWalkthrough}>
          Show Me Around
        </Button>
        {mode === "spherex" && (
          <Button className="min-h-10" variant="outline" onClick={onNewRegion}>
            New Region
          </Button>
        )}
        {mode === "explore" && (
          <Button className="min-h-10" variant="outline" onClick={onWholeSky}>
            <OrbitIcon /> Whole Sky
          </Button>
        )}
      </div>
    </aside>
  );
}
