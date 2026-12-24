import { ChevronLeftIcon, ChevronRightIcon, PauseIcon, PlayIcon, XIcon } from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect, useRef } from "react";

import { Button } from "#/components/ui/button";
import { Label } from "#/components/ui/label";
import { ScrollArea } from "#/components/ui/scroll-area";
import { Skeleton } from "#/components/ui/skeleton";
import type { ExposurePlayback } from "#/hooks/use-exposure-playback";

type Frame = {
  observation_id: string;
  t: string;
  coverage: number;
  wavelength_min_um: number | null;
  wavelength_max_um: number | null;
};

export const exposureFieldClass =
  "h-9 w-full rounded-md border bg-background px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring";

/** Shows through wherever an exposure has no usable pixels. */
export const checkerboard: CSSProperties = {
  backgroundImage: "conic-gradient(#253246 25%,#101927 0 50%,#253246 0 75%,#101927 0)",
  backgroundSize: "16px 16px",
};

const date = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "medium",
  hourCycle: "h23",
  timeZone: "UTC",
});

export const exposureDate = (value: string | number) => date.format(new Date(value));

export const wavelengthRange = (frame: Frame) =>
  frame.wavelength_min_um === null || frame.wavelength_max_um === null
    ? "Unavailable"
    : `${frame.wavelength_min_um.toFixed(3)}–${frame.wavelength_max_um.toFixed(3)} µm`;

export function ExposurePanel({
  children,
  closeLabel,
  description,
  label,
  onClose,
  title,
}: {
  children: ReactNode;
  closeLabel: string;
  description: string;
  label: string;
  onClose: () => void;
  title: string;
}) {
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    close.current?.focus();
  }, []);

  return (
    <section
      className="dark absolute top-32 right-4 bottom-28 z-40 flex w-[min(28rem,calc(100%-2rem))] flex-col overflow-hidden rounded-lg border bg-card text-card-foreground shadow-xl sm:top-16 sm:bottom-20 [@media(max-height:500px)]:top-2 [@media(max-height:500px)]:bottom-2"
      aria-label={label}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <header className="flex shrink-0 items-start justify-between gap-3 border-b p-4">
        <div>
          <h2 className="text-lg font-semibold">{title}</h2>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">{description}</p>
        </div>
        <Button ref={close} variant="ghost" size="icon-sm" aria-label={closeLabel} onClick={onClose}>
          <XIcon />
        </Button>
      </header>
      <ScrollArea className="min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]]:overscroll-contain">
        {children}
      </ScrollArea>
    </section>
  );
}

export function ExposureControls({
  children,
  frames,
  id,
  pauseLabel,
  playback,
  playLabel,
}: {
  children?: ReactNode;
  frames: readonly Frame[];
  id: string;
  pauseLabel: string;
  playback: ExposurePlayback;
  playLabel: string;
}) {
  const { image, index, playing, reduced, select, toggle } = playback;

  return (
    <div className="flex shrink-0 flex-col gap-3 border-b p-4">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id}>Exposure Date (UTC)</Label>
        <span className="text-xs text-muted-foreground tabular-nums">
          {index + 1} / {frames.length}
        </span>
      </div>
      <select
        id={id}
        value={index}
        onChange={(event) => select(Number(event.target.value))}
        className={exposureFieldClass}
      >
        {frames.map((item, position) => (
          <option key={item.observation_id} value={position}>
            {exposureDate(item.t)}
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
          disabled={image !== "loaded" || reduced || frames.length < 2}
          aria-pressed={playing}
          onClick={toggle}
        >
          {playing ? <PauseIcon /> : <PlayIcon />}
          {playing ? pauseLabel : playLabel}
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
      {children}
    </div>
  );
}

/** Shows one frame of an image that holds every frame side by side. */
export function ExposureImage({
  alt,
  aspectRatio,
  children,
  playback,
  src,
}: {
  alt: string;
  aspectRatio: string;
  /** Drawn over the frame once the image has loaded. */
  children?: ReactNode;
  playback: ExposurePlayback;
  src: string;
}) {
  const { attempt, count, fail, finish, image, index, retry } = playback;

  return (
    <div
      className="relative mx-auto w-[min(100%,45svh)] overflow-hidden rounded-md border"
      style={{ aspectRatio, ...checkerboard }}
    >
      <img
        key={attempt}
        src={src}
        alt={alt}
        className="absolute top-0 left-0 h-full max-w-none"
        style={{
          width: `${count * 100}%`,
          transform: `translateX(-${(index * 100) / count}%)`,
          imageRendering: "pixelated",
          visibility: image === "loaded" ? "visible" : "hidden",
        }}
        onLoad={finish}
        onError={fail}
      />
      {image === "loaded" && children}
      {image === "loading" && (
        <div className="absolute inset-0" role="status">
          <Skeleton className="h-full w-full rounded-none" />
          <span className="sr-only">Loading exposure images…</span>
        </div>
      )}
      {image === "failed" && (
        <div
          className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background p-4 text-center"
          role="alert"
        >
          <p>Exposure images could not be loaded.</p>
          <Button variant="outline" onClick={retry}>
            Retry Images
          </Button>
        </div>
      )}
    </div>
  );
}

export function ExposureFacts({ frame, warning }: { frame: Frame; warning?: string }) {
  return (
    <>
      <dl className="grid grid-cols-2 gap-3 border-t pt-3">
        <div>
          <dt className="text-xs text-muted-foreground">Usable Coverage</dt>
          <dd className="mt-1 font-medium tabular-nums">{(frame.coverage * 100).toFixed(0)}%</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Wavelength Range</dt>
          <dd className="mt-1 font-medium tabular-nums">{wavelengthRange(frame)}</dd>
        </div>
      </dl>
      {(frame.coverage === 0 || warning) && (
        <p className="text-xs text-amber-300" role="status">
          {frame.coverage === 0 ? "This exposure has no usable pixels." : warning}
        </p>
      )}
      <p className="text-xs text-muted-foreground">Brightness differences can reflect wavelength as well as change.</p>
    </>
  );
}

export function ExposureNotes({ children, frame, time }: { children: ReactNode; frame: Frame; time: string }) {
  return (
    <details className="border-t pt-3 text-xs text-muted-foreground">
      <summary className="cursor-pointer rounded-sm font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
        About These Images
      </summary>
      <div className="mt-2 space-y-2 leading-5">
        <p>Exact observation time: {time}.</p>
        <p>{((1 - frame.coverage) * 100).toFixed(0)}% of pixels are missing or masked.</p>
        {children}
      </div>
    </details>
  );
}
