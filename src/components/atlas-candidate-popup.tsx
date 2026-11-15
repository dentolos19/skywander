import { CheckIcon, ChevronRightIcon, MinusIcon, XIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { Button } from "#/components/ui/button";
import { ScrollArea } from "#/components/ui/scroll-area";
import {
  type Candidate,
  candidateLabel,
  type CandidateRun,
  knownLabel,
  RANKER_LABELS,
  STATUS_COLORS,
} from "#/lib/atlas/candidates";

const WIDTH = 336;
const summaryClass =
  "flex cursor-pointer list-none items-center gap-1.5 rounded-sm py-1 font-semibold focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden";
const time = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "UTC",
});

export function formatSpeed(value: number) {
  return value < 10 ? `${value.toFixed(2)}″/hr` : `${value.toFixed(0)}″/hr`;
}

function topShare(percentile: number) {
  const share = Math.max(1, Math.round((1 - percentile) * 100));
  return `top ${share}% of tracks`;
}

export function AtlasCandidatePopup({
  candidate,
  run,
  notice,
  position,
  bounds,
  onClose,
  onInvestigate,
}: {
  candidate: Candidate;
  run: CandidateRun | null;
  notice: string;
  position: { x: number; y: number };
  bounds: { width: number; height: number };
  onClose: () => void;
  onInvestigate: () => void;
}) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus();
  }, [candidate.id]);
  const { evidence } = candidate;
  const detections = [...evidence.detections].sort((a, b) => a.t.localeCompare(b.t));
  const waves = detections.flatMap((d) => (d.wavelength_um === null ? [] : [d.wavelength_um]));
  const snr = detections.map((d) => d.snr);
  const width = Math.max(0, Math.min(WIDTH, bounds.width - 16));
  const left = Math.max(8, Math.min(bounds.width - width - 8, position.x - width / 2));
  // Open above the source unless the upper half lacks room.
  const below = position.y < bounds.height / 2;
  const topInset = bounds.height < 500 ? 8 : bounds.width < 640 ? 128 : 72;
  const bottomInset = bounds.height < 500 ? 8 : 136;
  const height = Math.max(0, Math.min(408, bounds.height - topInset - bottomInset));
  const top = Math.max(
    topInset,
    Math.min(bounds.height - bottomInset - height, below ? position.y + 18 : position.y - height - 18),
  );
  return (
    <section
      className="dark absolute z-40 flex flex-col overflow-hidden rounded-lg border bg-card text-card-foreground shadow-xl"
      style={{
        left,
        width,
        height,
        top,
      }}
      aria-label="Candidate details"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <header className="flex shrink-0 items-start justify-between gap-2 border-b px-3 py-2">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: STATUS_COLORS[candidate.status] }}
            />
            {candidateLabel(candidate)}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Potential candidate · {candidate.priority} review priority
          </p>
        </div>
        <Button
          ref={close}
          variant="ghost"
          size="icon-sm"
          className="size-10 shrink-0 sm:size-7"
          aria-label="Close candidate details"
          onClick={onClose}
        >
          <XIcon />
        </Button>
      </header>
      <ScrollArea className="min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]]:overscroll-contain" type="auto">
        <div className="flex flex-col gap-3 px-3 py-3 text-xs leading-5">
          <p className="text-muted-foreground">{notice}</p>
          <Button
            variant="outline"
            className="h-10 w-full"
            onClick={onInvestigate}
            disabled={!candidate.evidence.cutouts?.available}
          >
            Inspect Exposure Cutouts
          </Button>
          {!candidate.evidence.cutouts?.available && (
            <p className="text-muted-foreground">
              Exposure images were not published for this search. Load another region or date range and run a new
              search. This track cannot be visually verified.
            </p>
          )}
          <section aria-label="Candidate overview" className="border-t pt-3">
            <h3 className="text-sm font-semibold">Candidate Overview</h3>
            <p className="mt-1 tabular-nums">
              {detections.length} detections{run ? ` in ${run.framesUsed} searched exposures` : ""} ·{" "}
              {formatSpeed(candidate.speedArcsecHr)} · {candidate.motionSignificance.toFixed(1)}σ motion
            </p>
            {detections.length > 0 && (
              <p className="mt-1 text-muted-foreground tabular-nums">
                {time.format(new Date(detections[0].t))} – {time.format(new Date(detections[detections.length - 1].t))}{" "}
                UTC
              </p>
            )}
            <p className="mt-1 text-muted-foreground">{knownLabel(candidate)}</p>
          </section>

          {evidence.soft_warnings.length > 0 && (
            <div className="rounded-lg bg-muted/50 p-3 text-muted-foreground">
              <p className="font-medium text-foreground">Analysis Warnings</p>
              <ul className="mt-1 list-disc space-y-1 pl-4">
                {evidence.soft_warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="divide-y border-t">
            <details className="group py-2">
              <summary className={summaryClass}>
                <ChevronRightIcon
                  className="size-4 shrink-0 text-muted-foreground group-open:rotate-90"
                  aria-hidden="true"
                />
                Why It Was Flagged
              </summary>
              <div className="pt-1 pl-5">
                {evidence.explanation.length > 0 ? (
                  <ul className="list-disc pl-4">
                    {evidence.explanation.map((text) => (
                      <li key={text}>{text}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted-foreground">No explanation was recorded for this candidate.</p>
                )}
                <p className="mt-2">
                  {RANKER_LABELS[candidate.ranker] ?? candidate.ranker} score {candidate.anomalyScore.toFixed(3)} ·{" "}
                  {topShare(candidate.rankPercentile)}
                </p>
                <p className="text-muted-foreground">
                  Isolation Forest {candidate.scores.iforest.toFixed(3)} · Local Outlier Factor{" "}
                  {candidate.scores.lof.toFixed(2)} · Robust z {candidate.scores.robust.toFixed(1)}
                </p>
                <p className="text-muted-foreground">
                  The score orders the review queue. Fixed rules, not the model, decide the status.
                </p>
              </div>
            </details>

            <details className="group py-2">
              <summary className={summaryClass}>
                <ChevronRightIcon
                  className="size-4 shrink-0 text-muted-foreground group-open:rotate-90"
                  aria-hidden="true"
                />
                Validation Rules
              </summary>
              <ul className="flex flex-col gap-2 pt-1 pl-5">
                {evidence.validation.map((rule) => {
                  const state = rule.passed ? "Passed" : rule.hard ? "Failed" : "Not met";
                  return (
                    <li key={rule.rule} className="flex gap-1.5">
                      <span aria-hidden="true" className="mt-0.5 shrink-0">
                        {rule.passed ? (
                          <CheckIcon className="size-3.5 text-emerald-400" />
                        ) : rule.hard ? (
                          <XIcon className="size-3.5 text-rose-400" />
                        ) : (
                          <MinusIcon className="size-3.5 text-muted-foreground" />
                        )}
                      </span>
                      <span className="min-w-0">
                        <span className="sr-only">{state}: </span>
                        <span className="capitalize">{rule.rule.replaceAll("_", " ")}</span>
                        {rule.value !== null ? ` (${rule.value})` : ""}
                        {rule.detail && <span className="block text-muted-foreground">{rule.detail}</span>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </details>

            <details className="group py-2">
              <summary className={summaryClass}>
                <ChevronRightIcon
                  className="size-4 shrink-0 text-muted-foreground group-open:rotate-90"
                  aria-hidden="true"
                />
                Observation Details
              </summary>
              <div className="space-y-2 pt-1 pl-5 text-muted-foreground tabular-nums">
                <p>
                  {evidence.known_match.check === "matched" && evidence.known_match.median_offset_arcsec !== null
                    ? `Median ${evidence.known_match.median_offset_arcsec.toFixed(1)}″ from the JPL prediction. `
                    : ""}
                  {evidence.known_match.checked_exposures} of {detections.length} detections checked against JPL
                  small-body predictions.
                </p>
                {detections.length > 0 && (
                  <p>
                    SNR {Math.min(...snr).toFixed(0)}–{Math.max(...snr).toFixed(0)}
                    {waves.length > 0 ? ` · ${Math.min(...waves).toFixed(3)}–${Math.max(...waves).toFixed(3)} µm` : ""}
                  </p>
                )}
                <p>
                  RA {candidate.ra.toFixed(5)}°, Dec {candidate.dec.toFixed(5)}° at {candidate.referenceEpoch}. χ²/dof{" "}
                  {candidate.chi2Dof.toFixed(2)} · fitted east/north velocity {evidence.fit.vx_arcsec_hr.toFixed(2)} /{" "}
                  {evidence.fit.vy_arcsec_hr.toFixed(2)}″/hr.
                </p>
                {detections.map((detection) => (
                  <p key={detection.observation_id} className="border-t pt-2 break-words">
                    {detection.t} · {detection.observation_id}
                    <br />
                    RA {detection.ra.toFixed(5)}°, Dec {detection.dec.toFixed(5)}° · SNR {detection.snr.toFixed(1)} ·{" "}
                    position uncertainty {detection.sigma_arcsec.toFixed(2)}″
                    {detection.wavelength_um !== null ? ` · ${detection.wavelength_um.toFixed(3)} µm` : ""}.
                    {detection.flags.length > 0 ? ` Flags: ${detection.flags.join(", ")}.` : ""}
                  </p>
                ))}
              </div>
            </details>
          </div>
        </div>
      </ScrollArea>
    </section>
  );
}
