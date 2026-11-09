import { ChevronLeftIcon, ChevronRightIcon, ImageOffIcon, LibraryIcon } from "lucide-react";
import { useState } from "react";

import { AtlasPanel } from "#/components/atlas-panel";
import { Button } from "#/components/ui/button";
import { Popover, PopoverTrigger } from "#/components/ui/popover";
import { ScrollArea } from "#/components/ui/scroll-area";
import { ATLAS_LIBRARY, objectPreview } from "#/lib/atlas/library";
import type { AtlasObject } from "#/lib/atlas/objects";
import { atlasSuggestions } from "#/lib/atlas/suggestions";

const PAGE_SIZE = 12;

function LibraryCard({ object, onSelect }: { object: AtlasObject; onSelect: (object: AtlasObject) => void }) {
  const [failed, setFailed] = useState(false);
  const [name, identifier] = object.name.split(" · ");

  return (
    <button
      type="button"
      aria-label={`View ${object.name} in Atlas`}
      className="group flex min-w-0 flex-col overflow-hidden rounded-lg border bg-card text-left outline-none hover:border-ring focus-visible:ring-2 focus-visible:ring-ring"
      onClick={() => onSelect(object)}
    >
      <div className="relative flex aspect-[3/2] w-full items-center justify-center overflow-hidden bg-black">
        {failed ? (
          <span className="flex flex-col items-center gap-2 p-2 text-center text-xs text-muted-foreground">
            <ImageOffIcon aria-hidden="true" className="size-5" />
            Preview Unavailable
          </span>
        ) : (
          <img
            src={objectPreview(object)}
            alt={`DSS color sky preview centered on ${object.name}`}
            className="size-full object-cover"
            decoding="async"
            loading="lazy"
            width={320}
            height={320}
            onError={() => setFailed(true)}
          />
        )}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-3">
        <span className="text-sm leading-5 font-medium break-words">{name}</span>
        <span className="text-xs text-muted-foreground">{identifier ?? object.type}</span>
        <span className="mt-auto pt-2 text-xs text-muted-foreground group-hover:text-foreground">View in Atlas</span>
      </div>
    </button>
  );
}

export function AtlasLibrary({
  initialized,
  onSelect,
}: {
  initialized: boolean;
  onSelect: (object: AtlasObject) => void;
}) {
  const [open, setOpen] = useState(false);
  const [categoryId, setCategoryId] = useState("galaxies");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const category = ATLAS_LIBRARY.find(({ id }) => id === categoryId)!;
  const matches = query.trim() ? atlasSuggestions(query, Infinity) : category.objects;
  const objects = query.trim()
    ? category.objects.filter((object) => matches.some((match) => match.name === object.name))
    : category.objects;
  const pages = Math.max(1, Math.ceil(objects.length / PAGE_SIZE));
  const visible = objects.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" disabled={!initialized}>
          <LibraryIcon />
          Library
        </Button>
      </PopoverTrigger>
      <AtlasPanel
        title="Library"
        description="Browse known celestial objects and open them on the atlas."
        className="h-[min(42rem,var(--radix-popover-content-available-height),calc(100svh-2rem))]"
      >
        <div className="flex shrink-0 flex-col gap-3 border-b py-4">
          <label className="flex flex-col gap-2 text-sm font-medium">
            Category
            <select
              className="h-9 w-full rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={categoryId}
              onChange={(event) => {
                setCategoryId(event.currentTarget.value);
                setPage(0);
              }}
            >
              {ATLAS_LIBRARY.map(({ id, name, objects }) => (
                <option key={id} value={id}>
                  {name} ({objects.length})
                </option>
              ))}
            </select>
          </label>
          <label className="sr-only" htmlFor="library-search">
            Search Library
          </label>
          <input
            id="library-search"
            type="search"
            placeholder={`Search ${category.name}…`}
            autoComplete="off"
            value={query}
            onChange={(event) => {
              setQuery(event.currentTarget.value);
              setPage(0);
            }}
            className="h-9 w-full rounded-lg border border-input bg-background px-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
          />
          <p role="status" className="text-xs text-muted-foreground">
            {objects.length} {objects.length === 1 ? "object" : "objects"} in {category.name}.
          </p>
        </div>
        <ScrollArea key={`${categoryId}-${page}-${query}`} className="min-h-0 flex-1" type="always">
          <div className="grid grid-cols-2 gap-3 py-4 pr-3">
            {visible.map((object) => (
              <LibraryCard
                key={`${object.name}-${object.ra}-${object.dec}`}
                object={object}
                onSelect={(found) => {
                  setOpen(false);
                  onSelect(found);
                }}
              />
            ))}
          </div>
          {!objects.length && (
            <p className="pb-4 text-sm text-muted-foreground">No objects match. Try another name or category.</p>
          )}
        </ScrollArea>
        <footer className="flex shrink-0 flex-col gap-3 border-t pt-3">
          <nav aria-label="Library Pages" className="flex items-center justify-between gap-2">
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="Previous Library Page"
              disabled={page === 0}
              onClick={() => setPage(page - 1)}
            >
              <ChevronLeftIcon />
            </Button>
            <span className="text-xs text-muted-foreground" aria-live="polite">
              Page {page + 1} of {pages}
            </span>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="Next Library Page"
              disabled={page + 1 >= pages}
              onClick={() => setPage(page + 1)}
            >
              <ChevronRightIcon />
            </Button>
          </nav>
          <p className="text-xs leading-5 text-muted-foreground">
            A curated catalog. Previews show reference sky fields, including constellation centers. Images:{" "}
            <a
              href="https://archive.stsci.edu/dss/acknowledging.html"
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-4"
            >
              DSS / STScI
            </a>
            .
          </p>
        </footer>
      </AtlasPanel>
    </Popover>
  );
}
