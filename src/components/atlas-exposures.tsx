import { Effect } from "effect";
import { useEffect, useState } from "react";

import { ExposureComparison } from "#/components/atlas-exposure-comparison";
import {
  ExposureControls,
  exposureDate,
  ExposureFacts,
  ExposureImage,
  ExposureNotes,
  ExposurePanel,
} from "#/components/atlas-exposure-player";
import { Button } from "#/components/ui/button";
import { Skeleton } from "#/components/ui/skeleton";
import { useExposurePlayback } from "#/hooks/use-exposure-playback";
import { ExposureSequence } from "#/lib/atlas/exposures";
import { getJson } from "#/lib/client";

function exposureTime(value: string) {
  return value.replace("T", " ").replace(/(?:Z|\+00:00)$/, " UTC");
}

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
        Shown time span (UTC): {exposureDate(first)}
        {first !== last ? ` – ${exposureDate(last)}` : ""}.
      </p>
    </div>
  );
}

export function AtlasExposures({
  requestId,
  snapshot,
  onClose,
}: {
  requestId: string;
  snapshot: string;
  onClose: () => void;
}) {
  const [sequence, setSequence] = useState<ExposureSequence | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [comparing, setComparing] = useState(false);
  const frames = sequence?.available ? sequence.frames : [];
  const playback = useExposurePlayback(frames.length);
  const frame = frames[playback.index];
  const url = `/api/sky/region-requests/${encodeURIComponent(requestId)}/exposures`;

  useEffect(
    () =>
      Effect.runCallback(
        getJson(
          ExposureSequence,
          `${url}?${new URLSearchParams({ snapshot })}`,
          "Exposure details could not be loaded.",
        ).pipe(
          Effect.tap((data) => Effect.sync(() => setSequence(data))),
          Effect.catch((cause) => Effect.sync(() => setError(cause.message))),
        ),
      ),
    [url, snapshot, attempt],
  );

  const src = sequence ? `${url}/image?${new URLSearchParams({ generation: sequence.generation })}` : "";

  return (
    <ExposurePanel
      closeLabel="Close Exposures"
      description="Compare individual observations at their recorded times. The date timeline shows cumulative images."
      label="Region Exposures"
      onClose={onClose}
      title="Region Exposures"
    >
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
            Exposure images are unavailable for this generation. Try another date range through Regions → New Region.
            Images require usable observations.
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
                  playback.reset();
                  setComparing(true);
                }}
              >
                Compare Two
              </Button>
            </div>
          )}
          {comparing ? (
            <ExposureComparison sequence={sequence} src={src} />
          ) : (
            <>
              <ExposureControls
                frames={frames}
                id="region-exposure"
                pauseLabel="Pause Playback"
                playback={playback}
                playLabel="Play Exposures"
              >
                <ExposureSummary
                  available={sequence.frames_available}
                  examined={sequence.frames_examined}
                  frames={frames}
                  total={sequence.frames_total}
                />
              </ExposureControls>
              <div className="flex flex-col gap-3 p-4 text-sm">
                <figure>
                  <ExposureImage
                    alt="Aligned SPHEREx sky image for the selected exposure."
                    aspectRatio={`${sequence.width} / ${sequence.height}`}
                    playback={playback}
                    src={src}
                  />
                  <figcaption
                    className="mt-2 text-xs text-muted-foreground"
                    aria-live={playback.playing ? "off" : "polite"}
                  >
                    <time dateTime={frame.t} title={exposureTime(frame.t)}>
                      {exposureDate(frame.t)} UTC
                    </time>
                    .
                  </figcaption>
                </figure>
                <ExposureFacts frame={frame} />
                <ExposureNotes frame={frame} time={exposureTime(frame.t)}>
                  <p>Some observations cannot be prepared, and processing limits can leave the sequence incomplete.</p>
                  <p>Exposures share a sky grid and brightness stretch. Checkerboard areas have no usable data.</p>
                  <p>
                    The wavelength range describes central wavelengths across the usable overlap. Wavelength varies
                    across pixels and exposures, so brightness differences may be spectral. These images are for visual
                    comparison, not calibrated photometry.
                  </p>
                </ExposureNotes>
              </div>
            </>
          )}
        </>
      )}
    </ExposurePanel>
  );
}
