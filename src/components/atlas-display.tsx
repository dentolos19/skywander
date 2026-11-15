import {
  ArrowRightIcon,
  BlendIcon,
  ChevronDownIcon,
  CircleIcon,
  ContrastIcon,
  CopyIcon,
  ImagesIcon,
  Repeat2Icon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { type Dispatch, type SetStateAction, useId, useState } from "react";

import { SkyPanel } from "#/components/sky-panel";
import { Button } from "#/components/ui/button";
import { Field, FieldLabel } from "#/components/ui/field";
import { Popover, PopoverTrigger } from "#/components/ui/popover";
import { ScrollArea } from "#/components/ui/scroll-area";
import { Slider } from "#/components/ui/slider";
import {
  COMPARE_MODES,
  type CompareMode,
  type CompareSettings,
  CONTRAST_RANGE,
  DEFAULT_COMPARE,
  DEFAULT_DISPLAY,
  type DisplaySettings,
  NOISE_RANGE,
  type Stretch,
  STRETCHES,
} from "#/lib/atlas/display";
import { walkthroughAction } from "#/lib/sky/walkthrough";

export type DisplayDate = {
  id: string;
  cutoff_at: string;
  coverage?: number;
  request_id?: string;
  start_date?: string;
  end_date?: string;
};

const fieldClass =
  "h-9 min-w-0 w-full rounded-lg border border-input bg-background px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 sm:text-sm";
const modeLabels: Record<CompareMode, string> = { off: "Off", colour: "Two-Color", blink: "Blink", fade: "Fade" };
const stretchLabels: Record<Stretch, string> = { linear: "Linear", sqrt: "Square Root", asinh: "Asinh", log: "Log" };
const day = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const formatDate = (value: string) => day.format(new Date(value));
const percent = (value?: number) =>
  value === undefined ? "Coverage unavailable" : `${Math.round(value * 100)}% coverage`;

export function AtlasDisplay({
  compare,
  current,
  dates,
  display,
  message,
  comparisonLoading,
  comparisonError,
  comparisonTruncated,
  onExposures,
  onRetryComparisons,
  reducedMotion,
  setCompare,
  setDisplay,
}: {
  compare: CompareSettings;
  current?: DisplayDate;
  dates: DisplayDate[];
  display: DisplaySettings;
  message: string;
  comparisonLoading: boolean;
  comparisonError: string;
  comparisonTruncated: boolean;
  onExposures: () => void;
  onRetryComparisons: () => void;
  reducedMotion: boolean;
  setCompare: Dispatch<SetStateAction<CompareSettings>>;
  setDisplay: Dispatch<SetStateAction<DisplaySettings>>;
}) {
  const ids = useId();
  const [open, setOpen] = useState(false);
  const [share, setShare] = useState<{ url: string; copied: boolean } | null>(null);
  const others = dates.filter((item) => item.id !== current?.id);
  const other = others.find((item) => item.id === compare.snapshot);
  const localDates = others.filter((item) => !item.request_id);
  const cachedDates = others.filter((item) => item.request_id);
  const colour = compare.mode === "colour";
  const sparse = [current, other].some((item) => item?.coverage !== undefined && item.coverage < 0.1);
  const chooseMode = (mode: CompareMode) =>
    setCompare((value) => {
      if (mode === "off" || value.snapshot) return { ...value, mode };
      const index = dates.findIndex((item) => item.id === current?.id);
      const nearest = dates[index - 1] ?? dates[index + 1];
      return { ...value, mode, snapshot: nearest?.id };
    });
  const copyView = async () => {
    const url = window.location.href;
    try {
      await navigator.clipboard.writeText(url);
      setShare({ url, copied: true });
      walkthroughAction("view-shared");
    } catch {
      setShare({ url, copied: false });
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) walkthroughAction("view-open");
        setShare(null);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          aria-label={compare.mode === "off" ? "View" : `View: ${modeLabels[compare.mode]}`}
          data-walkthrough="view"
        >
          <ContrastIcon /> View
        </Button>
      </PopoverTrigger>
      <SkyPanel
        className="max-h-[min(40rem,var(--radix-popover-content-available-height),calc(100svh-2rem))]"
        title="View Tools"
        description="Compare dates and explore individual observations of this region."
      >
        <ScrollArea className="min-h-0 shrink" type="always">
          <div className="flex flex-col gap-5 pt-4 pr-3 pb-1">
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-14 w-full justify-start gap-3 px-3 py-2.5 text-left"
              data-walkthrough="exposures"
              onClick={() => {
                setOpen(false);
                onExposures();
              }}
            >
              <ImagesIcon aria-hidden="true" className="size-4 shrink-0 text-primary" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="font-medium">View Individual Exposures</span>
                <span className="text-xs leading-4 font-normal whitespace-normal text-muted-foreground">
                  Play individual observations; timeline dates combine the latest valid pixels.
                </span>
              </span>
              <ArrowRightIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            </Button>
            <section aria-label="Share View" className="space-y-2">
              <Button type="button" size="sm" variant="outline" onClick={() => void copyView()}>
                <CopyIcon aria-hidden="true" /> Copy View Link
              </Button>
              <p role="status" className="text-xs leading-5 text-muted-foreground">
                {share
                  ? share.copied
                    ? "View link copied."
                    : "Copy failed. Select the link below to copy it manually."
                  : ""}
              </p>
              {share && !share.copied && (
                <Field className="min-w-0 gap-1.5">
                  <FieldLabel htmlFor={`${ids}-view-link`} className="text-xs">
                    View Link
                  </FieldLabel>
                  <input
                    id={`${ids}-view-link`}
                    className={fieldClass}
                    type="text"
                    value={share.url}
                    readOnly
                    onFocus={(event) => event.currentTarget.select()}
                  />
                </Field>
              )}
            </section>
            <section className="flex flex-col gap-3" aria-labelledby={`${ids}-compare`}>
              <h3 id={`${ids}-compare`} className="text-sm font-medium">
                Compare Dates
              </h3>
              <p className="text-xs leading-5 text-muted-foreground">
                Choose how to compare the timeline date with another date.
              </p>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Comparison mode">
                {COMPARE_MODES.map((mode) => (
                  <Button
                    key={mode}
                    type="button"
                    size="sm"
                    variant={compare.mode === mode ? "default" : "outline"}
                    aria-pressed={compare.mode === mode}
                    disabled={
                      (mode !== "off" && others.length === 0 && !compare.snapshot) ||
                      (mode === "blink" && reducedMotion)
                    }
                    className="h-10 justify-start gap-2 px-3"
                    onClick={() => chooseMode(mode)}
                  >
                    {mode === "off" ? (
                      <CircleIcon aria-hidden="true" />
                    ) : mode === "blink" ? (
                      <Repeat2Icon aria-hidden="true" />
                    ) : mode === "fade" ? (
                      <BlendIcon aria-hidden="true" />
                    ) : (
                      <span aria-hidden="true" className="relative block size-4 shrink-0">
                        <span className="absolute top-0.5 left-0 size-3 rounded-full border border-rose-300" />
                        <span className="absolute top-0.5 right-0 size-3 rounded-full border border-cyan-300" />
                      </span>
                    )}
                    {modeLabels[mode]}
                  </Button>
                ))}
              </div>
              {comparisonLoading && (
                <p role="status" className="text-xs text-muted-foreground">
                  Checking other cached dates…
                </p>
              )}
              {comparisonError && (
                <div className="rounded-lg border border-border p-3 text-xs leading-5" role="status">
                  <p>{comparisonError} Dates from the current request remain available.</p>
                  <Button type="button" size="sm" variant="outline" className="mt-2" onClick={onRetryComparisons}>
                    Retry Cached Dates
                  </Button>
                </div>
              )}
              {comparisonTruncated && (
                <p className="text-xs leading-5 text-muted-foreground">
                  Showing the 100 most recent compatible cached dates.
                </p>
              )}
              {others.length === 0 && !comparisonLoading && !comparisonError && (
                <p role="status" className="rounded-lg bg-muted/50 px-3 py-2 text-xs leading-5 text-muted-foreground">
                  No other compatible dates are available. Load the same region and wavelength for another date range to
                  compare.
                </p>
              )}
              {compare.mode !== "off" && compare.snapshot && !other && (
                <p role="status" className="text-xs leading-5 text-muted-foreground">
                  {comparisonLoading
                    ? "Checking whether the shared comparison date is available…"
                    : "The selected comparison date is unavailable. Choose another date."}
                </p>
              )}
              {reducedMotion && (
                <p className="text-xs text-muted-foreground">
                  Blink is unavailable while reduced motion is enabled. Use Fade to compare manually.
                </p>
              )}
              {compare.mode !== "off" && others.length > 0 && (
                <>
                  <div className="grid grid-cols-1 gap-3 text-xs min-[390px]:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <span className="flex items-center gap-1.5 text-muted-foreground">
                        {colour && <span aria-hidden="true" className="size-2 rounded-full bg-rose-400" />}
                        Date A (timeline)
                      </span>
                      <span className="flex h-9 items-center gap-2 rounded-lg border px-2.5 text-sm">
                        {current ? formatDate(current.cutoff_at) : "—"}
                      </span>
                      <span className="text-muted-foreground">{percent(current?.coverage)}</span>
                    </div>
                    <Field className="min-w-0 gap-1.5">
                      <FieldLabel htmlFor={`${ids}-date-b`} className="text-xs text-muted-foreground">
                        {colour && <span aria-hidden="true" className="size-2 rounded-full bg-cyan-300" />}
                        Date B
                      </FieldLabel>
                      <select
                        id={`${ids}-date-b`}
                        className={fieldClass}
                        value={compare.snapshot ?? ""}
                        onChange={(event) => setCompare((value) => ({ ...value, snapshot: event.target.value }))}
                      >
                        {compare.snapshot && !other && (
                          <option value={compare.snapshot} disabled>
                            Selected Date Unavailable
                          </option>
                        )}
                        {localDates.length > 0 && (
                          <optgroup label="Current Request">
                            {localDates.map((item) => (
                              <option key={item.id} value={item.id}>
                                {formatDate(item.cutoff_at)}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {cachedDates.length > 0 && (
                          <optgroup label="Other Cached Requests">
                            {cachedDates.map((item) => (
                              <option key={item.id} value={item.id}>
                                {formatDate(item.cutoff_at)} · {item.start_date}–{item.end_date}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                      <span className="text-muted-foreground">{percent(other?.coverage)}</span>
                    </Field>
                  </div>
                  {compare.mode === "fade" && (
                    <Field className="gap-2">
                      <FieldLabel id={`${ids}-fade`} className="text-xs">
                        Fade: {Math.round((1 - compare.fade) * 100)}% A, {Math.round(compare.fade * 100)}% B
                      </FieldLabel>
                      <Slider
                        aria-labelledby={`${ids}-fade`}
                        min={0}
                        max={1}
                        step={0.05}
                        value={[compare.fade]}
                        onValueChange={([fade]) => setCompare((value) => ({ ...value, fade }))}
                      />
                    </Field>
                  )}
                  <p className="text-xs leading-5 text-muted-foreground">
                    {colour
                      ? "Date A is red and date B is cyan. Changes in position can appear as colored pairs; coverage and wavelength differences can also cause color. Places without a photo on date A show black."
                      : compare.mode === "blink"
                        ? "The map switches between date A and date B. Look for a dot that jumps."
                        : "Slide between date A and date B. Look for a dot that fades out in one place and in at another."}
                  </p>
                  <p className="text-xs leading-5 text-muted-foreground">
                    Each date is cumulative, with its newest valid observation at each pixel. Coverage, wavelength
                    calibration, and brightness scales can differ between requests. This view is not a calibrated
                    difference image and does not confirm motion.
                  </p>
                  {sparse && (
                    <p role="status" className="text-xs leading-5">
                      One date covers under 10% of the region, so the two dates may barely overlap.
                    </p>
                  )}
                  {message && (
                    <p role="alert" className="text-xs leading-5">
                      {message}
                    </p>
                  )}
                </>
              )}
            </section>

            <section aria-label="Explore Further" className="space-y-2 rounded-lg border bg-muted/20 p-3">
              <h3 className="text-sm font-medium">Explore Further</h3>
              <p className="text-xs leading-5 text-muted-foreground">
                Spectrum measures available observations at a chosen sky position. The resulting points may not cover
                all 102 bands.
              </p>
              <p className="text-xs leading-5 text-muted-foreground">
                Turn on Gaia or WISE in Layers → Other Telescopes. Their positions use catalog reference epochs and may
                differ from SPHEREx dates.
              </p>
            </section>

            <details className="group border-t pt-4">
              <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-md text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                <SlidersHorizontalIcon aria-hidden="true" className="size-4 text-muted-foreground" />
                <span className="flex-1">Adjust Image</span>
                <ChevronDownIcon
                  aria-hidden="true"
                  className="size-4 text-muted-foreground transition-transform group-open:rotate-180"
                />
              </summary>
              <section className="flex flex-col gap-4 pt-3" aria-label="Image adjustments">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs text-muted-foreground">Changes affect the display only.</p>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setDisplay(DEFAULT_DISPLAY);
                      setCompare((value) => ({ ...value, fade: DEFAULT_COMPARE.fade }));
                    }}
                  >
                    Reset
                  </Button>
                </div>
                <Field className="gap-2">
                  <FieldLabel id={`${ids}-contrast`} className="text-xs">
                    Contrast: {display.contrast}%
                  </FieldLabel>
                  <Slider
                    aria-labelledby={`${ids}-contrast`}
                    {...CONTRAST_RANGE}
                    value={[display.contrast]}
                    onValueChange={([contrast]) => setDisplay((value) => ({ ...value, contrast }))}
                  />
                </Field>
                <Field className="gap-2">
                  <FieldLabel id={`${ids}-noise`} className="text-xs">
                    Hide Background Noise: {display.noise === 0 ? "Off" : display.noise}
                  </FieldLabel>
                  <Slider
                    aria-labelledby={`${ids}-noise`}
                    {...NOISE_RANGE}
                    value={[display.noise]}
                    onValueChange={([noise]) => setDisplay((value) => ({ ...value, noise }))}
                  />
                </Field>
                <Field className="min-w-0 gap-1.5">
                  <FieldLabel htmlFor={`${ids}-stretch`} className="text-xs">
                    Stretch
                  </FieldLabel>
                  <select
                    id={`${ids}-stretch`}
                    className={fieldClass}
                    value={display.stretch}
                    onChange={(event) => setDisplay((value) => ({ ...value, stretch: event.target.value as Stretch }))}
                  >
                    {STRETCHES.map((stretch) => (
                      <option key={stretch} value={stretch}>
                        {stretchLabels[stretch]}
                      </option>
                    ))}
                  </select>
                </Field>
                {compare.mode === "off" && (
                  <label className="flex cursor-pointer items-center justify-between gap-3 text-sm">
                    Invert (dark stars on white)
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      checked={display.invert}
                      onChange={(event) => setDisplay((value) => ({ ...value, invert: event.target.checked }))}
                    />
                  </label>
                )}
                <p className="text-xs leading-5 text-muted-foreground">
                  Contrast brightens everything above the dark sky, so the background stays black. Asinh and Log bring
                  out faint detail around bright stars.
                </p>
              </section>
            </details>
          </div>
        </ScrollArea>
      </SkyPanel>
    </Popover>
  );
}
