import {
  ExposureControls,
  exposureDate,
  ExposureFacts,
  ExposureImage,
  ExposureNotes,
  ExposurePanel,
} from "#/components/atlas-exposure-player";
import { useExposurePlayback } from "#/hooks/use-exposure-playback";
import { type Candidate, candidateLabel } from "#/lib/atlas/candidates";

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
  const cutouts = candidate.evidence.cutouts?.available ? candidate.evidence.cutouts : null;
  const frames = cutouts?.frames ?? [];
  const playback = useExposurePlayback(frames.length);
  const frame = frames[playback.index];

  return (
    <ExposurePanel
      closeLabel="Close Investigation"
      description={`${candidateLabel(candidate)} · No confirmed discovery.`}
      label="Candidate Investigation"
      onClose={onClose}
      title="Investigate Exposures"
    >
      {!cutouts ? (
        <div className="space-y-2 p-4 text-sm" role="status">
          <p className="font-medium">No Exposure Images Yet</p>
          <p className="text-muted-foreground">
            Exposure cutouts are unavailable for this candidate. Run Candidate Search for the selected region or try
            another date range. Evidence requires usable observations.
          </p>
        </div>
      ) : (
        <>
          <ExposureControls
            frames={frames}
            id="candidate-exposure"
            pauseLabel="Pause Blink"
            playback={playback}
            playLabel="Start Blink"
          />
          <div className="flex flex-col gap-3 p-4 text-sm">
            <figure>
              <ExposureImage
                alt={`Sky-aligned SPHEREx exposure at ${exposureDate(frame.t)} UTC.`}
                aspectRatio="1 / 1"
                playback={playback}
                src={`/api/sky/region-requests/${requestId}/candidates/${candidate.id}/cutouts?generation=${generation}`}
              >
                {frame.marker_x >= 0 &&
                  frame.marker_x < cutouts.size &&
                  frame.marker_y >= 0 &&
                  frame.marker_y < cutouts.size && (
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-rose-300 ${frame.detected ? "" : "border-dashed"}`}
                      style={{
                        left: `${((frame.marker_x + 0.5) / cutouts.size) * 100}%`,
                        top: `${((frame.marker_y + 0.5) / cutouts.size) * 100}%`,
                      }}
                    />
                  )}
              </ExposureImage>
              <figcaption
                className="mt-2 text-xs text-muted-foreground"
                aria-live={playback.playing ? "off" : "polite"}
              >
                <time dateTime={frame.t} title={frame.t}>
                  {exposureDate(frame.t)} UTC
                </time>
                .{" "}
                {frame.detected
                  ? "Circle marks a measured detection."
                  : "Dashed circle marks the fitted position; no detection in this exposure."}
              </figcaption>
            </figure>
            <ExposureFacts
              frame={frame}
              warning={frame.target_covered ? undefined : "The candidate position has no usable pixels."}
            />
            <ExposureNotes frame={frame} time={frame.t}>
              <p>
                Showing {frames.length} of {cutouts.frames_total} exposures around this track.{" "}
                {frames.length < cutouts.frames_total ? "The sequence is sampled; some exposures are omitted." : ""}{" "}
                Scale: {cutouts.scale_arcsec.toFixed(2)}″ per image pixel.
              </p>
              <p>
                North is up and east is left. Every exposure uses the same sky coordinates, registration correction, and
                brightness stretch. Checkerboard areas have no usable data.
              </p>
              <p>
                The wavelength range describes central wavelengths across the usable overlap. Wavelength varies across
                pixels and between exposures. Brightness differences can be spectral; compare positions to investigate
                motion.
              </p>
            </ExposureNotes>
          </div>
        </>
      )}
    </ExposurePanel>
  );
}
