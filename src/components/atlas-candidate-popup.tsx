import { CheckIcon, MinusIcon, XIcon } from "lucide-react";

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
  const { evidence } = candidate;
  const detections = [...evidence.detections].sort((a, b) => a.t.localeCompare(b.t));
  const waves = detections.flatMap((d) => (d.wavelength_um === null ? [] : [d.wavelength_um]));
  const snr = detections.map((d) => d.snr);
  const width = Math.min(WIDTH, bounds.width - 16);
  const left = Math.max(8, Math.min(bounds.width - width - 8, position.x - width / 2));
  // Open above the source unless the upper half lacks room.
  const below = position.y < bounds.height / 2;
  const availableHeight = Math.max(0, (below ? bounds.height - position.y : position.y) - 26);
  return (
    <section
      className="dark absolute z-40 flex flex-col overflow-hidden rounded-lg border bg-card text-card-foreground shadow-xl"
      style={{
        left,
        width,
        height: Math.min(408, availableHeight),
        ...(below
          ? { top: Math.min(bounds.height - 120, position.y + 18) }
          : { bottom: Math.min(bounds.height - 120, bounds.height - position.y + 18) }),
      }}
      aria-label="Candidate details"
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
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
        <Button variant="ghost" size="icon-sm" aria-label="Close candidate details" onClick={onClose}>
          <XIcon />
        </Button>
      </header>
      <ScrollArea className="min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]]:overscroll-contain" type="auto">
        <div className="flex flex-col gap-3 px-3 py-2 text-xs leading-5">
          <Button variant="outline" onClick={onInvestigate}>
            Inspect Exposure Cutouts
          </Button>
          <p className="text-muted-foreground">{notice}</p>

          <section aria-label="Anomaly score">
            <h3 className="font-semibold">Anomaly ranking</h3>
            <p>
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
          </section>

          {evidence.explanation.length > 0 && (
            <section aria-label="Why flagged">
              <h3 className="font-semibold">Why flagged</h3>
              <ul className="list-disc pl-4">
                {evidence.explanation.map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ul>
            </section>
          )}

          <section aria-label="Validation">
            <h3 className="font-semibold">Validation rules</h3>
            <ul className="flex flex-col gap-0.5">
              {evidence.validation.map((rule) => {
                const state = rule.passed ? "Passed" : rule.hard ? "Failed" : "Not met";
                return (
                  <li key={rule.rule} className="flex gap-1.5">
                    <span aria-label={state} className="mt-0.5 shrink-0">
                      {rule.passed ? (
                        <CheckIcon className="size-3.5 text-emerald-400" />
                      ) : rule.hard ? (
                        <XIcon className="size-3.5 text-rose-400" />
                      ) : (
                        <MinusIcon className="size-3.5 text-muted-foreground" />
                      )}
                    </span>
                    <span className="min-w-0">
                      <span className="capitalize">{rule.rule.replaceAll("_", " ")}</span>
                      {rule.value !== null ? ` (${rule.value})` : ""}
                      {rule.detail && <span className="block text-muted-foreground">{rule.detail}</span>}
                    </span>
                  </li>
                );
              })}
            </ul>
            {evidence.soft_warnings.length > 0 && (
              <p className="mt-1 text-amber-300">Warnings: {evidence.soft_warnings.join("; ")}.</p>
            )}
          </section>

          <section aria-label="Known objects">
            <h3 className="font-semibold">Known objects</h3>
            <p>{knownLabel(candidate)}</p>
            <p className="text-muted-foreground">
              {evidence.known_match.check === "matched" && evidence.known_match.median_offset_arcsec !== null
                ? `Median ${evidence.known_match.median_offset_arcsec.toFixed(1)}″ from the JPL prediction. `
                : ""}
              {evidence.known_match.checked_exposures} of {detections.length} exposures checked against JPL small-body
              predictions.
            </p>
          </section>

          <section aria-label="Observations">
            <h3 className="font-semibold">Observations</h3>
            <p>
              {detections.length} detections
              {run ? ` in ${run.framesUsed} searched exposures` : ""} · {formatSpeed(candidate.speedArcsecHr)} ·{" "}
              {candidate.motionSignificance.toFixed(1)}σ motion · χ²/dof {candidate.chi2Dof.toFixed(2)}
            </p>
            {detections.length > 0 && (
              <p className="text-muted-foreground">
                {time.format(new Date(detections[0].t))} – {time.format(new Date(detections[detections.length - 1].t))}{" "}
                UTC · SNR {Math.min(...snr).toFixed(0)}–{Math.max(...snr).toFixed(0)}
                {waves.length > 0 ? ` · ${Math.min(...waves).toFixed(3)}–${Math.max(...waves).toFixed(3)} µm` : ""}
              </p>
            )}
            <p className="text-muted-foreground tabular-nums">
              RA {candidate.ra.toFixed(5)}°, Dec {candidate.dec.toFixed(5)}° at the reference epoch
            </p>
          </section>
        </div>
      </ScrollArea>
    </section>
  );
}
