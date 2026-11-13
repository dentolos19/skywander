import { cn } from "cn";
import { ContrastIcon } from "lucide-react";
import { type Dispatch, type SetStateAction, useId } from "react";

import { AtlasPanel } from "#/components/atlas-panel";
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

export type DisplayDate = { id: string; cutoff_at: string; coverage?: number };

const fieldClass =
  "h-9 min-w-0 w-full rounded-lg border border-input bg-background px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 sm:text-sm";
const modeLabels: Record<CompareMode, string> = { off: "Off", colour: "Two-Colour", blink: "Blink", fade: "Fade" };
const stretchLabels: Record<Stretch, string> = { linear: "Linear", sqrt: "Square Root", asinh: "Asinh", log: "Log" };
const day = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });
const formatDate = (value: string) => day.format(new Date(value));
const percent = (value?: number) => (value === undefined ? "" : ` · ${Math.round(value * 100)}% of region`);

export function AtlasDisplay({
  compare,
  current,
  dates,
  display,
  message,
  setCompare,
  setDisplay,
}: {
  compare: CompareSettings;
  current?: DisplayDate;
  dates: DisplayDate[];
  display: DisplaySettings;
  message: string;
  setCompare: Dispatch<SetStateAction<CompareSettings>>;
  setDisplay: Dispatch<SetStateAction<DisplaySettings>>;
}) {
  const ids = useId();
  const others = dates.filter((item) => item.id !== current?.id);
  const other = others.find((item) => item.id === compare.snapshot);
  const colour = compare.mode === "colour";
  const sparse = [current, other].some((item) => item?.coverage !== undefined && item.coverage < 0.1);
  const chooseMode = (mode: CompareMode) =>
    setCompare((value) => {
      if (mode === "off" || others.some((item) => item.id === value.snapshot)) return { ...value, mode };
      const index = dates.findIndex((item) => item.id === current?.id);
      const nearest = dates[index - 1] ?? dates[index + 1];
      return { ...value, mode, snapshot: nearest?.id };
    });

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" aria-label={compare.mode === "off" ? "View" : `View: ${modeLabels[compare.mode]}`}>
          <ContrastIcon /> View
        </Button>
      </PopoverTrigger>
      <AtlasPanel
        className="h-[min(40rem,var(--radix-popover-content-available-height),calc(100svh-2rem))]"
        title="View Tools"
        description="Compare two dates to spot moving objects, and adjust how the image is drawn. Nothing is reprocessed."
      >
        <ScrollArea className="min-h-0 flex-1" type="always">
          <div className="flex flex-col gap-5 pt-4 pr-3 pb-1">
            <section className="flex flex-col gap-3" aria-labelledby={`${ids}-compare`}>
              <h3 id={`${ids}-compare`} className="text-sm font-medium">
                Compare Dates
              </h3>
              <div className="grid grid-cols-4 gap-1" role="group" aria-label="Comparison mode">
                {COMPARE_MODES.map((mode) => (
                  <Button
                    key={mode}
                    type="button"
                    size="sm"
                    variant={compare.mode === mode ? "default" : "outline"}
                    aria-pressed={compare.mode === mode}
                    disabled={mode !== "off" && others.length === 0}
                    onClick={() => chooseMode(mode)}
                  >
                    {modeLabels[mode]}
                  </Button>
                ))}
              </div>
              {others.length === 0 && (
                <p className="text-xs leading-5 text-muted-foreground">
                  This region has one date at this wavelength. Load a longer date range to compare.
                </p>
              )}
              {compare.mode !== "off" && others.length > 0 && (
                <>
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <p className="flex flex-col gap-1.5">
                      <span className="text-muted-foreground">Date A (timeline)</span>
                      <span className={cn("flex h-9 items-center gap-2 rounded-lg border px-2.5", "text-sm")}>
                        {colour && <span aria-hidden="true" className="size-2.5 rounded-full bg-[#ff0000]" />}
                        {current ? formatDate(current.cutoff_at) : "—"}
                      </span>
                    </p>
                    <Field className="min-w-0 gap-1.5">
                      <FieldLabel htmlFor={`${ids}-date-b`} className="text-xs text-muted-foreground">
                        Date B
                      </FieldLabel>
                      <select
                        id={`${ids}-date-b`}
                        className={fieldClass}
                        value={compare.snapshot ?? ""}
                        onChange={(event) => setCompare((value) => ({ ...value, snapshot: event.target.value }))}
                      >
                        {others.map((item) => (
                          <option key={item.id} value={item.id}>
                            {formatDate(item.cutoff_at)}
                          </option>
                        ))}
                      </select>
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
                      ? "Date A is red and date B is cyan. Something that moved shows as a red and cyan pair; unchanged stars stay white. Stars can look slightly tinted because SPHEREx sees each date at a slightly different wavelength. Places without a photo on date A show black."
                      : compare.mode === "blink"
                        ? "The map switches between date A and date B. Look for a dot that jumps."
                        : "Slide between date A and date B. Look for a dot that fades out in one place and in at another."}
                  </p>
                  <p className="text-xs leading-5 text-muted-foreground">
                    {current ? formatDate(current.cutoff_at) : ""}
                    {percent(current?.coverage)}. {other ? formatDate(other.cutoff_at) : ""}
                    {percent(other?.coverage)}. Each date shows the newest photo of each pixel up to that day.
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

            <section className="flex flex-col gap-4 border-t pt-4" aria-labelledby={`${ids}-adjust`}>
              <div className="flex items-center justify-between gap-3">
                <h3 id={`${ids}-adjust`} className="text-sm font-medium">
                  Adjust Image
                </h3>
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
                Contrast brightens everything above the dark sky, so the background stays black. Asinh and Log bring out
                faint detail around bright stars.
              </p>
            </section>
          </div>
        </ScrollArea>
      </AtlasPanel>
    </Popover>
  );
}
