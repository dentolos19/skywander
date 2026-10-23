import { useEffect, useMemo, useRef } from "react";

import {
  CUTOUT_SIZE,
  differenceImage,
  elapsedLabel,
  millis,
  previewPoint,
  referenceFrame,
  validFraction,
  type Track,
  type TrackPath,
  type TrackPoint,
} from "#/lib/atlas/track";

export type FrameImages = ReadonlyMap<string, HTMLImageElement>;

function shortTime(date: string) {
  return new Date(date).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "UTC",
  });
}

/** Read a square of preview pixels around a preview coordinate; sky outside the preview stays transparent. */
function readCrop(element: HTMLImageElement | undefined, center: { x: number; y: number }) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = CUTOUT_SIZE;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!element || !context) return new Uint8ClampedArray(CUTOUT_SIZE * CUTOUT_SIZE * 4);
  const left = Math.round(center.x - CUTOUT_SIZE / 2),
    top = Math.round(center.y - CUTOUT_SIZE / 2);
  context.drawImage(element, left, top, CUTOUT_SIZE, CUTOUT_SIZE, 0, 0, CUTOUT_SIZE, CUTOUT_SIZE);
  return context.getImageData(0, 0, CUTOUT_SIZE, CUTOUT_SIZE).data;
}

function Cutout({ pixels, label }: { pixels: Uint8ClampedArray; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    element.width = element.height = CUTOUT_SIZE;
    element.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(pixels), CUTOUT_SIZE), 0, 0);
  }, [pixels]);
  return <canvas ref={canvas} className="atlas-cutout" role="img" aria-label={label} />;
}

/** Close-ups centered on the object's predicted position in every frame, so it stays put while stars drift. */
export function AtlasTrackFilmstrip({
  track,
  path,
  selected,
  images,
  onSelect,
}: {
  track: Track;
  path: TrackPath;
  selected: number;
  images: FrameImages;
  onSelect: (frame: number) => void;
}) {
  const list = useRef<HTMLOListElement>(null);
  const tiles = useMemo(
    () =>
      path.points.map((point) => ({
        point,
        pixels: readCrop(images.get(track.frames[point.frame].id), previewPoint(track.image, point)),
      })),
    [path, images, track],
  );
  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>("[aria-current='true']")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected]);
  return (
    <section className="atlas-track-filmstrip" aria-label={`Close-ups of ${path.name}`}>
      <p className="text-muted-foreground text-xs max-sm:sr-only">
        Close-ups centered on the predicted position of {path.name}. The object stays in the middle while the stars
        shift.
      </p>
      <ol ref={list}>
        {tiles.map(({ point, pixels }) => {
          const frame = track.frames[point.frame];
          return (
            <li key={point.frame}>
              <button
                type="button"
                aria-current={point.frame === selected}
                aria-label={`Frame ${point.frame + 1}, ${shortTime(frame.obs_date)} UTC${point.covered ? "" : ", no data at the predicted position"}`}
                onClick={() => onSelect(point.frame)}
              >
                <Cutout pixels={pixels} label={`${path.name} close-up at ${shortTime(frame.obs_date)} UTC`} />
                <span>{shortTime(frame.obs_date)}</span>
                {!point.covered && <span className="atlas-cutout-note">No data</span>}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** The predicted patch now, the same sky when the object was elsewhere, and what brightened between them. */
export function AtlasTrackComparison({
  track,
  path,
  point,
  images,
  onSelect,
}: {
  track: Track;
  path: TrackPath;
  point: TrackPoint;
  images: FrameImages;
  onSelect: (frame: number) => void;
}) {
  const comparison = useMemo(() => {
    const center = previewPoint(track.image, point);
    const now = readCrop(images.get(track.frames[point.frame].id), center);
    const time = millis(track.frames[point.frame].obs_date);
    const reference = referenceFrame(
      track.frames.map((frame, index) => {
        const elsewhere = path.points.find((entry) => entry.frame === index);
        return {
          frame: index,
          time: millis(frame.obs_date),
          valid: index === point.frame ? 0 : validFraction(readCrop(images.get(frame.id), center)),
          distance: elsewhere ? Math.hypot(elsewhere.x - point.x, elsewhere.y - point.y) : null,
        };
      }),
      { frame: point.frame, time },
    );
    if (!reference) return { now, reference: null };
    const before = readCrop(images.get(track.frames[reference.frame].id), center);
    return { now, reference, before, changed: differenceImage(now, before) };
  }, [track, path, point, images]);
  const frame = track.frames[point.frame];
  if (!point.covered)
    return <p>This exposure has no valid pixels at the predicted position, so there is nothing to compare.</p>;
  if (!comparison.reference) return <p>No other exposure observed this patch while {path.name} was outside it.</p>;
  const other = track.frames[comparison.reference.frame];
  const later = comparison.reference.time > millis(frame.obs_date);
  const span = later ? elapsedLabel(frame.obs_date, other.obs_date) : elapsedLabel(other.obs_date, frame.obs_date);
  const arcmin = Math.round(CUTOUT_SIZE * Math.abs(track.image.cdelt[1]) * 600) / 10;
  return (
    <figure className="atlas-track-compare">
      <div>
        <button type="button" onClick={() => onSelect(comparison.reference.frame)}>
          <Cutout pixels={comparison.before} label={`Same sky at ${shortTime(other.obs_date)} UTC`} />
          <span>{later ? "Later" : "Earlier"}</span>
        </button>
        <div>
          <Cutout
            pixels={comparison.now}
            label={`${path.name} predicted position at ${shortTime(frame.obs_date)} UTC`}
          />
          <span>This frame</span>
        </div>
        <div>
          <Cutout pixels={comparison.changed} label="Brightness added since the other exposure" />
          <span>Difference</span>
        </div>
      </div>
      <figcaption>
        The same {arcmin}′ patch {span} {later ? "later" : "earlier"}, when {path.name} was predicted elsewhere.
        Difference shows only what is brighter in this frame.
      </figcaption>
    </figure>
  );
}
