import { AlertCircleIcon, ChevronRightIcon, ScanSearchIcon } from "lucide-react";
import { useState } from "react";

import { formatSpeed } from "#/components/atlas-candidate-popup";
import { SkyPanel } from "#/components/sky-panel";
import { Button } from "#/components/ui/button";
import { Popover, PopoverTrigger } from "#/components/ui/popover";
import { ScrollArea } from "#/components/ui/scroll-area";
import { Skeleton } from "#/components/ui/skeleton";
import { candidateAnchor } from "#/lib/atlas/candidate-layout";
import {
  type Candidate,
  CANDIDATE_NOTICE,
  candidateLabel,
  knownLabel,
  type RegionCandidates,
  STATUS_COLORS,
} from "#/lib/atlas/candidates";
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
  initialized,
  hasRegion,
  data,
  error,
  selected,
  showInsufficient,
  setShowInsufficient,
  onSelect,
  onRetry,
}: {
  initialized: boolean;
  hasRegion: boolean;
  data: RegionCandidates | null;
  error: string;
  selected?: string;
  showInsufficient: boolean;
  setShowInsufficient: (value: boolean) => void;
  onSelect: (candidate: Candidate) => void;
  onRetry: () => void;
}) {
  const [open, setOpen] = useState(false);
  const all = data?.candidates ?? [];
  const visible = all.filter((item) => showInsufficient || item.status !== "insufficient_evidence");
  const hidden = all.length - visible.length;
  const run = data?.run;
  const lookup = run?.knownLookup;
  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (value) walkthroughAction("candidates-open");
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="outline" disabled={!initialized} data-walkthrough="candidates">
          <ScanSearchIcon /> Candidates
        </Button>
      </PopoverTrigger>
      <SkyPanel
        className="h-[min(36rem,var(--radix-popover-content-available-height),calc(100svh-2rem))]"
        title="Candidates"
        description={CANDIDATE_NOTICE}
      >
        <ScrollArea className="min-h-0 flex-1" type="always">
          <div className="flex flex-col gap-4 pt-4 pr-3 pb-1 text-sm">
            {!hasRegion && (
              <div className="rounded-lg bg-muted/40 p-3">
                <p className="font-medium">Choose A Region</p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  Open a region with published imagery from Analysis → Regions to see its candidates.
                </p>
              </div>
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
            {hasRegion && !error && data && !run && (
              <div role="status" className="rounded-lg bg-muted/40 p-3">
                <p className="font-medium">Region Not Searched</p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  This generation predates automated detection. Run a new analysis to search it.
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
                      setOpen(false);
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
      </SkyPanel>
    </Popover>
  );
}
