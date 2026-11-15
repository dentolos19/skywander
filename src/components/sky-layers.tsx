import { LayersIcon } from "lucide-react";
import { type Dispatch, type SetStateAction, useId } from "react";

import { SkyPanel } from "#/components/sky-panel";
import { Button } from "#/components/ui/button";
import { Popover, PopoverTrigger } from "#/components/ui/popover";
import { ScrollArea } from "#/components/ui/scroll-area";
import type { OverlayStatus } from "#/components/use-sky-overlays";
import { LABEL_LAYERS } from "#/lib/sky/labels";
import { LABEL_KINDS, type MapSearch } from "#/lib/sky/map";
import { OVERLAY_CATALOGS, type OverlayCatalog, overlayMessage, OVERLAYS } from "#/lib/sky/overlays";
import { walkthroughAction } from "#/lib/sky/walkthrough";

const rowClass =
  "flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 py-2 transition-colors hover:bg-muted";
const checkboxClass =
  "size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export function SkyLayers({
  initialized,
  labels,
  mode,
  overlays,
  overlayStatus,
  setLabels,
  setOverlays,
  setShowCached,
  setShowCandidates,
  showCached,
  showCandidates,
}: {
  initialized: boolean;
  labels: MapSearch["labels"];
  mode: MapSearch["mode"];
  overlays: Record<OverlayCatalog, boolean>;
  overlayStatus: Record<OverlayCatalog, OverlayStatus>;
  setLabels: Dispatch<SetStateAction<MapSearch["labels"]>>;
  setOverlays: Dispatch<SetStateAction<Record<OverlayCatalog, boolean>>>;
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
    <Popover
      onOpenChange={(value) => {
        if (value) walkthroughAction("layers-open");
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="outline" disabled={!initialized} data-walkthrough="layers">
          <LayersIcon />
          Layers
        </Button>
      </PopoverTrigger>
      <SkyPanel
        className="h-[min(38rem,var(--radix-popover-content-available-height),calc(100svh-2rem))]"
        title="Layers"
        closeLabel="Close Layers"
        description={
          mode === "spherex"
            ? "Choose which labels and region outlines appear on the map."
            : "Choose which labels appear on the map."
        }
      >
        <ScrollArea className="min-h-0 flex-1" type="always">
          <div className="flex flex-col gap-5 pt-4 pr-3 pb-2">
            <fieldset className="min-w-0" data-walkthrough="map-labels">
              <legend className="mb-1 text-sm font-semibold">Map Labels</legend>
              <p className="mb-3 text-xs leading-5 text-muted-foreground">
                Colors match the labels on the sky. {labels.length} of {LABEL_KINDS.length} categories enabled.
              </p>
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
                    onChange={(event) => {
                      setLabels(event.currentTarget.checked ? [...LABEL_KINDS] : []);
                      walkthroughAction("labels-change");
                    }}
                  />
                </label>
                <div className="mt-1 border-t border-border pt-1">
                  {LABEL_LAYERS.map(({ id, name, color }) => (
                    <label key={id} className={rowClass}>
                      <span className="flex min-w-0 items-center gap-3">
                        <span
                          aria-hidden="true"
                          className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted"
                        >
                          <span className="size-2.5 rounded-full" style={{ backgroundColor: color }} />
                        </span>
                        {name}
                      </span>
                      <input
                        className={checkboxClass}
                        type="checkbox"
                        checked={labels.includes(id)}
                        onChange={(event) => {
                          const checked = event.currentTarget.checked;
                          walkthroughAction("labels-change");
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

            <section aria-label="Catalog overlays">
              <h3 className="text-sm font-semibold">Other Telescopes</h3>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                Real catalog sources around the view. Red crosses mark sources with quality or contamination flags; open
                a marker to read them.
              </p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                Catalog positions use their reference epochs and may differ from SPHEREx observations, especially for
                fast-moving sources.
              </p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                Catalog searches cover an area around the center; parts of wide or tall views may lie outside it.
              </p>
              <div className="mt-2 rounded-lg border border-border p-1">
                {OVERLAY_CATALOGS.map((id) => (
                  <div key={id}>
                    <label className={rowClass}>
                      <span className="flex min-w-0 items-center gap-3">
                        <span
                          aria-hidden="true"
                          className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted"
                        >
                          <span
                            className={
                              OVERLAYS[id].shape === "circle" ? "size-2.5 rounded-full" : "size-2.5 rounded-[2px]"
                            }
                            style={{ backgroundColor: OVERLAYS[id].color }}
                          />
                        </span>
                        <span className="flex min-w-0 flex-col">
                          <span>{OVERLAYS[id].name}</span>
                          <span className="text-xs font-normal text-muted-foreground">{OVERLAYS[id].source}</span>
                        </span>
                      </span>
                      <input
                        className={checkboxClass}
                        type="checkbox"
                        checked={overlays[id]}
                        onChange={(event) => {
                          const checked = event.currentTarget.checked;
                          setOverlays((current) => ({ ...current, [id]: checked }));
                        }}
                      />
                    </label>
                    {overlays[id] && (
                      <p
                        role="status"
                        className={
                          overlayStatus[id].state === "zoom" || overlayStatus[id].state === "error"
                            ? "px-2.5 pb-2 text-xs leading-5 font-medium text-amber-300"
                            : "px-2.5 pb-2 text-xs leading-5 text-muted-foreground"
                        }
                      >
                        {overlayMessage(overlayStatus[id])}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </section>

            {mode === "spherex" && (
              <section aria-label="SPHEREx layers">
                <h3 className="text-sm font-semibold">SPHEREx</h3>
                <div className="mt-2 rounded-lg border border-border p-1">
                  <label className={rowClass}>
                    <span className="flex min-w-0 items-center gap-3">
                      <span
                        aria-hidden="true"
                        className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted"
                      >
                        <span className="size-3 rounded-[2px] border-2 border-[#6ee7b7]" />
                      </span>
                      Cached Regions
                    </span>
                    <input
                      className={checkboxClass}
                      type="checkbox"
                      checked={showCached}
                      aria-describedby={descriptionId}
                      onChange={(event) => setShowCached(event.currentTarget.checked)}
                    />
                  </label>
                  <p id={descriptionId} className="px-2.5 pb-2 text-xs leading-5 text-muted-foreground">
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
      </SkyPanel>
    </Popover>
  );
}
