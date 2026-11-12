import { cn } from "cn";
import { useCallback, useEffect, useRef } from "react";

import { ScrollArea, ScrollBar } from "#/components/ui/scroll-area";
import { Slider } from "#/components/ui/slider";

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
  onValueChange,
  onValueCommit,
}: {
  dates: readonly string[];
  index: number;
  onValueChange: (value: number) => void;
  onValueCommit: (value: number) => void;
}) {
  const last = dates.length - 1;
  const area = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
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

  return (
    <section className="map-timeline w-[32rem] max-w-[calc(100vw-2rem)]" aria-label="SPHEREx Timeline">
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
            disabled={last === 0}
            onPointerDown={() => {
              dragging.current = true;
            }}
            onPointerUp={() => {
              dragging.current = false;
              requestAnimationFrame(revealSelected);
            }}
            onPointerCancel={() => {
              dragging.current = false;
              requestAnimationFrame(revealSelected);
            }}
            onValueChange={([value]) => onValueChange(value)}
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
