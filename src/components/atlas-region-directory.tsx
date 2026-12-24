import {
  ChevronRightIcon,
  Clock3Icon,
  LoaderCircleIcon,
  MapPinnedIcon,
  RotateCcwIcon,
  ScanIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { stages, type useAtlasRegionDirectory } from "#/components/atlas-regions";
import { Button } from "#/components/ui/button";
import { ScrollArea } from "#/components/ui/scroll-area";
import { Skeleton } from "#/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "#/components/ui/tooltip";
import { targetName } from "#/lib/atlas/benchmarks";
import type { CachedRegion, RegionRequest } from "#/lib/atlas/regions";
import { walkthroughAction } from "#/lib/sky/walkthrough";

const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

export function regionDates(parameters: RegionRequest["parameters"]) {
  return `${dateFormat.formatRange(
    new Date(`${parameters.start_date}T00:00:00Z`),
    new Date(`${parameters.end_date}T00:00:00Z`),
  )} UTC`;
}

export function RegionIdentity({ parameters }: { parameters: RegionRequest["parameters"] }) {
  const name = targetName(parameters);
  const position = (
    <span
      className={name ? "mt-0.5 block text-xs text-muted-foreground tabular-nums" : "block font-medium tabular-nums"}
    >
      RA {parameters.ra.toFixed(3)}°, Dec {parameters.dec.toFixed(3)}°
    </span>
  );
  return (
    <>
      {name && <span className="block font-medium">{name}</span>}
      {position}
      <span className="mt-0.5 block text-xs text-muted-foreground">
        {parameters.size_deg}° · {parameters.freq.replace("um", " µm")}
      </span>
      <span
        className="mt-0.5 block text-xs text-muted-foreground"
        title={`${parameters.start_date} – ${parameters.end_date} UTC`}
      >
        {regionDates(parameters)}
      </span>
    </>
  );
}

export function AtlasRegionDirectory({
  directory,
  onOpen,
}: {
  directory: ReturnType<typeof useAtlasRegionDirectory>;
  onOpen: (value: RegionRequest | CachedRegion) => void;
}) {
  const [visible, setVisible] = useState(10);
  const { regions, processing, failed, busy, message } = directory;
  return (
    <TooltipProvider>
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-5 pt-4 pr-3 pb-1">
          <p className="text-xs leading-5 text-muted-foreground">
            Regions are shared. Canceling stops processing for everyone.
          </p>
          {busy && (
            <p className="text-xs text-muted-foreground" role="status">
              Loading regions…
            </p>
          )}
          {message && (
            <p className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs leading-5" role="alert">
              {message}
            </p>
          )}
          <section aria-label="Processing regions">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Processing</h3>
              {busy && !processing.length ? (
                <Skeleton className="h-3 w-5" aria-hidden="true" />
              ) : processing.length > 0 || !message ? (
                <span className="text-xs text-muted-foreground">
                  {processing.length === 100 ? "100 shown" : processing.length}
                </span>
              ) : null}
            </div>
            {processing.length > 0 ? (
              <div className="mt-2 flex flex-col gap-2">
                {processing.map((job) => {
                  const processed = job.counts.processed;
                  const total = job.counts.discovered;
                  const showProgress =
                    typeof processed === "number" &&
                    typeof total === "number" &&
                    processed >= 0 &&
                    total > 0 &&
                    processed <= total;
                  return (
                    <div
                      key={job.id}
                      className="relative rounded-lg border border-border transition-colors focus-within:bg-muted/60 hover:bg-muted/60"
                    >
                      <div className="relative">
                        <button
                          type="button"
                          className="block w-full min-w-0 rounded-lg p-3 pr-14 text-left focus-visible:outline-2 focus-visible:outline-ring"
                          onClick={() => onOpen(job)}
                        >
                          <RegionIdentity parameters={job.parameters} />
                          <span className="mt-2 flex items-center gap-1.5 text-xs">
                            <Clock3Icon className="size-3.5 text-muted-foreground" aria-hidden="true" />
                            {stages[job.state]}
                          </span>
                        </button>
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                className="absolute top-2.5 right-2.5"
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                disabled={Boolean(directory.canceling || directory.retrying)}
                                aria-label={`Cancel processing at RA ${job.parameters.ra.toFixed(3)}°, Dec ${job.parameters.dec.toFixed(3)}°`}
                                aria-busy={directory.canceling === job.id || undefined}
                                onClick={() => void directory.cancel(job.id)}
                              />
                            }
                          >
                            {directory.canceling === job.id ? (
                              <LoaderCircleIcon
                                aria-hidden="true"
                                className="animate-spin motion-reduce:animate-none"
                              />
                            ) : (
                              <XIcon aria-hidden="true" />
                            )}
                          </TooltipTrigger>
                          <TooltipContent side="left">Cancel Processing</TooltipContent>
                        </Tooltip>
                      </div>
                      {showProgress && (
                        <div className="px-3 pb-3">
                          <div className="mb-1 text-xs text-muted-foreground tabular-nums">
                            {processed} of {total} observations
                          </div>
                          <div
                            className="h-1 overflow-hidden rounded-full bg-muted"
                            role="progressbar"
                            aria-label="Processed observations"
                            aria-valuemin={0}
                            aria-valuemax={total}
                            aria-valuenow={processed}
                          >
                            <div
                              className="h-full rounded-full bg-foreground/70"
                              style={{ width: `${(processed / total) * 100}%` }}
                            />
                          </div>
                        </div>
                      )}
                      {directory.cancelError?.id === job.id && (
                        <p className="px-3 pb-3 text-xs" role="alert">
                          {directory.cancelError.message}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : busy ? (
              <div className="mt-3 space-y-2" aria-hidden="true">
                <Skeleton className="h-3 w-3/4" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            ) : (
              !message && <p className="mt-2 text-xs text-muted-foreground">No regions are processing.</p>
            )}
          </section>

          <section aria-label="Cached regions">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Cached</h3>
              {busy && !regions.length ? (
                <Skeleton className="h-3 w-5" aria-hidden="true" />
              ) : regions.length > 0 || !message ? (
                <span className="text-xs text-muted-foreground">{regions.length}</span>
              ) : null}
            </div>
            {regions.length > 0 ? (
              <div className="mt-2 divide-y divide-border overflow-hidden rounded-lg border border-border">
                {regions.slice(0, visible).map((region) => {
                  const dates = new Set(region.snapshots.map((snapshot) => snapshot.cutoff_at.slice(0, 10))).size;
                  return (
                    <button
                      key={region.request_id}
                      type="button"
                      className="flex w-full items-center gap-2 p-3 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
                      data-walkthrough="cached-region"
                      onClick={() => {
                        onOpen(region);
                        walkthroughAction("cached-region-open");
                      }}
                    >
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                        <ScanIcon className="size-4" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <RegionIdentity parameters={region.parameters} />
                      </span>
                      <span className="shrink-0 self-start rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                        {dates} {dates === 1 ? "date" : "dates"}
                      </span>
                      <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            ) : busy ? (
              <div className="mt-3 space-y-2" aria-hidden="true">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : (
              !message && (
                <div className="mt-3 flex items-start gap-3 rounded-lg bg-muted/40 p-3">
                  <MapPinnedIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-medium">No cached regions yet.</p>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">
                      Run a new analysis to see its imagery here.
                    </p>
                  </div>
                </div>
              )
            )}
            {visible < regions.length && (
              <Button
                className="mt-2"
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setVisible((count) => count + 10)}
              >
                Load More
              </Button>
            )}
          </section>

          <section aria-label="Failed or canceled regions">
            <details className="group border-t border-border pt-3">
              <summary className="flex cursor-pointer list-none items-center gap-2 rounded-sm text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
                <ChevronRightIcon className="size-4 text-muted-foreground group-open:rotate-90" aria-hidden="true" />
                Failed / Canceled
                {(!busy || failed.length > 0) && (failed.length > 0 || !message) && (
                  <span className="ml-auto text-xs font-normal text-muted-foreground">
                    {failed.length === 100 ? "100 shown" : failed.length}
                  </span>
                )}
              </summary>
              {failed.length > 0 ? (
                <div className="mt-2 flex flex-col gap-2">
                  {failed.map((job) => (
                    <div
                      key={job.id}
                      className="relative rounded-lg border border-border transition-colors focus-within:bg-muted/60 hover:bg-muted/60"
                    >
                      <button
                        type="button"
                        className="block w-full rounded-lg p-3 pr-14 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
                        onClick={() => onOpen(job)}
                      >
                        <RegionIdentity parameters={job.parameters} />
                        <span className="mt-2 block text-xs">{stages[job.state]}</span>
                        {job.error && <span className="mt-1 block text-xs text-muted-foreground">{job.error}</span>}
                      </button>
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              className="absolute top-2.5 right-2.5"
                              disabled={Boolean(directory.canceling || directory.retrying)}
                              aria-label={`Retry processing at RA ${job.parameters.ra.toFixed(3)}°, Dec ${job.parameters.dec.toFixed(3)}°`}
                              aria-busy={directory.retrying === job.id || undefined}
                              onClick={() => void directory.retry(job.id)}
                            />
                          }
                        >
                          {directory.retrying === job.id ? (
                            <LoaderCircleIcon aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
                          ) : (
                            <RotateCcwIcon aria-hidden="true" />
                          )}
                        </TooltipTrigger>
                        <TooltipContent side="left">Retry Processing</TooltipContent>
                      </Tooltip>
                      {directory.cancelError?.id === job.id && (
                        <p className="px-3 pb-3 text-xs text-destructive" role="alert">
                          {directory.cancelError.message}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                !busy &&
                !message && <p className="mt-2 text-xs text-muted-foreground">No failed or canceled regions.</p>
              )}
            </details>
          </section>

          {directory.cancelError &&
            !processing.some((job) => job.id === directory.cancelError?.id) &&
            !failed.some((job) => job.id === directory.cancelError?.id) && (
              <p className="text-xs" role="alert">
                {directory.cancelError.message}
              </p>
            )}
        </div>
      </ScrollArea>
    </TooltipProvider>
  );
}
