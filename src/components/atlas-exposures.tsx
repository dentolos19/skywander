import { Effect } from "effect";
import { ChevronLeftIcon, ChevronRightIcon, PauseIcon, PlayIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { ExposureComparison } from "#/components/atlas-exposure-comparison";
import { Button } from "#/components/ui/button";
import { Label } from "#/components/ui/label";
import { ScrollArea } from "#/components/ui/scroll-area";
import { Skeleton } from "#/components/ui/skeleton";
import { ExposureSequence } from "#/lib/atlas/exposures";
import { getJson } from "#/lib/client";

function exposureTime(value: string) {
  return value.replace("T", " ").replace(/(?:Z|\+00:00)$/, " UTC");
}

const date = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "medium",
  hourCycle: "h23",
  timeZone: "UTC",
});

export function ExposureSummary({
  available,
  examined,
  frames,
  total,
}: {
  available?: number;
  examined?: number;
  frames: Extract<ExposureSequence, { available: true }>["frames"];
  total: number;
}) {
  const times = frames.map((frame) => Date.parse(frame.t));
  const first = Math.min(...times);
  const last = Math.max(...times);

  return (
    <div className="space-y-1 text-xs leading-5 text-muted-foreground">
      <p>
        Showing {frames.length} of {total} prepared {total === 1 ? "exposure" : "exposures"}.
        {frames.length < total ? " The shown frames are sampled." : ""}
      </p>
      <p>
        {available === undefined
          ? `The total observation count for this request was not recorded${examined === undefined ? "; these may be a subset" : `; at least ${examined} were attempted`}.`
          : examined === undefined
            ? `${available} observations were in this request; the number attempted was not recorded.`
            : `Saved progress records attempts for at least ${examined} of ${available} observations in this request.`}
        {available !== undefined && frames.length < available ? " Playback shows a subset of these observations." : ""}
      </p>
      <p>
        Shown time span (UTC): {date.format(new Date(first))}
        {first !== last ? ` – ${date.format(new Date(last))}` : ""}.
      </p>
    </div>
  );
}

export function AtlasExposures({
  requestId,
  snapshot,
  generation,
  onClose,
}: {
  requestId: string;
  snapshot?: string;
  generation?: string;
  onClose: () => void;
}) {
  return (
    <ExposurePanel
      key={`${requestId}/${snapshot ?? ""}/${generation ?? ""}`}
      requestId={requestId}
      snapshot={snapshot}
      generation={generation}
      onClose={onClose}
    />
  );
}

function ExposurePanel({
  requestId,
  snapshot,
  generation,
  onClose,
}: {
  requestId: string;
  snapshot?: string;
  generation?: string;
  onClose: () => void;
}) {
  const [sequence, setSequence] = useState<ExposureSequence | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [imageAttempt, setImageAttempt] = useState(0);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [reduced, setReduced] = useState(false);
  const close = useRef<HTMLButtonElement>(null);
  const url = `/api/sky/region-requests/${encodeURIComponent(requestId)}/exposures`;

  useEffect(() => {
    close.current?.focus();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams();
    if (snapshot) params.set("snapshot", snapshot);
    else if (generation) params.set("generation", generation);
    const cancel = Effect.runCallback(
      Effect.gen(function* () {
        const data = yield* getJson(
          ExposureSequence,
          `${url}${params.size ? `?${params}` : ""}`,
          "Exposure details could not be loaded.",
        );
        if (!cancelled) setSequence(data);
      }).pipe(
        Effect.catch((cause) =>
          Effect.sync(() => {
            if (!cancelled) setError(cause.message);
          }),
        ),
      ),
    );
    return () => {
      cancelled = true;
      cancel();
    };
  }, [url, snapshot, generation, attempt]);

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

  const frames = sequence?.available ? sequence.frames : [];
  const frame = frames[index];
  useEffect(() => {
    if (!playing || !imageLoaded || reduced || frames.length < 2) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setIndex((current) => (current + 1) % frames.length);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [playing, imageLoaded, reduced, frames.length]);

  const select = (value: number) => {
    setPlaying(false);
    setIndex(value);
  };

  return (
    <section
      className="dark absolute top-32 right-4 bottom-28 z-40 flex w-[min(28rem,calc(100%-2rem))] flex-col overflow-hidden rounded-lg border bg-card text-card-foreground shadow-xl sm:top-16 sm:bottom-20 [@media(max-height:500px)]:top-2 [@media(max-height:500px)]:bottom-2"
      aria-label="Region Exposures"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <header className="flex shrink-0 items-start justify-between gap-3 border-b p-4">
        <div>
          <h2 className="text-lg font-semibold">Region Exposures</h2>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Compare individual observations at their recorded times. The date timeline shows cumulative images.
          </p>
        </div>
        <Button ref={close} variant="ghost" size="icon-sm" aria-label="Close Exposures" onClick={onClose}>
          <XIcon />
        </Button>
      </header>
      <ScrollArea className="min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]]:overscroll-contain">
        {!sequence && !error && (
          <div className="space-y-3 p-4" role="status">
            <p className="text-sm text-muted-foreground">Loading exposure details…</p>
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-8 w-2/3" />
            <Skeleton className="h-48 w-full" />
          </div>
        )}
        {error && (
          <div className="space-y-2 p-4 text-sm" role="alert">
            <p className="font-medium">Couldn’t Load Exposures</p>
            <p className="text-muted-foreground">{error}</p>
            <Button
              variant="outline"
              className="mt-2"
              onClick={() => {
                setError("");
                setAttempt((value) => value + 1);
              }}
            >
              Retry
            </Button>
          </div>
        )}
        {sequence && !sequence.available && (
          <div className="space-y-2 p-4 text-sm" role="status">
            <p className="font-medium">No Exposure Images Yet</p>
            <p className="text-muted-foreground">
              Exposure images are unavailable for this generation. Use Regions → New Region → Load Region to request a
              compatible version. Images can still be unavailable when there are too few usable observations.
            </p>
          </div>
        )}
        {sequence?.available && frame && (
          <>
            {frames.length > 1 && (
              <div className="grid grid-cols-2 gap-2 border-b p-4" role="group" aria-label="Exposure view">
                <Button
                  type="button"
                  variant={comparing ? "outline" : "default"}
                  aria-pressed={!comparing}
                  onClick={() => setComparing(false)}
                >
                  Playback
                </Button>
                <Button
                  type="button"
                  variant={comparing ? "default" : "outline"}
                  aria-pressed={comparing}
                  onClick={() => {
                    setPlaying(false);
                    setImageLoaded(false);
                    setImageFailed(false);
                    setComparing(true);
                  }}
                >
                  Compare Two
                </Button>
              </div>
            )}
            {comparing ? (
              <ExposureComparison
                sequence={sequence}
                src={`${url}/image?${new URLSearchParams({ generation: sequence.generation })}`}
              />
            ) : (
              <>
                <div className="flex flex-col gap-3 border-b p-4">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="region-exposure">Exposure Date (UTC)</Label>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {index + 1} / {frames.length}
                    </span>
                  </div>
                  <select
                    id="region-exposure"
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
                      disabled={!imageLoaded || imageFailed || reduced || frames.length < 2}
                      aria-pressed={playing}
                      onClick={() => setPlaying((value) => !value)}
                    >
                      {playing ? <PauseIcon /> : <PlayIcon />}
                      {playing ? "Pause Playback" : "Play Exposures"}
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
                  <ExposureSummary
                    available={sequence.frames_available}
                    examined={sequence.frames_examined}
                    frames={frames}
                    total={sequence.frames_total}
                  />
                </div>
                <div className="flex flex-col gap-3 p-4 text-sm">
                  <figure>
                    <div
                      className="relative mx-auto w-[min(100%,45svh)] overflow-hidden rounded-md border"
                      style={{
                        aspectRatio: `${sequence.width} / ${sequence.height}`,
                        backgroundImage: "conic-gradient(#253246 25%,#101927 0 50%,#253246 0 75%,#101927 0)",
                        backgroundSize: "16px 16px",
                      }}
                    >
                      <img
                        key={imageAttempt}
                        src={`${url}/image?${new URLSearchParams({ generation: sequence.generation })}`}
                        alt="Aligned SPHEREx sky image for the selected exposure."
                        className="absolute top-0 left-0 h-full max-w-none"
                        style={{
                          width: `${frames.length * 100}%`,
                          transform: `translateX(-${(index * 100) / frames.length}%)`,
                          imageRendering: "pixelated",
                          visibility: imageLoaded ? "visible" : "hidden",
                        }}
                        onLoad={() => {
                          setImageLoaded(true);
                          setImageFailed(false);
                        }}
                        onError={() => {
                          setImageLoaded(false);
                          setImageFailed(true);
                          setPlaying(false);
                        }}
                      />
                      {!imageLoaded && !imageFailed && (
                        <div className="absolute inset-0" role="status">
                          <Skeleton className="h-full w-full rounded-none" />
                          <span className="sr-only">Loading exposure images…</span>
                        </div>
                      )}
                      {imageFailed && (
                        <div
                          className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background p-4 text-center"
                          role="alert"
                        >
                          <p>Exposure images could not be loaded.</p>
                          <Button
                            variant="outline"
                            onClick={() => {
                              setImageFailed(false);
                              setImageAttempt((value) => value + 1);
                            }}
                          >
                            Retry Images
                          </Button>
                        </div>
                      )}
                    </div>
                    <figcaption className="mt-2 text-xs text-muted-foreground" aria-live={playing ? "off" : "polite"}>
                      <time dateTime={frame.t} title={exposureTime(frame.t)}>
                        {date.format(new Date(frame.t))} UTC
                      </time>
                      .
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
                  {frame.coverage === 0 && (
                    <p className="text-xs text-amber-300" role="status">
                      This exposure has no usable pixels.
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
                      <p>Exact observation time: {exposureTime(frame.t)}.</p>
                      <p>{((1 - frame.coverage) * 100).toFixed(0)}% of pixels are missing or masked.</p>
                      <p>
                        Some observations cannot be prepared, and processing limits can leave the sequence incomplete.
                      </p>
                      <p>Exposures share a sky grid and brightness stretch. Checkerboard areas have no usable data.</p>
                      <p>
                        The wavelength range describes central wavelengths across the usable overlap. Wavelength varies
                        across pixels and exposures, so brightness differences may be spectral. These images are for
                        visual comparison, not calibrated photometry.
                      </p>
                    </div>
                  </details>
                </div>
              </>
            )}
          </>
        )}
      </ScrollArea>
    </section>
  );
}
