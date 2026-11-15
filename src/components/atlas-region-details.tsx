import { ArrowLeftIcon, CheckCircle2Icon, CircleAlertIcon, Clock3Icon } from "lucide-react";

import { RegionIdentity } from "#/components/atlas-region-directory";
import { stages } from "#/components/atlas-regions";
import { Button } from "#/components/ui/button";
import { ScrollArea } from "#/components/ui/scroll-area";
import type { RegionCandidates } from "#/lib/atlas/candidates";
import { estimateMinutes } from "#/lib/atlas/region-guide";
import type { RegionRequest } from "#/lib/atlas/regions";

const runLabels = { complete: "Complete", incomplete: "Incomplete", skipped: "Skipped", failed: "Failed" };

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
  const detecting = active && job?.state === "publishing" && job.counts.detecting === 1;
  const run = candidates?.run;

  return (
    <ScrollArea className="min-h-0 flex-1" type="always">
      <div className="flex flex-col gap-4 pt-3 pr-3 pb-4 text-sm">
        <Button type="button" size="sm" variant="ghost" className="w-fit" onClick={onBack}>
          <ArrowLeftIcon /> All Regions
        </Button>
        {!job && !statusError && (
          <p role="status" className="text-muted-foreground">
            Loading region details…
          </p>
        )}
        {job && (
          <>
            <section aria-label="Region details" className="rounded-lg border bg-background/40 p-3">
              <h3 className="mb-2 text-xs font-semibold text-muted-foreground">Selected Region</h3>
              <RegionIdentity parameters={job.parameters} />
              <Button type="button" variant="outline" size="sm" className="mt-3" onClick={onUseSettings}>
                Use These Settings
              </Button>
            </section>
            <section aria-label="Analysis progress" className="space-y-3 rounded-lg border p-3">
              <div className="flex items-center gap-2" role="status">
                {active ? (
                  <Clock3Icon className="size-4 text-primary" />
                ) : job.state === "ready" ? (
                  <CheckCircle2Icon className="size-4 text-muted-foreground" />
                ) : (
                  <CircleAlertIcon className="size-4 text-muted-foreground" />
                )}
                <h3 className="font-medium">{detecting ? "Searching For Candidates" : stages[job.state]}</h3>
              </div>
              {discovered > 0 && (
                <div className="space-y-2">
                  <p className="text-xs text-muted-foreground">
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
              {detecting && (
                <p className="text-xs leading-5 text-muted-foreground">
                  Image processing is complete. Checking individual exposures for possible moving sources before
                  publishing.
                </p>
              )}
              {slow && (
                <p className="text-xs leading-5 text-muted-foreground">
                  This request was created longer ago than the estimated processing time. Recent updates have been
                  received.
                </p>
              )}
              {stalled && <p className="text-xs leading-5">No recent updates. Retry to resume processing.</p>}
              {job.error && <p className="text-xs leading-5">{job.error}</p>}
              {job.counts.index_partial === 1 && (
                <p className="text-xs leading-5 text-muted-foreground">
                  The current or latest analysis used an incomplete observation index. More observations may become
                  available as indexing progresses; refresh the analysis to search again.
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                Last Updated: <time dateTime={job.updated_at}>{new Date(job.updated_at).toLocaleString()}</time>
              </p>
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
              <div className="flex flex-wrap gap-2">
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
                {active ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy || Boolean(canceling)}
                    onClick={onCancel}
                  >
                    {canceling === job.id ? "Canceling…" : "Cancel Processing"}
                  </Button>
                ) : (
                  <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onRefresh}>
                    Refresh Analysis
                  </Button>
                )}
              </div>
              {cancelError && (
                <p className="text-xs" role="alert">
                  {cancelError}
                </p>
              )}
            </section>
            <section aria-label="Analysis results" className="space-y-3">
              <h3 className="font-medium">Results</h3>
              <dl className="grid grid-cols-2 gap-3 rounded-lg bg-muted/40 p-3">
                <div>
                  <dt className="text-xs text-muted-foreground">Timeline Dates</dt>
                  <dd className="mt-1 font-medium tabular-nums">{dates}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Latest Coverage</dt>
                  <dd className="mt-1 font-medium tabular-nums">
                    {latest ? `${(latest.coverage * 100).toFixed(1)}%` : "Not Published"}
                  </dd>
                </div>
              </dl>
              {dates > 0 && (
                <p className="text-xs leading-5 text-muted-foreground">
                  Imagery is open in the atlas. Use the timeline to select a published date. Uncovered areas show the
                  reference sky.
                </p>
              )}
              {active && dates > 0 && (
                <p className="text-xs leading-5 text-muted-foreground">
                  Showing the last published imagery while this analysis runs.
                </p>
              )}
              {run && (
                <div className="rounded-lg border p-3 text-xs leading-5">
                  <p className="font-medium">Candidate Search: {runLabels[run.status]}</p>
                  <p className="mt-1 text-muted-foreground">{run.message}</p>
                  <p className="mt-1">
                    {run.framesUsed} of {run.framesAvailable} exposures used · {candidates.candidates.length} candidates
                  </p>
                  <p className="mt-2 text-muted-foreground">
                    Possible moving sources need review in Candidates. None is a confirmed discovery.
                  </p>
                </div>
              )}
              {candidateError && dates > 0 && (
                <p role="status" className="text-xs text-muted-foreground">
                  Candidate results are unavailable. Imagery remains available.
                </p>
              )}
              {!active && dates > 0 && !candidates && !candidateError && (
                <p role="status" className="text-xs text-muted-foreground">
                  Loading candidate results…
                </p>
              )}
              {!active && dates > 0 && candidates && !run && (
                <p className="text-xs text-muted-foreground">This generation has no candidate-search results.</p>
              )}
            </section>
          </>
        )}
        {statusError && (
          <p role="status" className="text-xs leading-5">
            {statusError}
          </p>
        )}
        {message && (
          <p role="alert" className="text-xs leading-5">
            {message}
          </p>
        )}
      </div>
    </ScrollArea>
  );
}
