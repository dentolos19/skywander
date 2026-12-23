import { OrbitIcon, XIcon } from "lucide-react";

import { ObjectPreview } from "#/components/sky-library";
import { Button } from "#/components/ui/button";
import { SKY_HIGHLIGHTS } from "#/lib/sky/library";
import type { SkyObject } from "#/lib/sky/objects";
import type { WalkthroughMode } from "#/lib/sky/walkthrough";

/** Greets a new visitor without covering the sky: what is on screen, where to go next, and an optional walkthrough. */
export function SkyGuide({
  atOpening,
  mode,
  onClose,
  onSelect,
  onWalkthrough,
  onWholeSky,
}: {
  /** The view still shows Orion, so the card can explain it. */
  atOpening: boolean;
  mode: WalkthroughMode;
  onClose: () => void;
  onSelect: (object: SkyObject) => void;
  onWalkthrough: () => void;
  onWholeSky: () => void;
}) {
  const places = SKY_HIGHLIGHTS.filter(({ name }) => !atOpening || !name.startsWith("Orion")).slice(0, 3);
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
          ? "Choose a sky region in Regions, then explore it with Analysis."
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
      <div className="mt-3 flex gap-2">
        <Button className="min-h-10 flex-1" onClick={onWalkthrough}>
          Show Me Around
        </Button>
        {mode === "explore" && (
          <Button className="min-h-10" variant="outline" onClick={onWholeSky}>
            <OrbitIcon /> Whole Sky
          </Button>
        )}
      </div>
    </aside>
  );
}
