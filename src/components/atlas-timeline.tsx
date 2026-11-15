import { cn } from "cn";
import { ChevronLeftIcon, ChevronRightIcon, LogOutIcon, PauseIcon, PlayIcon, Share2Icon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "#/components/ui/button";
import { ButtonGroup } from "#/components/ui/button-group";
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
  onEscape,
  onShare,
}: {
  dates: readonly string[];
  index: number;
  ready?: boolean;
  disabled?: boolean;
  reducedMotion?: boolean;
  onValueChange: (value: number) => void;
  onValueCommit: (value: number) => void;
  onPlay?: () => void;
  onEscape: () => void;
  onShare: () => void;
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

  const choose = (value: number) => {
    setPlaying(false);
    walkthroughAction("timeline-selected");
    onValueChange(value);
    onValueCommit(value);
  };

  return (
    <section
      className="map-timeline w-[32rem] max-w-[calc(100vw-2rem)] rounded-2xl border bg-background/95 p-3 shadow-xl backdrop-blur-md sm:p-4"
      aria-label={dates.length ? "SPHEREx Timeline" : "SPHEREx Region Controls"}
      data-walkthrough="timeline"
    >
      {dates.length > 0 && (
        <ScrollArea ref={area} type="auto" className="w-full">
          <div className="w-full px-7 pb-2" style={{ minWidth: `${Math.max(0, last) * 56 + 68}px` }}>
            <div className="relative mx-1.5 h-4 text-[10px] text-foreground/80 drop-shadow-md" aria-hidden="true">
              {dates.map((date, position) => (
                <span
                  className={cn(
                    "absolute top-0 -translate-x-1/2",
                    position === index && "font-semibold text-foreground",
                  )}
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
              disabled={disabled || last === 0}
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
      )}
      <div className={cn("grid grid-cols-[1fr_auto_1fr] items-center gap-2", dates.length > 0 && "mt-2")}>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="justify-self-start"
          data-walkthrough="region-exit"
          aria-label="Escape Region"
          aria-keyshortcuts="Escape"
          onClick={onEscape}
        >
          <LogOutIcon /> <span className="hidden min-[380px]:inline">Escape</span>
          <span className="sr-only min-[380px]:hidden">Escape Region</span>
        </Button>
        {dates.length > 0 ? (
          <ButtonGroup aria-label="Date Playback">
            <Button
              type="button"
              size="icon-sm"
              className="size-8"
              variant="outline"
              aria-label="Previous Observation Date"
              disabled={disabled || index <= 0}
              onClick={() => choose(index - 1)}
            >
              <ChevronLeftIcon />
            </Button>
            <Button
              type="button"
              size="sm"
              variant={playing ? "secondary" : "default"}
              aria-pressed={playing}
              disabled={autoplayDisabled || last < 1}
              onClick={() => {
                if (!playing) onPlay?.();
                setPlaying(!playing);
              }}
            >
              {playing ? <PauseIcon /> : <PlayIcon />}
              {playing ? "Pause" : "Play"}
            </Button>
            <Button
              type="button"
              size="icon-sm"
              className="size-8"
              variant="outline"
              aria-label="Next Observation Date"
              disabled={disabled || index >= last}
              onClick={() => choose(index + 1)}
            >
              <ChevronRightIcon />
            </Button>
          </ButtonGroup>
        ) : (
          <span />
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="justify-self-end"
          data-walkthrough="share"
          aria-label="Share View"
          title="Copy View Link"
          onClick={onShare}
        >
          <Share2Icon /> <span className="hidden min-[380px]:inline">Share</span>
          <span className="sr-only min-[380px]:hidden">Share View</span>
        </Button>
      </div>
      {dates[index] && (
        <p className="sr-only" aria-live={playing ? "off" : "polite"}>
          {fullDate.format(new Date(dates[index]))}. {index + 1} of {dates.length} dates. Each pixel shows its newest
          valid observation through this date.
          {reducedMotion && " Autoplay is unavailable while reduced motion is enabled."}
        </p>
      )}
    </section>
  );
}
