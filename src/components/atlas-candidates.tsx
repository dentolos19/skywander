import { ScanSearchIcon } from "lucide-react";
import { useState } from "react";

import { formatSpeed } from "#/components/atlas-candidate-popup";
import { AtlasPanel } from "#/components/atlas-panel";
import { Button } from "#/components/ui/button";
import { Popover, PopoverTrigger } from "#/components/ui/popover";
import { ScrollArea } from "#/components/ui/scroll-area";
import {
  type Candidate,
  CANDIDATE_NOTICE,
  candidateLabel,
  knownLabel,
  type RegionCandidates,
  STATUS_COLORS,
} from "#/lib/atlas/candidates";

const RUN_TITLES = {
  complete: "Search Complete",
  incomplete: "Search Incomplete",
  skipped: "Search Skipped",
  failed: "Search Failed",
};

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
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" disabled={!initialized}>
          <ScanSearchIcon /> Candidates
        </Button>
      </PopoverTrigger>
      <AtlasPanel
        className="h-[min(36rem,var(--radix-popover-content-available-height),calc(100svh-2rem))]"
        title="Candidates"
        description={CANDIDATE_NOTICE}
      >
        <ScrollArea className="min-h-0 flex-1" type="always">
          <div className="flex flex-col gap-4 pt-4 pr-3 pb-1 text-sm">
            {!hasRegion && (
              <p className="text-muted-foreground">
                Open a region with published imagery from Analysis or Regions to see its candidates.
              </p>
            )}
            {hasRegion && error && (
              <div role="alert">
                <p>{error}</p>
                <Button size="sm" variant="outline" className="mt-2" onClick={onRetry}>
                  Retry
                </Button>
              </div>
            )}
            {hasRegion && !error && !data && <p className="text-muted-foreground">Loading candidates…</p>}
            {hasRegion && !error && data && !run && (
              <p role="status">
                This region was processed before automated detection existed, so it was not searched. Load the region
                again from Analysis to search it.
              </p>
            )}
            {run && (
              <section className="rounded-lg border bg-background/40 p-3" aria-label="Detection run">
                <p className="font-medium" role="status">
                  {RUN_TITLES[run.status]}
                </p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">{run.message}</p>
                {run.status !== "skipped" && run.status !== "failed" && (
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">
                    {all.length} moving-track {all.length === 1 ? "candidate" : "candidates"} from {run.framesUsed} of{" "}
                    {run.framesAvailable} exposures.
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
              <p className="text-muted-foreground">
                {all.length === 0
                  ? "No moving-source candidates were found in the searched exposures."
                  : "Only tracks with insufficient evidence were found."}
              </p>
            )}
            <ul className="flex flex-col gap-2">
              {visible.map((candidate) => (
                <li key={candidate.id}>
                  <button
                    type="button"
                    aria-current={selected === candidate.id || undefined}
                    className="w-full rounded-md border p-3 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-[current]:border-primary"
                    onClick={() => {
                      setOpen(false);
                      onSelect(candidate);
                    }}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-2 font-medium">
                        <span
                          aria-hidden="true"
                          className="size-2 shrink-0 rounded-full"
                          style={{ backgroundColor: STATUS_COLORS[candidate.status] }}
                        />
                        {candidateLabel(candidate)}
                      </span>
                      <span className="shrink-0 rounded border px-1.5 py-0.5 text-[0.6875rem] uppercase">
                        {candidate.priority}
                      </span>
                    </span>
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {formatSpeed(candidate.speedArcsecHr)} · {candidate.detectionCount} detections ·{" "}
                      {candidate.motionSignificance.toFixed(0)}σ motion · score {candidate.anomalyScore.toFixed(2)}
                    </span>
                    <span className="block text-xs text-muted-foreground">{knownLabel(candidate)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </ScrollArea>
      </AtlasPanel>
    </Popover>
  );
}
