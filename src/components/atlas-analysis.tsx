import {
  ChartNoAxesCombinedIcon,
  ChartSplineIcon,
  ImagesIcon,
  LoaderCircleIcon,
  type LucideIcon,
  MapPinnedIcon,
  MoveDiagonalIcon,
  RainbowIcon,
} from "lucide-react";
import { Tabs } from "radix-ui";
import { type ReactNode, useEffect, useRef } from "react";

import { SkyPanel } from "#/components/sky-panel";
import { Button } from "#/components/ui/button";
import { Popover, PopoverTrigger } from "#/components/ui/popover";
import type { RegionParameters } from "#/lib/atlas/regions";
import { wavelengthLabel } from "#/lib/atlas/wavelengths";
import { walkthroughAction } from "#/lib/sky/walkthrough";

const sections = [
  {
    id: "view",
    label: "Compare Images",
    icon: ImagesIcon,
    description: "Compare observation dates and adjust images.",
    action: "view-open",
  },
  {
    id: "spectrum",
    label: "Brightness",
    icon: ChartSplineIcon,
    description: "Measure brightness across wavelengths and time.",
    action: "spectrum-open",
  },
  {
    id: "candidates",
    label: "Motion Candidates",
    icon: MoveDiagonalIcon,
    description: "Inspect possible moving sources and their evidence.",
    action: "candidates-open",
  },
  {
    id: "products",
    label: "Spectral Imaging",
    icon: RainbowIcon,
    description: "Explore 102-band cubes, RGB composites, and image differences.",
    action: "products-tab",
  },
] as const;
export type AnalysisTab = (typeof sections)[number]["id"];
const period = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export function AtlasAnalysis({
  initialized,
  open,
  onOpenChange,
  onRegions,
  region,
  selecting,
  running = {},
  tab,
  onTabChange,
  children,
}: {
  initialized: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRegions: () => void;
  region: RegionParameters | null;
  selecting: boolean;
  running?: Partial<Record<AnalysisTab, boolean>>;
  tab: AnalysisTab;
  onTabChange: (tab: AnalysisTab) => void;
  children: Record<AnalysisTab, ReactNode>;
}) {
  const section = sections.find((item) => item.id === tab) ?? sections[0];
  const busy = Object.values(running).some(Boolean);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    // Retained content needs focus transitions without remounting its measurements.
    if (open) panel.current?.querySelector<HTMLButtonElement>("button")?.focus();
    else if (
      wasOpen.current &&
      !selecting &&
      (document.activeElement === document.body || panel.current?.contains(document.activeElement))
    )
      trigger.current?.focus();
    wasOpen.current = open;
  }, [open, selecting]);
  useEffect(() => {
    if (!open) return;
    // Hidden Radix layers also observe outside events, so dismiss retained content only while visible.
    const outside = (event: Event) => {
      const target = event.target;
      if (
        !(target instanceof Node) ||
        panel.current?.contains(target) ||
        trigger.current?.contains(target) ||
        (target instanceof Element && target.closest(".sky-tour"))
      )
        return;
      onOpenChange(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open, onOpenChange]);
  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        onOpenChange(value);
        walkthroughAction(value ? "analysis-open" : "analysis-closed");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          ref={trigger}
          variant="outline"
          disabled={!initialized}
          data-walkthrough="analysis"
          aria-busy={busy || undefined}
        >
          {busy ? (
            <LoaderCircleIcon aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
          ) : (
            <ChartNoAxesCombinedIcon />
          )}{" "}
          Analysis
        </Button>
      </PopoverTrigger>
      <SkyPanel
        title={section.label}
        closeLabel="Close Analysis"
        closeTarget="analysis-close"
        description={section.description}
        showDescription
        forceMount
        inert={!open}
        ref={panel}
        className="h-[min(44rem,var(--radix-popover-content-available-height),calc(100svh-2rem))] w-[36rem] [&>[data-slot=popover-header]]:border-b-0 [&>[data-slot=popover-header]]:pb-0"
        onCloseAutoFocus={(event) => {
          if (selecting) event.preventDefault();
        }}
      >
        {region && (
          <div className="mt-3 flex shrink-0 items-center justify-between gap-3 rounded-lg border bg-background/40 p-2.5">
            <div className="min-w-0 text-xs leading-5">
              <p className="font-medium tabular-nums">
                RA {region.ra.toFixed(3)}°, Dec {region.dec.toFixed(3)}° · {region.size_deg}°
              </p>
              <p className="text-muted-foreground" title={`${region.start_date} – ${region.end_date} UTC`}>
                {wavelengthLabel(region.freq)} ·{" "}
                {period.formatRange(
                  new Date(`${region.start_date}T00:00:00Z`),
                  new Date(`${region.end_date}T00:00:00Z`),
                )}
                <span className="sr-only"> UTC</span>
              </p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={onRegions}>
              Change
            </Button>
          </div>
        )}
        <Tabs.Root
          value={tab}
          onValueChange={(value) => {
            const section = sections.find((item) => item.id === value);
            if (!section) return;
            onTabChange(section.id);
            walkthroughAction(section.action);
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <Tabs.List
            aria-label="Analysis tools"
            className="mt-3 grid shrink-0 grid-cols-2 gap-1 rounded-lg bg-muted p-1 sm:flex"
          >
            {sections.map((section) => (
              <Tabs.Trigger
                key={section.id}
                value={section.id}
                data-walkthrough={`analysis-${section.id}`}
                aria-busy={running[section.id] || undefined}
                title={running[section.id] ? `${section.label} is running` : undefined}
                onClick={() => walkthroughAction(section.action)}
                className="inline-flex min-w-0 items-center justify-center gap-1.5 rounded-md px-2 py-2 text-xs font-medium whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=active]:bg-background data-[state=active]:text-foreground sm:flex-auto"
              >
                {running[section.id] ? (
                  <LoaderCircleIcon
                    aria-hidden="true"
                    className="size-4 shrink-0 animate-spin motion-reduce:animate-none"
                  />
                ) : (
                  <section.icon aria-hidden="true" className="size-4 shrink-0" />
                )}
                <span className="truncate">{section.label}</span>
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          <div className="mt-3 shrink-0 border-b" />
          {sections.map((section) => (
            <Tabs.Content
              forceMount
              key={section.id}
              value={section.id}
              className="flex min-h-0 flex-1 flex-col outline-none data-[state=inactive]:hidden"
            >
              {children[section.id]}
            </Tabs.Content>
          ))}
        </Tabs.Root>
      </SkyPanel>
    </Popover>
  );
}

/** Shared empty state for Analysis tools that need a loaded region. */
export function AnalysisEmpty({
  icon: Icon = MapPinnedIcon,
  title,
  hint,
  onRegions,
}: {
  icon?: LucideIcon;
  title: string;
  hint: string;
  onRegions?: () => void;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-3 py-8 text-center">
      <Icon aria-hidden="true" className="size-5 text-muted-foreground" />
      <p className="text-sm font-medium">{title}</p>
      <p className="max-w-xs text-xs leading-5 text-muted-foreground">{hint}</p>
      {onRegions && (
        <Button type="button" size="sm" variant="outline" className="mt-1" onClick={onRegions}>
          Choose Region
        </Button>
      )}
    </div>
  );
}
