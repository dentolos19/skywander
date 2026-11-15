import { cn } from "cn";
import { PauseIcon, PlayIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "#/components/ui/button";
import { ScrollArea, ScrollBar } from "#/components/ui/scroll-area";
import { Slider } from "#/components/ui/slider";
import { walkthroughAction } from "#/lib/sky/walkthrough";

const fullDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

const shortDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export function AtlasTimeline({
  dates,
  index,
  ready = true,
  disabled = false,
  reducedMotion = false,
  onValueChange,
  onValueCommit,
  onPlay,
}: {
  dates: readonly string[];
  index: number;
  ready?: boolean;
  disabled?: boolean;
  reducedMotion?: boolean;
  onValueChange: (value: number) => void;
  onValueCommit: (value: number) => void;
  onPlay?: () => void;
}) {
  const last = dates.length - 1;
  const area = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const [playing, setPlaying] = useState(false);
  const autoplayDisabled = disabled || reducedMotion;
  const commit = useRef(onValueCommit);
  commit.current = onValueCommit;
  const revealSelected = useCallback(() => {
    const viewport = area.current?.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]');
    const label = area.current?.querySelector<HTMLElement>('[data-timeline-selected="true"]');
    if (!viewport || !label) return;

    const viewportBounds = viewport.getBoundingClientRect();
    const labelBounds = label.getBoundingClientRect();
    if (labelBounds.left < viewportBounds.left + 8) {
      viewport.scrollLeft += labelBounds.left - viewportBounds.left - 8;
    } else if (labelBounds.right > viewportBounds.right - 8) {
      viewport.scrollLeft += labelBounds.right - viewportBounds.right + 8;
    }
  }, []);

  useEffect(() => {
    if (!dragging.current) revealSelected();
  }, [index, dates.length, revealSelected]);

  useEffect(() => {
    const viewport = area.current?.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]');
    if (!viewport) return;

    const observer = new ResizeObserver(() => {
      if (!dragging.current) revealSelected();
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [revealSelected]);

  useEffect(() => {
    if (autoplayDisabled && playing) {
      // oxlint-disable-next-line react/set-state-in-effect -- Stop when another player opens or loading fails.
      setPlaying(false);
      return;
    }
    if (!playing || !ready || autoplayDisabled || last < 1) return;
    const timer = window.setTimeout(() => {
      if (!document.hidden) commit.current((index + 1) % dates.length);
      else setPlaying(false);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [playing, ready, autoplayDisabled, index, dates.length, last]);

  return (
    <section
      className="map-timeline w-[32rem] max-w-[calc(100vw-2rem)]"
      aria-label="SPHEREx Timeline"
      data-walkthrough="timeline"
    >
      <div className="mb-2 flex items-center justify-between gap-3 px-1">
        {last > 0 ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-pressed={playing}
            disabled={autoplayDisabled}
            onClick={() => {
              if (!playing) onPlay?.();
              setPlaying(!playing);
            }}
          >
            {playing ? <PauseIcon /> : <PlayIcon />}
            {playing ? "Pause Dates" : "Play Dates"}
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">One Date Available</span>
        )}
        <span className="text-xs text-foreground/80 tabular-nums drop-shadow-md" aria-live={playing ? "off" : "polite"}>
          {playing && !ready ? "Loading Next Date…" : `${index + 1} of ${dates.length}`}
        </span>
      </div>
      <p className="mb-2 px-1 text-[11px] leading-4 whitespace-normal text-foreground/80 drop-shadow-md">
        Cumulative images: each pixel shows its newest valid observation through that date.
      </p>
      {reducedMotion && last > 0 && (
        <p className="mb-2 px-1 text-[11px] leading-4 whitespace-normal text-foreground/80 drop-shadow-md">
          Reduced motion is enabled. Autoplay is off; use the slider to change dates.
        </p>
      )}
      <ScrollArea ref={area} type="auto" className="w-full">
        <div className="w-full px-7 pb-2" style={{ minWidth: `${Math.max(0, last) * 56 + 68}px` }}>
          <div className="relative mx-1.5 h-4 text-[10px] text-foreground/80 drop-shadow-md" aria-hidden="true">
            {dates.map((date, position) => (
              <span
                className={cn("absolute top-0 -translate-x-1/2", position === index && "font-semibold text-foreground")}
                data-timeline-selected={position === index || undefined}
                key={date}
                style={{ left: `${last ? (position / last) * 100 : 0}%` }}
                title={fullDate.format(new Date(date))}
              >
                {shortDate.format(new Date(date))}
              </span>
            ))}
          </div>
          <Slider
            aria-label="Observation date"
            aria-valuetext={fullDate.format(new Date(dates[index]))}
            className="h-6 [&_[data-slot=slider-track]]:h-px [&_[data-slot=slider-track]]:bg-foreground/65"
            min={0}
            max={Math.max(1, last)}
            step={1}
            value={[index]}
            disabled={last === 0}
            onPointerDown={() => {
              setPlaying(false);
              dragging.current = true;
            }}
            onPointerUp={() => {
              dragging.current = false;
              walkthroughAction("timeline-selected");
              requestAnimationFrame(revealSelected);
            }}
            onPointerCancel={() => {
              dragging.current = false;
              requestAnimationFrame(revealSelected);
            }}
            onValueChange={([value]) => {
              setPlaying(false);
              walkthroughAction("timeline-selected");
              onValueChange(value);
            }}
            onValueCommit={([value]) => onValueCommit(value)}
          >
            <span className="pointer-events-none absolute inset-x-1.5 top-1/2" aria-hidden="true">
              {dates.map((date, position) => (
                <span
                  className={cn(
                    "pointer-events-auto absolute top-0 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-foreground bg-background",
                    position === index && "bg-foreground",
                  )}
                  key={date}
                  style={{ left: `${last ? (position / last) * 100 : 0}%` }}
                  title={fullDate.format(new Date(date))}
                />
              ))}
            </span>
          </Slider>
        </div>
        <ScrollBar orientation="horizontal" className="data-horizontal:h-2" />
      </ScrollArea>
    </section>
  );
}
