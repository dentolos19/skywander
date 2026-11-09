import { Effect, Schema } from "effect";
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, SparklesIcon, XIcon } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useState } from "react";

import { Button } from "#/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "#/components/ui/popover";
import { ScrollArea } from "#/components/ui/scroll-area";
import {
  type CandidateDetail,
  CandidateDetail as CandidateDetailSchema,
  type CandidateSummary,
  CandidateSummary as CandidateSummarySchema,
  STATUS_LABELS,
} from "#/lib/atlas/candidates";
import { getJson } from "#/lib/atlas/client";

const MARKER = { prediction: "#7dd3fc", detection: "#fbbf24", track: "#f472b6" };
const PRIORITY_CLASS = {
  high: "bg-amber-400 text-black",
  medium: "bg-sky-400 text-black",
  low: "bg-zinc-600 text-white",
};

function speed(value: number) {
  return value < 10 ? `${value.toFixed(2)}″/hr` : `${value.toFixed(0)}″/hr`;
}

function RuleLabel({ rule }: { rule: string }) {
  return <>{rule.replaceAll("_", " ")}</>;
}

export function AtlasCandidates({
  selected,
  onSelect,
  onLocate,
}: {
  selected?: string;
  onSelect: (id?: string) => void;
  onLocate: (position: { ra: number; dec: number; fov: number }) => void;
}) {
  const [open, setOpen] = useState(false);
  const [candidates, setCandidates] = useState<CandidateSummary[]>();
  const [error, setError] = useState<string>();
  const [showInsufficient, setShowInsufficient] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!open && !selected) return;
    const cancel = Effect.runCallback(
      getJson(
        Schema.mutable(Schema.Array(CandidateSummarySchema)),
        "/api/sky/candidates",
        "Candidates are temporarily unavailable.",
      ).pipe(
        Effect.map((data) => {
          setCandidates(data);
          setError(undefined);
        }),
        Effect.catch((failure) => Effect.sync(() => setError(failure.message))),
      ),
    );
    return () => cancel();
  }, [open, selected, attempt]);

  const visible = (candidates ?? []).filter((c) => showInsufficient || c.status !== "insufficient_evidence");
  const hidden = (candidates?.length ?? 0) - visible.length;
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline">
            <SparklesIcon />
            Discoveries
          </Button>
        </PopoverTrigger>
        <PopoverContent
          className="dark w-96 max-w-[calc(100vw-2rem)] p-4"
          align="start"
          side="top"
          sideOffset={8}
          collisionPadding={16}
        >
          <PopoverHeader>
            <PopoverTitle>Discoveries</PopoverTitle>
            <PopoverDescription>
              Automated candidates are possible moving sources that need investigation. None is a confirmed discovery.
            </PopoverDescription>
          </PopoverHeader>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={showInsufficient}
              onChange={(event) => setShowInsufficient(event.target.checked)}
            />
            Show insufficient evidence{hidden > 0 && !showInsufficient ? ` (${hidden} hidden)` : ""}
          </label>
          {error && (
            <div role="alert" className="text-sm">
              <p>{error}</p>
              <Button size="sm" variant="outline" className="mt-2" onClick={() => setAttempt((n) => n + 1)}>
                Retry
              </Button>
            </div>
          )}
          {!error && candidates && visible.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No candidates yet. They appear after a moving-object region has three or more published exposures.
            </p>
          )}
          {!error && !candidates && <p className="text-sm text-muted-foreground">Loading candidates…</p>}
          <ScrollArea className="max-h-[50svh]">
            <ul className="flex flex-col gap-2 pr-3">
              {visible.map((candidate) => (
                <li key={candidate.id}>
                  <button
                    type="button"
                    className="w-full rounded-md border p-3 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    onClick={() => {
                      setOpen(false);
                      onSelect(candidate.id);
                    }}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="font-medium">{STATUS_LABELS[candidate.status]}</span>
                      <span className={`rounded px-1.5 py-0.5 text-xs uppercase ${PRIORITY_CLASS[candidate.priority]}`}>
                        {candidate.priority}
                      </span>
                    </span>
                    {candidate.knownName && <span className="block text-sm">{candidate.knownName}</span>}
                    <span className="block text-xs text-muted-foreground">
                      {speed(candidate.speedArcsecHr)} · {candidate.detectionCount} exposures ·{" "}
                      {candidate.motionSignificance.toFixed(0)}σ
                    </span>
                    {candidate.explanation[0] && (
                      <span className="block text-xs text-muted-foreground">{candidate.explanation[0]}</span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </ScrollArea>
        </PopoverContent>
      </Popover>
      <Investigation id={selected} onClose={() => onSelect(undefined)} onLocate={onLocate} />
    </>
  );
}

function Investigation({
  id,
  onClose,
  onLocate,
}: {
  id?: string;
  onClose: () => void;
  onLocate: (position: { ra: number; dec: number; fov: number }) => void;
}) {
  const [detail, setDetail] = useState<CandidateDetail>();
  const [error, setError] = useState<string>();
  const [index, setIndex] = useState(0);

  useEffect(() => {
    setDetail(undefined);
    setError(undefined);
    if (!id) return;
    const cancel = Effect.runCallback(
      getJson(CandidateDetailSchema, `/api/sky/candidates/${id}`, "This candidate is unavailable.").pipe(
        Effect.map((data) => {
          setDetail(data);
          // Start on the first exposure that actually detected it.
          const first = data.frames.findIndex((frame) =>
            data.evidence.detections.some((d) => d.observation_id === frame.id),
          );
          setIndex(Math.max(first, 0));
          onLocate({ ra: data.ra, dec: data.dec, fov: 0.6 });
        }),
        Effect.catch((failure) => Effect.sync(() => setError(failure.message))),
      ),
    );
    return () => cancel();
    // onLocate identity changes with map state and must not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const frame = detail?.frames[index];
  const evidence = detail?.evidence;
  const height = detail?.image.height ?? 1;
  const here = (observation: string) => (item: { observation_id: string }) => item.observation_id === observation;
  return (
    <Dialog.Root open={Boolean(id)} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="atlas-about-overlay" />
        <Dialog.Content
          className="dark atlas-about-dialog bg-card text-card-foreground"
          style={{ width: "min(880px, calc(100% - 32px))" }}
        >
          <div className="flex items-center justify-between gap-4">
            <Dialog.Title className="text-lg font-medium">
              {detail ? STATUS_LABELS[detail.status] : "Candidate"}
              {detail?.knownName ? ` · ${detail.knownName}` : ""}
            </Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="outline" size="icon-sm" aria-label="Close candidate">
                <XIcon />
              </Button>
            </Dialog.Close>
          </div>
          <Dialog.Description className="mt-2 text-sm text-muted-foreground">
            {detail?.notice ?? "Loading evidence…"}
          </Dialog.Description>
          {error && (
            <p role="alert" className="mt-4 text-sm">
              {error}
            </p>
          )}
          {detail && evidence && frame && (
            <div className="mt-4 grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <div>
                <div className="relative aspect-square w-full overflow-hidden rounded-md bg-black">
                  <img
                    src={`/api/sky/frames/${frame.id}`}
                    alt={`Exposure ${index + 1} of ${detail.frames.length}`}
                    className="absolute inset-0 h-full w-full object-fill"
                  />
                  <svg
                    viewBox={`0 0 ${detail.image.width} ${height}`}
                    className="absolute inset-0 h-full w-full"
                    role="img"
                    aria-label="Markers: hollow rings are JPL predictions, filled dots are detections, the line is the fitted track."
                  >
                    {evidence.fit.path
                      .filter((point) => point.covered)
                      .map((point, i, all) => {
                        const next = all[i + 1];
                        return next ? (
                          <line
                            key={point.observation_id}
                            x1={point.x + 0.5}
                            y1={height - point.y - 0.5}
                            x2={next.x + 0.5}
                            y2={height - next.y - 0.5}
                            stroke={MARKER.track}
                            strokeWidth={1.2}
                            strokeOpacity={0.8}
                            vectorEffect="non-scaling-stroke"
                          />
                        ) : null;
                      })}
                    {evidence.predictions.filter(here(frame.id)).map((p) => (
                      <circle
                        key={`${p.name}-${p.observation_id}`}
                        cx={p.x + 0.5}
                        cy={height - p.y - 0.5}
                        r={7}
                        fill="none"
                        stroke={MARKER.prediction}
                        strokeWidth={1.5}
                        vectorEffect="non-scaling-stroke"
                        opacity={p.covered ? 1 : 0.4}
                      />
                    ))}
                    {evidence.detections.filter(here(frame.id)).map((d) => (
                      <circle
                        key={`${d.observation_id}-${d.x}`}
                        cx={d.x + 0.5}
                        cy={height - d.y - 0.5}
                        r={3}
                        fill={MARKER.detection}
                      />
                    ))}
                  </svg>
                </div>
                <div className="mt-2 flex items-center justify-between text-sm">
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label="Previous exposure"
                    disabled={index === 0}
                    onClick={() => setIndex(index - 1)}
                  >
                    <ChevronLeftIcon />
                  </Button>
                  <span>
                    {new Date(frame.observedAt).toUTCString().replace("GMT", "UTC")} · {index + 1}/
                    {detail.frames.length}
                  </span>
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label="Next exposure"
                    disabled={index === detail.frames.length - 1}
                    onClick={() => setIndex(index + 1)}
                  >
                    <ChevronRightIcon />
                  </Button>
                </div>
                <ul className="mt-2 flex flex-wrap gap-x-4 text-xs text-muted-foreground" aria-label="Marker key">
                  <li>
                    <span style={{ color: MARKER.prediction }}>○</span> JPL prediction
                  </li>
                  <li>
                    <span style={{ color: MARKER.detection }}>●</span> Detection
                  </li>
                  <li>
                    <span style={{ color: MARKER.track }}>━</span> Fitted track
                  </li>
                </ul>
                {!evidence.detections.some(here(frame.id)) && (
                  <p className="mt-2 text-xs text-muted-foreground">Not detected in this exposure.</p>
                )}
              </div>
              <div className="flex flex-col gap-4 text-sm">
                <section aria-labelledby="why-flagged">
                  <h3 id="why-flagged" className="font-medium">
                    Why flagged
                  </h3>
                  <ul className="mt-1 list-disc pl-5">
                    {evidence.explanation.map((text) => (
                      <li key={text}>{text}</li>
                    ))}
                  </ul>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Priority {detail.priority} · speed {speed(detail.speedArcsecHr)} ·{" "}
                    {detail.motionSignificance.toFixed(1)}σ · χ²/dof {detail.chi2Dof.toFixed(2)} · ranked by{" "}
                    {detail.ranker}
                    {evidence.known_match.name && evidence.known_match.median_offset_arcsec !== null
                      ? ` · ${evidence.known_match.median_offset_arcsec.toFixed(1)}″ from the JPL prediction`
                      : ""}
                  </p>
                </section>
                <section aria-labelledby="checklist">
                  <h3 id="checklist" className="font-medium">
                    Validation checklist
                  </h3>
                  <ul className="mt-1 flex flex-col gap-1">
                    {evidence.validation.map((rule) => (
                      <li key={rule.rule} className="flex gap-2">
                        <span aria-label={rule.passed ? "Passed" : rule.hard ? "Failed" : "Not matched"}>
                          {rule.passed ? (
                            <CheckIcon className="size-4 text-emerald-400" />
                          ) : (
                            <XIcon className="size-4 text-rose-400" />
                          )}
                        </span>
                        <span>
                          <RuleLabel rule={rule.rule} />
                          {rule.value !== null ? ` (${rule.value})` : ""}
                          {rule.detail && <span className="block text-xs text-muted-foreground">{rule.detail}</span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
                {evidence.soft_warnings.length > 0 && (
                  <p className="text-xs">Warnings: {evidence.soft_warnings.join("; ")}.</p>
                )}
              </div>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
