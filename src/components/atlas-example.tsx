import { ArrowRightIcon } from "lucide-react";

import { Button } from "#/components/ui/button";
import type { CachedRegion } from "#/lib/atlas/regions";

const date = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

export function cachedExample(regions: readonly CachedRegion[]) {
  let best: { region: CachedRegion; dates: string[]; span: number } | null = null;

  for (const region of regions) {
    const ids = new Set<string>();
    const dates = new Set<string>();
    for (const snapshot of region.snapshots) {
      if (snapshot.freq !== region.parameters.freq || snapshot.coverage <= 0 || ids.has(snapshot.id)) continue;
      ids.add(snapshot.id);
      const time = Date.parse(snapshot.cutoff_at);
      if (Number.isFinite(time)) dates.add(new Date(time).toISOString().slice(0, 10));
    }
    const ordered = [...dates].sort();
    if (ordered.length < 2) continue;
    const span = Date.parse(ordered[ordered.length - 1]) - Date.parse(ordered[0]);
    if (
      !best ||
      span > best.span ||
      (span === best.span && ordered.length > best.dates.length) ||
      (span === best.span &&
        ordered.length === best.dates.length &&
        ordered[ordered.length - 1] > best.dates[best.dates.length - 1])
    ) {
      best = { region, dates: ordered, span };
    }
  }
  return best;
}

export function AtlasExample({
  cachedRegions,
  onOpen,
}: {
  cachedRegions: readonly CachedRegion[];
  onOpen: (region: CachedRegion) => void;
}) {
  const example = cachedExample(cachedRegions);
  if (!example) return null;

  const first = date.format(new Date(`${example.dates[0]}T00:00:00Z`));
  const last = date.format(new Date(`${example.dates[example.dates.length - 1]}T00:00:00Z`));

  return (
    <div className="mt-3 min-w-0 space-y-2">
      <Button
        type="button"
        variant="outline"
        className="h-auto min-h-10 w-full min-w-0 justify-between gap-3 px-3 py-2 text-left whitespace-normal"
        onClick={() => onOpen(example.region)}
      >
        <span className="flex min-w-0 flex-col gap-1">
          <span>Explore Cached Observations</span>
          <span className="text-xs leading-4 font-normal text-muted-foreground">
            {example.dates.length} dates · {example.region.parameters.freq.replace("um", " µm")} · {first} – {last} UTC
          </span>
        </span>
        <ArrowRightIcon aria-hidden="true" className="shrink-0" />
      </Button>
      <p className="text-xs leading-5 text-muted-foreground">Field imagery; motion is not confirmed.</p>
    </div>
  );
}
