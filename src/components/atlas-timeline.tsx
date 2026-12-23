import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { useCallback, useEffect, useRef } from "react";

import { Button } from "#/components/ui/button";
import { ScrollArea } from "#/components/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "#/components/ui/tooltip";
import { walkthroughAction } from "#/lib/sky/walkthrough";

const fullDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

export function AtlasTimeline({
  dates,
  index,
  disabled = false,
  onValueCommit,
}: {
  dates: readonly string[];
  index: number;
  disabled?: boolean;
  onValueCommit: (value: number) => void;
}) {
  const last = dates.length - 1;
  const area = useRef<HTMLDivElement>(null);
  const revealSelected = useCallback(() => {
    const viewport = area.current?.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]');
    const label = area.current?.querySelector<HTMLElement>('[data-timeline-selected="true"]');
    if (!viewport || !label) return;

    const viewportBounds = viewport.getBoundingClientRect();
    const labelBounds = label.getBoundingClientRect();
    if (labelBounds.top < viewportBounds.top + 4) {
      viewport.scrollTop += labelBounds.top - viewportBounds.top - 4;
    } else if (labelBounds.bottom > viewportBounds.bottom - 4) {
      viewport.scrollTop += labelBounds.bottom - viewportBounds.bottom + 4;
    }
  }, []);

  useEffect(revealSelected, [index, dates.length, revealSelected]);

  useEffect(() => {
    const viewport = area.current?.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]');
    if (!viewport) return;

    const observer = new ResizeObserver(revealSelected);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [revealSelected]);

  const choose = (value: number) => {
    walkthroughAction("timeline-selected");
    onValueCommit(value);
  };

  if (!dates.length) return null;

  return (
    <section
      className="map-timeline flex w-11 flex-col items-center gap-1 rounded-3xl border bg-background/90 p-1 shadow-lg backdrop-blur-md"
      style={{ height: Math.min(480, dates.length * 36 + 90) }}
      aria-label="SPHEREx Timeline"
      data-walkthrough="timeline"
    >
      <Button
        type="button"
        size="icon-sm"
        className="size-8 shrink-0 rounded-full"
        variant="ghost"
        aria-label="Previous Observation Date"
        disabled={disabled || index <= 0}
        onClick={() => choose(index - 1)}
      >
        <ChevronUpIcon />
      </Button>
      <ScrollArea ref={area} className="min-h-0 w-full flex-1">
        <div
          role="group"
          aria-label="Observation Dates"
          className="flex flex-col items-center gap-1 overflow-x-clip py-1.5"
          onKeyDown={(event) => {
            const positions: Record<string, number | undefined> = {
              ArrowUp: index - 1,
              ArrowDown: index + 1,
              Home: 0,
              End: last,
            };
            const value = positions[event.key];
            if (value === undefined || disabled || event.altKey || event.ctrlKey || event.metaKey) return;
            event.preventDefault();
            const next = Math.max(0, Math.min(last, value));
            choose(next);
            event.currentTarget.querySelector<HTMLButtonElement>(`[data-date-index="${next}"]`)?.focus();
          }}
        >
          <TooltipProvider>
            {dates.map((date, position) => (
              <Tooltip key={date}>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-sm"
                      className="size-8 shrink-0 rounded-full text-xs font-medium tabular-nums"
                      aria-label={fullDate.format(new Date(date))}
                      variant={position === index ? "default" : "ghost"}
                      aria-pressed={position === index}
                      data-date-index={position}
                      data-timeline-selected={position === index || undefined}
                      disabled={disabled}
                      onClick={() => choose(position)}
                    />
                  }
                >
                  {new Date(date).getUTCDate()}
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={8}>
                  {fullDate.format(new Date(date))} UTC
                </TooltipContent>
              </Tooltip>
            ))}
          </TooltipProvider>
        </div>
      </ScrollArea>
      <Button
        type="button"
        size="icon-sm"
        className="size-8 shrink-0 rounded-full"
        variant="ghost"
        aria-label="Next Observation Date"
        disabled={disabled || index >= last}
        onClick={() => choose(index + 1)}
      >
        <ChevronDownIcon />
      </Button>
      <p className="sr-only" aria-live="polite">
        {fullDate.format(new Date(dates[index]))}. {index + 1} of {dates.length} dates. Each pixel shows its newest
        valid observation through this date.
      </p>
    </section>
  );
}
