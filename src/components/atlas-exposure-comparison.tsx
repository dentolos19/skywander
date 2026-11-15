import { useEffect, useId, useRef, useState } from "react";

import { Button } from "#/components/ui/button";
import { compareExposurePixels, type ExposureCompareMode } from "#/lib/atlas/exposure-compare";
import type { ExposureSequence } from "#/lib/atlas/exposures";

type Sequence = Extract<ExposureSequence, { available: true }>;
type Result = { key: string; overlap?: number; error?: string };

const date = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "medium",
  hourCycle: "h23",
  timeZone: "UTC",
});
const fieldClass =
  "h-9 w-full rounded-md border bg-background px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring";

function wavelength(frame: Sequence["frames"][number]) {
  return frame.wavelength_min_um === null || frame.wavelength_max_um === null
    ? "Unavailable"
    : `${frame.wavelength_min_um.toFixed(3)}–${frame.wavelength_max_um.toFixed(3)} µm`;
}

export function ExposureComparison({ sequence, src }: { sequence: Sequence; src: string }) {
  const ids = useId();
  const image = useRef<HTMLImageElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [first, setFirst] = useState(0);
  const [second, setSecond] = useState(sequence.frames.length - 1);
  const [mode, setMode] = useState<ExposureCompareMode>("difference");
  const [loaded, setLoaded] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const key = `${first}/${second}/${mode}/${attempt}`;
  const current = result?.key === key ? result : null;

  useEffect(() => {
    const source = image.current;
    const target = canvas.current;
    if (!loaded || !source || !target) return;
    try {
      if (source.naturalWidth !== sequence.width * sequence.frames.length || source.naturalHeight !== sequence.height)
        throw new Error("Unexpected exposure image dimensions.");
      const context = target.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("Canvas is unavailable.");
      const { width, height } = sequence;
      context.clearRect(0, 0, width, height);
      context.drawImage(source, first * width, 0, width, height, 0, 0, width, height);
      const a = context.getImageData(0, 0, width, height);
      context.clearRect(0, 0, width, height);
      context.drawImage(source, second * width, 0, width, height, 0, 0, width, height);
      const b = context.getImageData(0, 0, width, height);
      const compared = compareExposurePixels(a.data, b.data, mode);
      b.data.set(compared.pixels);
      context.putImageData(b, 0, 0);
      setResult({ key, overlap: compared.overlap });
    } catch {
      setResult({ key, error: "The exposure comparison could not be displayed. Try playback instead." });
    }
  }, [loaded, first, second, mode, key, sequence]);

  return (
    <section aria-label="Compare Individual Exposures" className="flex flex-col gap-4 p-4 text-sm">
      <p className="text-xs leading-5 text-muted-foreground">
        Choose two individual exposures from this analysis. Only pixels usable in both are shown.
      </p>
      {[
        { label: "A", value: first, other: second, set: setFirst },
        { label: "B", value: second, other: first, set: setSecond },
      ].map(({ label, value, other, set }) => {
        const frame = sequence.frames[value];
        return (
          <div key={label} className="space-y-1.5 rounded-lg border p-3">
            <label htmlFor={`${ids}-${label}`} className="text-xs font-medium">
              Exposure {label} (UTC)
            </label>
            <select
              id={`${ids}-${label}`}
              className={fieldClass}
              value={value}
              onChange={(event) => {
                const next = Number(event.target.value);
                if (next !== other) set(next);
              }}
            >
              {sequence.frames.map((item, position) => (
                <option key={item.observation_id} value={position} disabled={position === other}>
                  {date.format(new Date(item.t))} · {position + 1}
                </option>
              ))}
            </select>
            <p className="text-xs leading-5 text-muted-foreground">
              Coverage: {(frame.coverage * 100).toFixed(0)}% · Wavelength: {wavelength(frame)}
            </p>
            <p className="text-xs break-all text-muted-foreground">Exposure ID: {frame.observation_id}</p>
          </div>
        );
      })}
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="Exposure comparison mode">
        <Button
          type="button"
          variant={mode === "add" ? "default" : "outline"}
          aria-pressed={mode === "add"}
          onClick={() => setMode("add")}
        >
          Add (Mean)
        </Button>
        <Button
          type="button"
          variant={mode === "difference" ? "default" : "outline"}
          aria-pressed={mode === "difference"}
          onClick={() => setMode("difference")}
        >
          Difference
        </Button>
      </div>
      <p className="text-xs leading-5 text-muted-foreground">
        {mode === "add"
          ? "Add shows the mean of the two display images, normalized to their original display range."
          : "Difference is B − A: red marks higher display values in B, cyan marks higher values in A, and black marks no display difference."}
      </p>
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
            key={attempt}
            ref={image}
            src={src}
            alt=""
            className="hidden"
            onLoad={() => {
              setLoaded(true);
              setImageFailed(false);
            }}
            onError={() => {
              setLoaded(false);
              setImageFailed(true);
            }}
          />
          <canvas
            ref={canvas}
            width={sequence.width}
            height={sequence.height}
            role="img"
            aria-label={
              mode === "add"
                ? "Mean display image of exposures A and B"
                : "Signed display difference between exposures B and A"
            }
            className="absolute inset-0 h-full w-full"
            style={{
              imageRendering: "pixelated",
              visibility: current?.overlap !== undefined && !imageFailed ? "visible" : "hidden",
            }}
          />
        </div>
        <figcaption className="mt-2 text-xs text-muted-foreground">
          A: {date.format(new Date(sequence.frames[first].t))} UTC · B:{" "}
          {date.format(new Date(sequence.frames[second].t))} UTC.
        </figcaption>
      </figure>
      {!imageFailed && !current && (
        <p role="status" className="text-xs text-muted-foreground">
          Preparing comparison…
        </p>
      )}
      {current?.overlap === 0 && (
        <p role="status" className="text-xs text-amber-300">
          These exposures have no overlapping usable pixels.
        </p>
      )}
      {current?.overlap !== undefined && current.overlap > 0 && (
        <p role="status" className="text-xs text-muted-foreground">
          Overlapping usable pixels: {((100 * current.overlap) / (sequence.width * sequence.height)).toFixed(1)}% of the
          region.
        </p>
      )}
      {(imageFailed || current?.error) && (
        <div role="alert" className="space-y-2 text-xs">
          <p>{current?.error || "Exposure images could not be loaded."}</p>
          {imageFailed && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setImageFailed(false);
                setLoaded(false);
                setAttempt((value) => value + 1);
              }}
            >
              Retry Images
            </Button>
          )}
        </div>
      )}
      <p className="text-xs leading-5 text-muted-foreground">
        This is a qualitative comparison of clipped 8-bit display pixels, not calibrated flux or a detection. Different
        wavelengths, coverage, and alignment can create apparent changes.
      </p>
    </section>
  );
}
