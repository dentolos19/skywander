import { Schema } from "effect";
import { AlertCircleIcon, ChevronRightIcon, LoaderCircleIcon, MoveDiagonalIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { AnalysisEmpty } from "#/components/atlas-analysis";
import { formatSpeed } from "#/components/atlas-candidate-popup";
import { regionRequestError } from "#/components/atlas-regions";
import { Button } from "#/components/ui/button";
import { ScrollArea } from "#/components/ui/scroll-area";
import { Skeleton } from "#/components/ui/skeleton";
import { candidateAnchor } from "#/lib/atlas/candidate-layout";
import {
  type Candidate,
  CANDIDATE_NOTICE,
  CANDIDATE_VERSION,
  candidateLabel,
  knownLabel,
  type RegionCandidates,
  STATUS_COLORS,
} from "#/lib/atlas/candidates";
import { ProductRequest } from "#/lib/atlas/products";
import { walkthroughAction } from "#/lib/sky/walkthrough";

const RUN_TITLES = {
  complete: "Search Complete",
  incomplete: "Search Incomplete",
  skipped: "Search Skipped",
  failed: "Search Failed",
};

export function CandidatePosition({ candidate }: { candidate: Candidate }) {
  const [ra, dec] = candidateAnchor(candidate);
  const label = candidate.evidence.detections.length > 0 ? "Observed position" : "Sky position";
  return (
    <span className="mt-1 block text-xs text-muted-foreground tabular-nums">
      {label}: RA {ra.toFixed(3)}°, Dec {dec.toFixed(3)}°
    </span>
  );
}

export function AtlasCandidates({
  hasRegion,
  onRegions,
  requestId,
  data,
  error,
  selected,
  showInsufficient,
  setShowInsufficient,
  onSelect,
  onRetry,
  onRunningChange,
}: {
  hasRegion: boolean;
  onRegions?: () => void;
  requestId?: string;
  data: RegionCandidates | null;
  error: string;
  selected?: string;
  showInsufficient: boolean;
  setShowInsufficient: (value: boolean) => void;
  onSelect: (candidate: Candidate) => void;
  onRetry: () => void;
  onRunningChange?: (running: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const job = data?.job;
  const active = Boolean(job && !["ready", "empty", "failed", "limited", "canceled"].includes(job.state));
  const outdated = Boolean(job && !active && job.version !== CANDIDATE_VERSION);
  useEffect(() => {
    onRunningChange?.(busy || active);
    return () => onRunningChange?.(false);
  }, [busy, active, onRunningChange]);

  const action = async (suffix = "") => {
    if (!requestId || !data?.generation || (suffix && !job)) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(suffix ? `/api/sky/products/${job!.id}/${suffix}` : "/api/sky/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          suffix ? {} : { kind: "candidates", request_id: requestId, generation_id: data.generation },
        ),
        signal: AbortSignal.timeout(15_000),
      });
      const value: unknown = await response.json();
      if (!response.ok) throw new Error(regionRequestError(value));
      Schema.decodeUnknownSync(ProductRequest)(value);
      if (!suffix) walkthroughAction("candidate-submitted");
      onRetry();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Candidate search could not be started.");
    } finally {
      setBusy(false);
    }
  };
  const all = data?.candidates ?? [];
  const visible = all.filter((item) => showInsufficient || item.status !== "insufficient_evidence");
  const hidden = all.length - visible.length;
  const run = data?.run;
  const lookup = run?.knownLookup;
  return (
    <ScrollArea className="min-h-0 flex-1" type="always">
      <div className="flex flex-col gap-4 pt-4 pr-3 pb-1 text-sm">
        <p className="text-xs text-muted-foreground">{CANDIDATE_NOTICE}</p>
        {!hasRegion && (
          <AnalysisEmpty
            icon={MoveDiagonalIcon}
            title="No Region Loaded"
            hint="Open a cached region from Regions → All Regions to search for moving sources."
            onRegions={onRegions}
          />
        )}
        {hasRegion && error && (
          <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3">
            <p className="flex items-start gap-2">
              <AlertCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{error}</span>
            </p>
            <Button size="sm" variant="outline" className="mt-3" onClick={onRetry}>
              Retry
            </Button>
          </div>
        )}
        {hasRegion && !error && !data && (
          <div role="status">
            <p className="text-xs text-muted-foreground">Loading candidates…</p>
            <div className="mt-3 space-y-2" aria-hidden="true">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          </div>
        )}
        {hasRegion && data && (
          <section className="rounded-lg border bg-background/40 p-3" aria-label="Candidate Search">
            <div className="flex items-center justify-between gap-2">
              <p className="font-medium">Candidate Search</p>
              <Button size="sm" variant="ghost" onClick={onRetry}>
                Refresh
              </Button>
            </div>
            {active && (
              <p role="status" className="mt-2 text-xs text-muted-foreground capitalize">
                <LoaderCircleIcon
                  aria-hidden="true"
                  className="mr-1 inline size-3 animate-spin motion-reduce:animate-none"
                />
                {job?.state}
                {job?.counts.discovered !== undefined
                  ? ` · ${job.counts.processed ?? 0} of ${job.counts.discovered} exposures.`
                  : "…"}
              </p>
            )}
            {job?.error && <p className="mt-2 text-xs text-muted-foreground">{job.error}</p>}
            {outdated && (
              <p className="mt-2 text-xs text-muted-foreground">A newer detector is available for this region.</p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              {(!job || outdated) && (
                <Button
                  size="sm"
                  disabled={busy || !data.generation}
                  aria-busy={busy || undefined}
                  onClick={() => void action()}
                  data-walkthrough="candidate-run"
                >
                  {busy && (
                    <LoaderCircleIcon aria-hidden="true" className="size-3 animate-spin motion-reduce:animate-none" />
                  )}
                  Run Candidate Search
                </Button>
              )}
              {active && (
                <Button
                  size="sm"
                  variant="outline"
                  aria-busy={busy || undefined}
                  disabled={busy}
                  onClick={() => void action("cancel")}
                >
                  {busy && (
                    <LoaderCircleIcon aria-hidden="true" className="size-3 animate-spin motion-reduce:animate-none" />
                  )}
                  Cancel Search
                </Button>
              )}
              {job && !outdated && ["failed", "limited", "canceled"].includes(job.state) && (
                <>
                  <Button size="sm" aria-busy={busy || undefined} disabled={busy} onClick={() => void action("retry")}>
                    {busy && (
                      <LoaderCircleIcon aria-hidden="true" className="size-3 animate-spin motion-reduce:animate-none" />
                    )}
                    Retry
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-busy={busy || undefined}
                    disabled={busy}
                    onClick={() => void action("refresh")}
                  >
                    {busy && (
                      <LoaderCircleIcon aria-hidden="true" className="size-3 animate-spin motion-reduce:animate-none" />
                    )}
                    Start Again
                  </Button>
                </>
              )}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {active
                ? "Shared search. Canceling stops it for everyone."
                : "Needs at least 3 usable independent exposures."}
            </p>
            {message && (
              <p role="alert" className="mt-2 text-xs text-destructive">
                {message}
              </p>
            )}
            {active && run && <p className="mt-2 text-xs text-muted-foreground">Previous results are shown below.</p>}
          </section>
        )}
        {hasRegion && !error && data && !run && !active && (
          <div role="status" className="rounded-lg bg-muted/40 p-3">
            <p className="font-medium">Not Searched Yet</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              Run a candidate search for this region’s exposures.
            </p>
          </div>
        )}
        {run && (
          <section className="rounded-lg border bg-background/40 p-3" aria-label="Detection run" role="status">
            <div className="flex items-center justify-between gap-2">
              <p className="font-medium">{RUN_TITLES[run.status]}</p>
              {run.status !== "skipped" && run.status !== "failed" && (
                <span className="shrink-0 rounded-md bg-muted px-2 py-0.5 text-xs tabular-nums">
                  {all.length} {all.length === 1 ? "candidate" : "candidates"}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">{run.message}</p>
            {run.status !== "skipped" && run.status !== "failed" && (
              <p className="mt-2 text-xs leading-5 text-muted-foreground tabular-nums">
                {run.framesUsed} of {run.framesAvailable} exposures searched.
                {lookup && lookup.status !== "not_needed"
                  ? ` Known-object check: ${lookup.completed} of ${lookup.requested} planned lookups answered${
                      lookup.status === "complete" ? "" : "; unchecked candidates say so"
                    }.`
                  : ""}
              </p>
            )}
          </section>
        )}
        {run && all.length > 0 && (
          <label className="flex cursor-pointer items-center gap-2 text-xs">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={showInsufficient}
              onChange={(event) => setShowInsufficient(event.target.checked)}
            />
            Show insufficient evidence{hidden > 0 ? ` (${hidden} hidden)` : ""}
          </label>
        )}
        {run && (run.status === "complete" || run.status === "incomplete") && visible.length === 0 && (
          <div className="rounded-lg bg-muted/40 p-3">
            <p className="font-medium">{all.length === 0 ? "No Candidates Found" : "No Candidates Shown"}</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {all.length === 0
                ? "No moving-source candidates were found in the searched exposures. You can still inspect the region’s images."
                : "Only tracks with insufficient evidence were found. Enable the option above to see them."}
            </p>
          </div>
        )}
        <ul className="flex flex-col gap-2">
          {visible.map((candidate) => (
            <li key={candidate.id}>
              <button
                type="button"
                aria-current={selected === candidate.id || undefined}
                className="w-full rounded-lg border border-border p-3 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring aria-[current]:border-primary aria-[current]:bg-muted/40"
                onClick={() => {
                  onSelect(candidate);
                }}
              >
                <span className="flex items-start gap-2">
                  <span className="flex min-w-0 flex-1 items-center gap-2 font-medium">
                    <span
                      aria-hidden="true"
                      className="size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: STATUS_COLORS[candidate.status] }}
                    />
                    {candidateLabel(candidate)}
                  </span>
                  <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground capitalize">
                    {candidate.priority} priority
                  </span>
                  <ChevronRightIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </span>
                <CandidatePosition candidate={candidate} />
                <span className="mt-2 block text-xs text-muted-foreground tabular-nums">
                  {candidate.detectionCount} detections · {formatSpeed(candidate.speedArcsecHr)} ·{" "}
                  {candidate.motionSignificance.toFixed(0)}σ motion
                </span>
                <span className="mt-1 block text-xs text-muted-foreground">{knownLabel(candidate)}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </ScrollArea>
  );
}
