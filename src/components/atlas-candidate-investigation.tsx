import { ChevronLeftIcon, ChevronRightIcon, PauseIcon, PlayIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "#/components/ui/button";
import { Label } from "#/components/ui/label";
import { ScrollArea } from "#/components/ui/scroll-area";
import { Skeleton } from "#/components/ui/skeleton";
import { type Candidate, candidateLabel } from "#/lib/atlas/candidates";

const date = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "medium",
  hourCycle: "h23",
  timeZone: "UTC",
});

export function AtlasCandidateInvestigation({
  candidate,
  requestId,
  generation,
  onClose,
}: {
  candidate: Candidate;
  requestId: string;
  generation: string;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [reduced, setReduced] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const close = useRef<HTMLButtonElement>(null);
  const cutouts = candidate.evidence.cutouts?.available ? candidate.evidence.cutouts : null;
  const frames = cutouts?.frames ?? [];
  const frame = frames[index];
  const size = cutouts?.size ?? 1;
  const available = Boolean(cutouts?.available && frame && cutouts.size);
  const url = `/api/sky/region-requests/${requestId}/candidates/${candidate.id}/cutouts?generation=${generation}`;
  useEffect(() => {
    close.current?.focus();
  }, []);
  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const change = () => {
      setReduced(preference.matches);
      if (preference.matches) setPlaying(false);
    };
    const visibility = () => {
      if (document.hidden) setPlaying(false);
    };
    change();
    preference.addEventListener("change", change);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      preference.removeEventListener("change", change);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);
  useEffect(() => {
    if (!playing || !loaded || reduced || frames.length < 2) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setIndex((current) => (current + 1) % frames.length);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [playing, loaded, reduced, frames.length]);
  const select = (value: number) => {
    setPlaying(false);
    setIndex(value);
  };
  return (
    <section
      className="dark absolute top-32 right-4 bottom-28 z-40 flex w-[min(28rem,calc(100%-2rem))] flex-col overflow-hidden rounded-lg border bg-card text-card-foreground shadow-xl sm:top-16 sm:bottom-20 [@media(max-height:500px)]:top-2 [@media(max-height:500px)]:bottom-2"
      aria-label="Candidate Investigation"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <header className="flex shrink-0 items-start justify-between gap-3 border-b p-4">
        <div>
          <h2 className="text-lg font-semibold">Investigate Exposures</h2>
          <p className="mt-1 text-xs text-muted-foreground">{candidateLabel(candidate)} · No confirmed discovery.</p>
        </div>
        <Button ref={close} variant="ghost" size="icon-sm" aria-label="Close Investigation" onClick={onClose}>
          <XIcon />
        </Button>
      </header>
      <ScrollArea className="min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]]:overscroll-contain">
        {available && (
          <div className="flex shrink-0 flex-col gap-3 border-b p-4">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="candidate-exposure">Exposure Date (UTC)</Label>
              <span className="text-xs text-muted-foreground tabular-nums">
                {index + 1} / {frames.length}
              </span>
            </div>
            <select
              id="candidate-exposure"
              value={index}
              onChange={(event) => select(Number(event.target.value))}
              className="h-9 w-full rounded-md border bg-background px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring"
            >
              {frames.map((item, position) => (
                <option key={item.observation_id} value={position}>
                  {date.format(new Date(item.t))}
                  {item.coverage === 0 ? " · No Coverage" : ""}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="icon-sm"
                aria-label="Previous Exposure"
                disabled={index === 0}
                onClick={() => select(index - 1)}
              >
                <ChevronLeftIcon />
              </Button>
              <Button
                variant="outline"
                className="flex-1"
                disabled={!loaded || failed || reduced || frames.length < 2}
                aria-pressed={playing}
                onClick={() => setPlaying(!playing)}
              >
                {playing ? <PauseIcon /> : <PlayIcon />}
                {playing ? "Pause Blink" : "Start Blink"}
              </Button>
              <Button
                variant="outline"
                size="icon-sm"
                aria-label="Next Exposure"
                disabled={index === frames.length - 1}
                onClick={() => select(index + 1)}
              >
                <ChevronRightIcon />
              </Button>
            </div>
            {reduced && (
              <p className="text-xs text-muted-foreground">
                Reduced motion is enabled. Use the arrows to step through exposures.
              </p>
            )}
          </div>
        )}
        {!available ? (
          <div className="space-y-2 p-4 text-sm" role="status">
            <p className="font-medium">No Exposure Images Yet</p>
            <p className="text-muted-foreground">
              Exposure cutouts are unavailable for this generation. Use Analysis → New Analysis → Run Analysis to
              request a compatible version. Candidate evidence may still be unavailable if there are too few usable
              observations.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3 p-4 text-sm">
            <figure>
              <div
                className="relative mx-auto aspect-square w-[min(100%,45svh)] overflow-hidden rounded-md border"
                style={{
                  backgroundImage: "conic-gradient(#253246 25%,#101927 0 50%,#253246 0 75%,#101927 0)",
                  backgroundSize: "16px 16px",
                }}
              >
                <img
                  key={attempt}
                  src={url}
                  alt={`Sky-aligned SPHEREx exposure at ${date.format(new Date(frame.t))} UTC.`}
                  className="absolute top-0 left-0 h-full max-w-none"
                  style={{
                    width: `${frames.length * 100}%`,
                    transform: `translateX(-${(index * 100) / frames.length}%)`,
                    imageRendering: "pixelated",
                    visibility: loaded ? "visible" : "hidden",
                  }}
                  onLoad={() => {
                    setLoaded(true);
                    setFailed(false);
                  }}
                  onError={() => {
                    setLoaded(false);
                    setFailed(true);
                    setPlaying(false);
                  }}
                />
                {loaded &&
                  frame.marker_x >= 0 &&
                  frame.marker_x < size &&
                  frame.marker_y >= 0 &&
                  frame.marker_y < size && (
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-rose-300 ${frame.detected ? "" : "border-dashed"}`}
                      style={{
                        left: `${((frame.marker_x + 0.5) / size) * 100}%`,
                        top: `${((frame.marker_y + 0.5) / size) * 100}%`,
                      }}
                    />
                  )}
                {!loaded && !failed && (
                  <div className="absolute inset-0" role="status">
                    <Skeleton className="h-full w-full rounded-none" />
                    <span className="sr-only">Loading exposure images…</span>
                  </div>
                )}
                {failed && (
                  <div
                    className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background p-4 text-center"
                    role="alert"
                  >
                    <p>Exposure images could not be loaded.</p>
                    <Button
                      variant="outline"
                      onClick={() => {
                        setFailed(false);
                        setAttempt((value) => value + 1);
                      }}
                    >
                      Retry Images
                    </Button>
                  </div>
                )}
              </div>
              <figcaption className="mt-2 text-xs text-muted-foreground" aria-live={playing ? "off" : "polite"}>
                <time dateTime={frame.t} title={frame.t}>
                  {date.format(new Date(frame.t))} UTC
                </time>
                .{" "}
                {frame.detected
                  ? "Circle marks a measured detection."
                  : "Dashed circle marks the fitted position; no detection in this exposure."}
              </figcaption>
            </figure>
            <dl className="grid grid-cols-2 gap-3 border-t pt-3">
              <div>
                <dt className="text-xs text-muted-foreground">Usable Coverage</dt>
                <dd className="mt-1 font-medium tabular-nums">{(frame.coverage * 100).toFixed(0)}%</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Wavelength Range</dt>
                <dd className="mt-1 font-medium tabular-nums">
                  {frame.wavelength_min_um === null || frame.wavelength_max_um === null
                    ? "Unavailable"
                    : `${frame.wavelength_min_um.toFixed(3)}–${frame.wavelength_max_um.toFixed(3)} µm`}
                </dd>
              </div>
            </dl>
            {(frame.coverage === 0 || !frame.target_covered) && (
              <p className="text-xs text-amber-300" role="status">
                {frame.coverage === 0
                  ? "This exposure has no usable pixels."
                  : "The candidate position has no usable pixels."}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              Brightness differences can reflect wavelength as well as change.
            </p>
            <details className="border-t pt-3 text-xs text-muted-foreground">
              <summary className="cursor-pointer rounded-sm font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
                About These Images
              </summary>
              <div className="mt-2 space-y-2 leading-5">
                <p>Exact observation time: {frame.t}.</p>
                <p>{((1 - frame.coverage) * 100).toFixed(0)}% of pixels are missing or masked.</p>
                <p>
                  Showing {frames.length} of {cutouts?.frames_total} exposures around this track.{" "}
                  {frames.length < (cutouts?.frames_total ?? 0)
                    ? "The sequence is sampled; some exposures are omitted."
                    : ""}{" "}
                  Scale: {cutouts?.scale_arcsec?.toFixed(2)}″ per image pixel.
                </p>
                <p>
                  North is up and east is left. Every exposure uses the same sky coordinates, registration correction,
                  and brightness stretch. Checkerboard areas have no usable data.
                </p>
                <p>
                  The wavelength range describes central wavelengths across the usable overlap. Wavelength varies across
                  pixels and between exposures. Brightness differences can be spectral; compare positions to investigate
                  motion.
                </p>
              </div>
            </details>
          </div>
        )}
      </ScrollArea>
    </section>
  );
}
