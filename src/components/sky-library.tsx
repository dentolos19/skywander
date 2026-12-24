import { ImageOffIcon, LibraryIcon, SearchIcon } from "lucide-react";
import { useCallback, useRef, useState } from "react";

import { SkyPanel, SkyPopover } from "#/components/sky-panel";
import { Button } from "#/components/ui/button";
import { PopoverTrigger } from "#/components/ui/popover";
import { ScrollArea } from "#/components/ui/scroll-area";
import { Skeleton } from "#/components/ui/skeleton";
import { constellationFigure, FIGURE } from "#/lib/sky/figure";
import { typeColor } from "#/lib/sky/labels";
import { objectPreview, SKY_HIGHLIGHTS, SKY_LIBRARY } from "#/lib/sky/library";
import type { SkyObject } from "#/lib/sky/objects";
import { skySuggestions } from "#/lib/sky/suggestions";
import { walkthroughAction } from "#/lib/sky/walkthrough";

const BATCH_SIZE = 12;

/** Opens the unfiltered list with the well-known objects instead of a run of bright, featureless stars. */
const ALL_OBJECTS = [...SKY_HIGHLIGHTS, ...SKY_LIBRARY[0].objects.filter((object) => !SKY_HIGHLIGHTS.includes(object))];

/** A constellation is a figure across dozens of degrees, which a photo cannot show, so its card draws the lines. */
function ConstellationPreview({ name }: { name: string }) {
  const figure = constellationFigure(name);

  return (
    <svg
      viewBox={`0 0 ${FIGURE.width} ${FIGURE.height}`}
      role="img"
      aria-label={`Star pattern of ${name}`}
      className="aspect-[3/2] w-full bg-black"
    >
      {figure?.lines.map((line, index) => (
        <polyline
          key={index}
          points={line.map((point) => point.join()).join(" ")}
          fill="none"
          stroke={typeColor("Constellation")}
          strokeOpacity={0.6}
          strokeWidth={3}
        />
      ))}
      {figure?.stars.map(([x, y]) => (
        <circle key={`${x},${y}`} cx={x} cy={y} r={6} className="fill-white" />
      ))}
    </svg>
  );
}

export function ObjectPreview({ object, compact = false }: { object: SkyObject; compact?: boolean }) {
  return object.type === "Constellation" ? (
    <ConstellationPreview name={object.name} />
  ) : (
    <PhotoPreview object={object} compact={compact} />
  );
}

function PhotoPreview({ object, compact }: { object: SkyObject; compact: boolean }) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  return (
    <div className="relative flex aspect-[3/2] w-full items-center justify-center overflow-hidden bg-black">
      {failed ? (
        <span className="flex flex-col items-center gap-2 p-2 text-center text-xs text-muted-foreground">
          <ImageOffIcon aria-hidden="true" className="size-5" />
          {!compact && "Preview Unavailable"}
        </span>
      ) : (
        <>
          {!loaded && <Skeleton aria-hidden="true" className="absolute inset-0 rounded-none" />}
          <img
            src={objectPreview(object)}
            alt={`DSS2 sky image centered on ${object.name}`}
            className={`size-full object-contain transition-opacity motion-reduce:transition-none ${loaded ? "opacity-100" : "opacity-0"}`}
            decoding="async"
            loading="lazy"
            width={480}
            height={320}
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
          />
        </>
      )}
    </div>
  );
}

function LibraryCard({ object, onSelect }: { object: SkyObject; onSelect: (object: SkyObject) => void }) {
  const [name, identifier] = object.name.split(" · ");

  return (
    <button
      type="button"
      aria-label={`View ${object.name} in Sky Viewer`}
      className="group flex min-w-0 flex-col overflow-hidden rounded-xl border bg-card text-left transition-colors outline-none hover:border-ring focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
      onClick={() => onSelect(object)}
    >
      <ObjectPreview object={object} />
      <div className="flex flex-1 flex-col gap-1 p-3">
        <span className="text-sm leading-5 font-medium break-words">{name}</span>
        <span className="text-xs text-muted-foreground">{[object.type, identifier].filter(Boolean).join(" · ")}</span>
      </div>
    </button>
  );
}

export function SkyLibrary({
  initialized,
  onOpenChange,
  onSelect,
  open,
}: {
  initialized: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (object: SkyObject) => void;
  open: boolean;
}) {
  const [categoryId, setCategoryId] = useState("all");
  const [query, setQuery] = useState("");
  const [count, setCount] = useState(BATCH_SIZE);
  const search = useRef<HTMLInputElement>(null);
  const category = SKY_LIBRARY.find(({ id }) => id === categoryId)!;
  const matches = query.trim() ? skySuggestions(query, Infinity) : category.objects;
  const objects = query.trim()
    ? category.objects.filter((object) => matches.some((match) => match.name === object.name))
    : categoryId === "all"
      ? ALL_OBJECTS
      : category.objects;
  const visible = objects.slice(0, count);

  const loadMore = useCallback(
    (target: HTMLButtonElement | null) => {
      if (!target) return;
      const observer = new IntersectionObserver(
        ([entry]) => {
          if (entry.isIntersecting) setCount((current) => Math.min(current + BATCH_SIZE, objects.length));
        },
        { root: target.closest('[data-slot="scroll-area-viewport"]'), rootMargin: "200px" },
      );
      observer.observe(target);
      return () => observer.disconnect();
    },
    [objects.length],
  );

  return (
    <SkyPopover
      open={open}
      onOpenChange={(value) => {
        onOpenChange(value);
        if (value) walkthroughAction("library-open");
      }}
    >
      <PopoverTrigger render={<Button variant="outline" disabled={!initialized} data-walkthrough="library" />}>
        <LibraryIcon />
        Library
      </PopoverTrigger>
      <SkyPanel
        title="Library"
        description="Browse known celestial objects and open them in the Sky Viewer."
        className="h-[min(42rem,var(--available-height),calc(100svh-2rem))] w-[36rem] max-sm:h-[calc(100svh-8.75rem)]"
      >
        <div className="flex shrink-0 flex-col gap-3 border-b py-4">
          <label className="flex flex-col gap-2 text-sm font-medium">
            Category
            <select
              className="h-10 w-full rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9"
              value={categoryId}
              data-walkthrough="library-category"
              onChange={(event) => {
                setCategoryId(event.currentTarget.value);
                setCount(BATCH_SIZE);
                walkthroughAction("library-category");
              }}
            >
              {SKY_LIBRARY.map(({ id, name, objects }) => (
                <option key={id} value={id}>
                  {name} ({objects.length})
                </option>
              ))}
            </select>
          </label>
          <label className="sr-only" htmlFor="library-search">
            Search Library
          </label>
          <div className="relative">
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <input
              id="library-search"
              ref={search}
              type="search"
              placeholder={categoryId === "all" ? "Search All Objects…" : `Search ${category.name}…`}
              autoComplete="off"
              value={query}
              onChange={(event) => {
                setQuery(event.currentTarget.value);
                setCount(BATCH_SIZE);
              }}
              className="h-10 w-full rounded-lg border border-input bg-background pr-3 pl-9 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9 sm:text-sm"
            />
          </div>
          <p role="status" className="text-xs text-muted-foreground">
            {objects.length} {objects.length === 1 ? "object" : "objects"}{" "}
            {categoryId === "all" ? "across all categories" : `in ${category.name}`}.
          </p>
        </div>
        <ScrollArea key={`${categoryId}-${query}`} className="min-h-0 flex-1" data-walkthrough="library-objects">
          <div className="grid grid-cols-2 gap-3 py-4 pr-3 sm:grid-cols-3">
            {visible.map((object) => (
              <LibraryCard
                key={`${object.name}-${object.ra}-${object.dec}`}
                object={object}
                onSelect={(found) => {
                  onOpenChange(false);
                  onSelect(found);
                  walkthroughAction("library-select");
                }}
              />
            ))}
          </div>
          {visible.length < objects.length && (
            <Button
              ref={loadMore}
              variant="ghost"
              className="mb-4 w-full"
              onClick={() => setCount((current) => Math.min(current + BATCH_SIZE, objects.length))}
            >
              Load More Objects
            </Button>
          )}
          <span role="status" className="sr-only">
            Showing {visible.length} of {objects.length} objects.
          </span>
          {!objects.length && (
            <div className="flex flex-col items-center gap-2 px-3 py-6 text-center">
              <SearchIcon aria-hidden="true" className="size-5 text-muted-foreground" />
              <p className="text-sm font-medium">No matching objects in {category.name}.</p>
              <p className="text-xs leading-5 text-muted-foreground">
                Try another name or choose a different category.
              </p>
              {query && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setQuery("");
                    setCount(BATCH_SIZE);
                    search.current?.focus();
                  }}
                >
                  Clear Search
                </Button>
              )}
            </div>
          )}
        </ScrollArea>
      </SkyPanel>
    </SkyPopover>
  );
}
