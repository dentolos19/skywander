import { LayersIcon } from "lucide-react";
import { type Dispatch, type SetStateAction, useId } from "react";

import { AtlasPanel } from "#/components/atlas-panel";
import { Button } from "#/components/ui/button";
import { Popover, PopoverTrigger } from "#/components/ui/popover";
import { ScrollArea } from "#/components/ui/scroll-area";
import { LABEL_LAYERS } from "#/lib/atlas/labels";
import { LABEL_KINDS, type MapSearch } from "#/lib/atlas/map";

const rowClass = "flex cursor-pointer items-center justify-between gap-3 rounded-md px-2 py-2 hover:bg-muted";
const checkboxClass =
  "size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export function AtlasLayers({
  initialized,
  labels,
  mode,
  setLabels,
  setShowCached,
  setShowCandidates,
  showCached,
  showCandidates,
}: {
  initialized: boolean;
  labels: MapSearch["labels"];
  mode: MapSearch["mode"];
  setLabels: Dispatch<SetStateAction<MapSearch["labels"]>>;
  setShowCached: Dispatch<SetStateAction<boolean>>;
  setShowCandidates: Dispatch<SetStateAction<boolean>>;
  showCached: boolean;
  showCandidates: boolean;
}) {
  const descriptionId = useId();
  const candidatesId = useId();
  const all = labels.length === LABEL_KINDS.length;
  const mixed = labels.length > 0 && !all;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" disabled={!initialized}>
          <LayersIcon />
          Layers
        </Button>
      </PopoverTrigger>
      <AtlasPanel
        className="h-[min(34rem,var(--radix-popover-content-available-height),calc(100svh-2rem))]"
        title="Layers"
        closeLabel="Close Layers"
        description={
          mode === "spherex"
            ? "Choose which labels and region outlines appear on the map."
            : "Choose which labels appear on the map."
        }
      >
        <ScrollArea className="min-h-0 flex-1" type="always">
          <div className="flex flex-col gap-5 pt-4 pr-3">
            <fieldset className="min-w-0">
              <legend className="mb-2 text-sm font-semibold">Map Labels</legend>
              <div className="rounded-lg border border-border p-1">
                <label className={rowClass}>
                  <span className="font-medium">Show All Labels</span>
                  <input
                    ref={(element) => {
                      if (element) element.indeterminate = mixed;
                    }}
                    className={checkboxClass}
                    type="checkbox"
                    checked={all}
                    aria-checked={mixed ? "mixed" : all}
                    onChange={(event) => setLabels(event.currentTarget.checked ? [...LABEL_KINDS] : [])}
                  />
                </label>
                <div className="mt-1 border-t border-border pt-1">
                  {LABEL_LAYERS.map(({ id, name, color }) => (
                    <label key={id} className={rowClass}>
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="size-2 shrink-0 rounded-full"
                          style={{ backgroundColor: color }}
                        />
                        {name}
                      </span>
                      <input
                        className={checkboxClass}
                        type="checkbox"
                        checked={labels.includes(id)}
                        onChange={(event) => {
                          const checked = event.currentTarget.checked;
                          setLabels((current) =>
                            LABEL_KINDS.filter((kind) => (kind === id ? checked : current.includes(kind))),
                          );
                        }}
                      />
                    </label>
                  ))}
                </div>
              </div>
            </fieldset>

            {mode === "spherex" && (
              <section aria-label="SPHEREx layers">
                <h3 className="text-sm font-semibold">SPHEREx</h3>
                <div className="mt-2 rounded-lg border border-border p-1">
                  <label className={rowClass}>
                    <span>Cached Regions</span>
                    <input
                      className={checkboxClass}
                      type="checkbox"
                      checked={showCached}
                      aria-describedby={descriptionId}
                      onChange={(event) => setShowCached(event.currentTarget.checked)}
                    />
                  </label>
                  <p id={descriptionId} className="px-2 pb-2 text-xs leading-5 text-muted-foreground">
                    Outlines show requested footprints. Actual valid-pixel coverage may be smaller.
                  </p>
                  <label className={rowClass}>
                    <span>Candidates</span>
                    <input
                      className={checkboxClass}
                      type="checkbox"
                      checked={showCandidates}
                      aria-describedby={candidatesId}
                      onChange={(event) => setShowCandidates(event.currentTarget.checked)}
                    />
                  </label>
                  <p id={candidatesId} className="px-2 pb-2 text-xs leading-5 text-muted-foreground">
                    Detections and fitted trajectories of potential moving sources in the selected region. None is a
                    confirmed discovery.
                  </p>
                </div>
              </section>
            )}
          </div>
        </ScrollArea>
      </AtlasPanel>
    </Popover>
  );
}
