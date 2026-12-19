import {
  ArrowLeftIcon,
  CheckCircle2Icon,
  CircleAlertIcon,
  CopyIcon,
  ImageIcon,
  InfoIcon,
  LoaderCircleIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";

import { RegionIdentity } from "#/components/atlas-region-directory";
import { stages } from "#/components/atlas-regions";
import { Button } from "#/components/ui/button";
import { ScrollArea } from "#/components/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "#/components/ui/tooltip";
import type { RegionCandidates } from "#/lib/atlas/candidates";
import { estimateMinutes } from "#/lib/atlas/region-guide";
import type { RegionRequest } from "#/lib/atlas/regions";

const runLabels = { complete: "Complete", incomplete: "Incomplete", skipped: "Skipped", failed: "Failed" };
const updated = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export function AtlasRegionDetails({
  active,
  busy,
  cancelError,
  canceling,
  candidates,
  candidateError,
  job,
  message,
  onBack,
  onCancel,
  onRefresh,
  onRetry,
  onUseSettings,
  statusError,
}: {
  active: boolean;
  busy: boolean;
  cancelError?: string;
  canceling?: string;
  candidates: RegionCandidates | null;
  candidateError: string;
  job: RegionRequest | null;
  message: string;
  onBack: () => void;
  onCancel: () => void;
  onRefresh: () => void;
  onRetry: () => void;
  onUseSettings: () => void;
  statusError: string;
}) {
  const discovered = Math.max(0, job?.counts.discovered ?? 0);
  const processed = Math.max(0, Math.min(discovered, job?.counts.processed ?? 0));
  const snapshots = job?.snapshots ?? [];
  const latest = [...snapshots].sort((a, b) => b.cutoff_at.localeCompare(a.cutoff_at))[0];
  const dates = new Set(snapshots.map((snapshot) => snapshot.cutoff_at.slice(0, 10))).size;
  const stalled = job && active && job.state !== "queued" && Date.now() - Date.parse(job.updated_at) >= 120_000;
  const canRetry =
    job &&
    (["failed", "canceled", "limited"].includes(job.state) ||
      (job.state === "queued" && Date.now() - Date.parse(job.updated_at) >= 30_000) ||
      stalled);
  const slow =
    active &&
    job?.state !== "queued" &&
    !stalled &&
    discovered > 0 &&
    Date.now() - Date.parse(job?.created_at ?? "") > estimateMinutes(discovered).high * 60_000;
  const run = candidates?.run;

  return (
    <TooltipProvider>
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-3 pt-3 pr-3 pb-4 text-sm">
          <Button type="button" size="sm" variant="ghost" className="w-fit -translate-x-2" onClick={onBack}>
            <ArrowLeftIcon /> All Regions
          </Button>
          {!job && !statusError && (
            <p role="status" className="text-muted-foreground">
              Loading region details…
            </p>
          )}
          {job && (
            <>
              <section aria-label="Region details" className="space-y-3 rounded-xl border bg-background/40 p-4">
                <div className="flex items-center justify-between gap-3">
                  <div
                    role="status"
                    data-state={job.state}
                    className="inline-flex items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-xs font-medium data-[state=ready]:bg-emerald-500/10 data-[state=ready]:text-emerald-400"
                  >
                    {active ? (
                      <LoaderCircleIcon
                        aria-hidden="true"
                        className="size-3.5 animate-spin motion-reduce:animate-none"
                      />
                    ) : job.state === "ready" ? (
                      <CheckCircle2Icon aria-hidden="true" className="size-3.5" />
                    ) : (
                      <CircleAlertIcon aria-hidden="true" className="size-3.5" />
                    )}
                    {stages[job.state]}
                  </div>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Use These Settings"
                          onClick={onUseSettings}
                        />
                      }
                    >
                      <CopyIcon aria-hidden="true" />
                    </TooltipTrigger>
                    <TooltipContent side="left">Use These Settings</TooltipContent>
                  </Tooltip>
                </div>
                <div>
                  <RegionIdentity parameters={job.parameters} />
                </div>
                <section aria-label="Analysis progress" className="space-y-3 border-t pt-3">
                  {discovered > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {processed} of {discovered} observations processed
                      </p>
                      {active && (
                        <div
                          role="progressbar"
                          aria-label="Observations processed"
                          aria-valuemin={0}
                          aria-valuemax={discovered}
                          aria-valuenow={processed}
                          aria-valuetext={`${processed} of ${discovered} observations processed`}
                          className="h-1.5 overflow-hidden rounded-full bg-muted"
                        >
                          <div
                            className="h-full rounded-full bg-primary"
                            style={{ width: `${(processed / discovered) * 100}%` }}
                          />
                        </div>
                      )}
                    </div>
                  )}
                  {slow && (
                    <p className="text-xs leading-5 text-muted-foreground">
                      Taking longer than estimated; updates are still arriving.
                    </p>
                  )}
                  {stalled && <p className="text-xs leading-5">No recent updates. Retry to resume processing.</p>}
                  {job.error && <p className="rounded-lg bg-destructive/10 p-2.5 text-xs leading-5">{job.error}</p>}
                  {job.counts.index_partial === 1 && (
                    <details className="rounded-lg bg-amber-500/10 p-2.5 text-xs">
                      <summary className="cursor-pointer font-medium text-amber-400">
                        <InfoIcon aria-hidden="true" className="mr-1 inline size-3.5" />
                        Partial Observation Index
                      </summary>
                      <p className="mt-2 leading-5 text-muted-foreground">
                        Partial observation index. Refresh after indexing progresses to find more observations.
                      </p>
                    </details>
                  )}
                  {active && (
                    <p className="text-xs leading-5 text-muted-foreground">
                      This request is shared. Canceling stops it for everyone.
                    </p>
                  )}
                  {job.state === "empty" && (
                    <p className="text-xs leading-5 text-muted-foreground">
                      {discovered > 0
                        ? "Archive matches can cover this field at other wavelengths, or have pixels that fail quality checks. Try other dates or a wavelength preset; refreshing the same settings may return the same result."
                        : "Try another date range or sky region. Archive metadata can appear before image discovery updates."}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    {job.state === "empty" && (
                      <Button type="button" size="sm" onClick={onUseSettings}>
                        Change Observations
                      </Button>
                    )}
                    {canRetry && (
                      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onRetry}>
                        Retry
                      </Button>
                    )}
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            type="button"
                            variant="outline"
                            size="icon-sm"
                            disabled={busy || Boolean(canceling)}
                            aria-label={active ? "Cancel Processing" : "Refresh Region"}
                            aria-busy={busy || canceling === job.id || undefined}
                            onClick={active ? onCancel : onRefresh}
                          />
                        }
                      >
                        {busy || canceling === job.id ? (
                          <LoaderCircleIcon aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
                        ) : active ? (
                          <XIcon aria-hidden="true" />
                        ) : (
                          <RefreshCwIcon aria-hidden="true" />
                        )}
                      </TooltipTrigger>
                      <TooltipContent side="right">
                        {active ? "Cancel Processing" : "Refresh Observations"}
                      </TooltipContent>
                    </Tooltip>
                    <time
                      dateTime={job.updated_at}
                      title={new Date(job.updated_at).toLocaleString()}
                      className="ml-auto text-[11px] text-muted-foreground"
                    >
                      Updated {updated.format(new Date(job.updated_at))}
                    </time>
                  </div>
                  {cancelError && (
                    <p className="text-xs text-destructive" role="alert">
                      {cancelError}
                    </p>
                  )}
                </section>
              </section>
              <section aria-label="Analysis results" className="space-y-3 rounded-xl border p-4">
                <h3 className="flex items-center gap-2 text-sm font-medium">
                  <ImageIcon aria-hidden="true" className="size-4 text-muted-foreground" />
                  Imagery
                </h3>
                <dl className="grid grid-cols-2 divide-x rounded-lg bg-muted/40 py-3">
                  <div className="px-3">
                    <dt className="text-xs text-muted-foreground">Timeline Dates</dt>
                    <dd className="mt-1 text-xl font-semibold tabular-nums">{dates}</dd>
                  </div>
                  <div className="px-3">
                    <dt className="text-xs text-muted-foreground">Latest Coverage</dt>
                    <dd className="mt-1 text-xl font-semibold tabular-nums">
                      {latest ? (
                        `${(latest.coverage * 100).toFixed(1)}%`
                      ) : (
                        <span className="text-xs font-normal text-muted-foreground">Not Published</span>
                      )}
                    </dd>
                  </div>
                </dl>
                {active && dates > 0 && (
                  <p className="text-xs leading-5 text-muted-foreground">
                    Showing the last published imagery while this analysis runs.
                  </p>
                )}
              </section>
              {dates > 0 && (
                <section
                  aria-label="Candidate search results"
                  className="space-y-2 rounded-xl border p-4 text-xs leading-5"
                >
                  <h3 className="text-sm font-medium">Motion Candidates</h3>
                  {candidates?.job && candidates.job.state !== "ready" && (
                    <p role="status">
                      Candidate Search: {candidates.job.state}. Open Analysis → Motion Candidates for progress and
                      controls.
                    </p>
                  )}
                  {run && (
                    <>
                      <p className="flex items-center justify-between gap-2">
                        <span>Candidate Search: {runLabels[run.status]}</span>
                        <span className="rounded-md bg-muted px-1.5 py-0.5 tabular-nums">
                          {candidates.candidates.length} candidates
                        </span>
                      </p>
                      <details>
                        <summary className="cursor-pointer text-muted-foreground">Search Details</summary>
                        <p className="mt-2 text-muted-foreground">{run.message}</p>
                        <p className="mt-1">
                          {run.framesUsed} of {run.framesAvailable} exposures used · {candidates.candidates.length}{" "}
                          candidates
                        </p>
                        <p className="mt-2 text-muted-foreground">
                          Review possible changes in Analysis → Motion Candidates. None is confirmed.
                        </p>
                      </details>
                    </>
                  )}
                  {candidateError && (
                    <p role="status" className="text-muted-foreground">
                      Candidate results are unavailable. Imagery remains available.
                    </p>
                  )}
                  {!active && !candidates && !candidateError && (
                    <p role="status" className="text-muted-foreground">
                      Loading candidate results…
                    </p>
                  )}
                  {!active && candidates && !run && (
                    <p className="text-muted-foreground">Run a search in Analysis → Motion Candidates.</p>
                  )}
                </section>
              )}
            </>
          )}
          {statusError && (
            <p role="status" className="rounded-lg border p-3 text-xs leading-5">
              {statusError}
            </p>
          )}
          {message && (
            <p role="alert" className="text-xs leading-5 text-destructive">
              {message}
            </p>
          )}
        </div>
      </ScrollArea>
    </TooltipProvider>
  );
}
