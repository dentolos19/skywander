import { Schema } from "effect";
import { CrosshairIcon, ScanIcon, SearchIcon } from "lucide-react";
import { type FormEventHandler, useState } from "react";

import { Button } from "#/components/ui/button";
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "#/components/ui/field";
import { ScrollArea, ScrollBar } from "#/components/ui/scroll-area";
import { type Benchmark, benchmarks } from "#/lib/atlas/benchmarks";
import { observationSelection, type RegionCoverage } from "#/lib/atlas/region-guide";
import type { CachedRegion, CachedRegionResults, RegionInput } from "#/lib/atlas/regions";
import { Wavelength, wavelengthLabel, wavelengthLimits, WAVELENGTHS } from "#/lib/atlas/wavelengths";
import { walkthroughAction } from "#/lib/sky/walkthrough";

const fieldClass =
  "h-10 min-w-0 w-full rounded-lg border border-input bg-background px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 sm:text-sm";

export function AtlasAnalysisPanel({
  busy,
  coverage,
  coverageMessage,
  cachedResults,
  cachedMessage,
  estimate,
  fields,
  finding,
  findMessage,
  message,
  onCoverageRetry,
  onOpenCached,
  onFind,
  onFindChange,
  onSelectTarget,
  onSelectMap,
  onSubmit,
  onUseView,
  viewMessage,
}: {
  busy: boolean;
  coverage?: RegionCoverage | null;
  coverageMessage?: string;
  cachedResults?: CachedRegionResults | null;
  cachedMessage?: string;
  estimate: string;
  finding: boolean;
  findMessage: string;
  fields: {
    ra: string;
    dec: string;
    width: string;
    start: string;
    end: string;
    freq: RegionInput["freq"];
    setRa: (value: string) => void;
    setDec: (value: string) => void;
    setWidth: (value: string) => void;
    setStart: (value: string) => void;
    setEnd: (value: string) => void;
    setFreq: (value: RegionInput["freq"]) => void;
    preview: () => void;
  };
  message: string;
  onCoverageRetry: () => void;
  onOpenCached: (value: CachedRegion) => void;
  onFind: (text: string) => void;
  onFindChange: () => void;
  onSelectTarget: (target: Benchmark) => void;
  onSelectMap: () => void;
  onSubmit: FormEventHandler<HTMLFormElement>;
  onUseView: () => void;
  viewMessage: string;
}) {
  const [findText, setFindText] = useState("");
  const [custom, setCustom] = useState(false);
  const [draftRange, setDraftRange] = useState<{ freq: string; low: string; high: string } | null>(null);
  const customRange = (custom && fields.freq.includes("-")) || !WAVELENGTHS.includes(fields.freq);
  const validWavelength = Schema.is(Wavelength)(fields.freq);
  const bounds = fields.freq.replace("um", "").split("-");
  const range = draftRange?.freq === fields.freq ? draftRange : { low: bounds[0], high: bounds[1] ?? "" };
  const changeRange = (low: string, high: string) => {
    const freq = `${low === "" ? "" : Number(low).toFixed(3)}-${high === "" ? "" : Number(high).toFixed(3)}um`;
    setDraftRange({ freq, low, high });
    fields.setFreq(freq);
  };
  const selection = observationSelection(coverage ?? null, fields.freq, fields.start, fields.end);
  const dates = coverage?.dates ?? [];
  const cacheSearchAvailable = Boolean(coverageMessage && !coverageMessage.startsWith("Finding"));
  const datePlaceholder = coverage
    ? "No Dates Available"
    : coverageMessage?.startsWith("Finding")
      ? "Checking Dates…"
      : coverageMessage
        ? "Availability Unavailable"
        : "Choose A Region";

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={onSubmit}>
      <ScrollArea className="min-h-0 flex-1" type="always">
        <div className="flex flex-col gap-5 pt-4 pr-3 pb-4">
          <FieldGroup className="gap-5">
            <FieldSet className="min-w-0 gap-3">
              <FieldLegend variant="label" className="mb-2">
                Sky Region
              </FieldLegend>
              <Field className="min-w-0 gap-1.5">
                <FieldLabel htmlFor="analysis-find" className="text-xs">
                  Coordinates Or Name
                </FieldLabel>
                <div className="flex gap-2">
                  <input
                    id="analysis-find"
                    className={fieldClass}
                    type="text"
                    placeholder="08h55m10.8s -07d14m42s, or R Draconis"
                    value={findText}
                    onChange={(event) => {
                      onFindChange();
                      setFindText(event.target.value);
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter") return;
                      event.preventDefault();
                      if (findText.trim() && !finding) onFind(findText);
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    className="h-10 shrink-0"
                    aria-label="Find Coordinates Or Name"
                    disabled={finding || !findText.trim()}
                    onClick={() => onFind(findText)}
                  >
                    <SearchIcon />
                  </Button>
                </div>
                {findMessage && (
                  <p role="status" className="text-xs leading-5 text-muted-foreground">
                    {findMessage}
                  </p>
                )}
              </Field>
              <ScrollArea
                className="w-full min-w-0"
                role="group"
                aria-label="Suggested Targets"
                data-walkthrough="analysis-targets"
                type="auto"
              >
                <div className="flex w-max gap-2 pb-3">
                  {benchmarks.map((target) => (
                    <Button
                      key={target.name}
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-10 shrink-0 px-2.5 text-xs sm:h-8"
                      disabled={finding}
                      onClick={() => {
                        setFindText(target.name);
                        onSelectTarget(target);
                      }}
                    >
                      {target.name}
                    </Button>
                  ))}
                </div>
                <ScrollBar orientation="horizontal" />
              </ScrollArea>
              <p className="text-xs leading-5 text-muted-foreground">
                Examples use reference coordinates for surrounding-field imagery. Coverage may be partial, and you can
                edit the settings.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <Button type="button" variant="outline" className="h-10 w-full" onClick={onUseView}>
                  <ScanIcon data-icon="inline-start" /> Use Current View
                </Button>
                <Button type="button" variant="outline" className="h-10 w-full" onClick={onSelectMap}>
                  <CrosshairIcon data-icon="inline-start" /> Pick On Map
                </Button>
              </div>
              <p role={viewMessage ? "status" : undefined} className="text-xs leading-5 text-muted-foreground">
                {viewMessage ||
                  "Use the current view up to 1° wide, or select a center on the sky. Escape cancels map selection."}
              </p>
              <p id="analysis-radec-help" className="text-xs leading-5 text-muted-foreground">
                RA and Dec are the sky's longitude and latitude, in degrees. Type them, or use Pick On Map to select a
                center on the sky.
              </p>
              <FieldGroup className="grid grid-cols-2 gap-3">
                <Field className="min-w-0 gap-1.5">
                  <FieldLabel htmlFor="analysis-ra" className="text-xs">
                    RA (Degrees)
                  </FieldLabel>
                  <input
                    id="analysis-ra"
                    className={fieldClass}
                    type="number"
                    min="0"
                    max="360"
                    step="any"
                    value={fields.ra}
                    aria-describedby="analysis-radec-help"
                    onChange={(event) => fields.setRa(event.target.value)}
                    onBlur={fields.preview}
                    required
                  />
                </Field>
                <Field className="min-w-0 gap-1.5">
                  <FieldLabel htmlFor="analysis-dec" className="text-xs">
                    Dec (Degrees)
                  </FieldLabel>
                  <input
                    id="analysis-dec"
                    className={fieldClass}
                    type="number"
                    min="-90"
                    max="90"
                    step="any"
                    value={fields.dec}
                    aria-describedby="analysis-radec-help"
                    onChange={(event) => fields.setDec(event.target.value)}
                    onBlur={fields.preview}
                    required
                  />
                </Field>
              </FieldGroup>
              <Field className="min-w-0 gap-1.5">
                <FieldLabel htmlFor="analysis-width" className="text-xs">
                  Region Width (Degrees)
                </FieldLabel>
                <input
                  id="analysis-width"
                  className={fieldClass}
                  type="number"
                  min="0.05"
                  max="1"
                  step="0.01"
                  value={fields.width}
                  aria-describedby="analysis-width-help"
                  onChange={(event) => fields.setWidth(event.target.value)}
                  onBlur={fields.preview}
                  required
                />
              </Field>
              <p id="analysis-width-help" className="text-xs leading-5 text-muted-foreground">
                Choose a width from 0.05° to 1°; 1° is about two full Moons across. The outline shows the requested
                field; valid-pixel coverage may be smaller.
              </p>
            </FieldSet>

            <FieldSet className="min-w-0 gap-3 border-t pt-4">
              <FieldLegend className="sr-only">Observation Dates</FieldLegend>
              <p className="text-sm font-medium" aria-hidden="true">
                Observation Dates
              </p>
              {coverageMessage && (
                <div className="space-y-2 rounded-lg border bg-background/40 p-3">
                  <p role="status" className="text-xs leading-5 text-muted-foreground">
                    {coverageMessage}
                  </p>
                  {!coverageMessage.startsWith("Finding") && (
                    <Button type="button" variant="outline" size="sm" onClick={onCoverageRetry}>
                      Retry Availability
                    </Button>
                  )}
                </div>
              )}
              {cacheSearchAvailable && cachedMessage && (
                <p role="status" className="text-xs leading-5 text-muted-foreground">
                  {cachedMessage}
                </p>
              )}
              {cacheSearchAvailable && cachedResults && (
                <div className="space-y-2 rounded-lg border bg-background/40 p-3">
                  <p className="text-sm font-medium">Cached Results</p>
                  <p className="text-xs leading-5 text-muted-foreground">
                    These are previously prepared results for this exact field and wavelength. They are historical and
                    do not describe all current archive observations.
                  </p>
                  {cachedResults.regions.length === 0 ? (
                    <p className="text-xs">No cached results match this field and wavelength.</p>
                  ) : (
                    <div className="space-y-2">
                      {cachedResults.regions.map((region) => (
                        <button
                          key={region.request_id}
                          type="button"
                          className="w-full rounded-md border p-2 text-left text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                          onClick={() => onOpenCached(region)}
                        >
                          <span className="block font-medium">Open Cached Result</span>
                          <span className="mt-1 block text-muted-foreground">
                            Requested: {region.parameters.start_date} – {region.parameters.end_date} UTC ·{" "}
                            {region.snapshots.length} {region.snapshots.length === 1 ? "snapshot" : "snapshots"}
                          </span>
                          <span className="mt-1 block text-muted-foreground">
                            Latest snapshot dates:{" "}
                            {region.snapshots
                              .slice(0, 3)
                              .map((snapshot) => snapshot.cutoff_at.slice(0, 10))
                              .join(", ")}
                            {region.snapshots.length > 3 ? ", …" : ""}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                  {cachedResults.has_more && (
                    <p className="text-xs text-muted-foreground">Showing the 20 most recent results.</p>
                  )}
                </div>
              )}
              {coverage?.source === "index" && (
                <p role="status" className="text-xs leading-5 text-muted-foreground">
                  Live IRSA availability is unavailable. Showing indexed observations.
                </p>
              )}
              {coverage?.index && !coverage.index.complete && (
                <p role="status" className="rounded-lg border bg-background/40 p-3 text-xs leading-5">
                  The observation index is building or needs refresh. These dates cover currently indexed observations;
                  more dates may become available.
                </p>
              )}
              {coverage && dates.length === 0 && (
                <p role="status" className="text-xs leading-5">
                  No DR1 or QR3 matches for this wavelength range. Try another range or sky region.
                </p>
              )}
              {!coverage && !coverageMessage && (
                <p className="text-xs text-muted-foreground">
                  Choose a sky region to find candidate observation dates.
                </p>
              )}
              {dates.length > 0 && (
                <div className="rounded-lg border bg-background/40 p-3 text-xs leading-5">
                  <p className="font-medium">Potential Coverage</p>
                  <p className="mt-1 text-muted-foreground">
                    Wavelength varies across each detector image. Archive matches can include this region without having
                    pixels in the selected range. Analysis checks wavelength coverage and pixel quality.
                  </p>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3" data-walkthrough="analysis-dates">
                <Field className="min-w-0 gap-1.5">
                  <FieldLabel htmlFor="analysis-start" className="text-xs">
                    From (UTC)
                  </FieldLabel>
                  <select
                    id="analysis-start"
                    className={fieldClass}
                    value={selection.start}
                    disabled={!selection.dates.length}
                    required
                    onChange={(event) => {
                      fields.setStart(event.target.value);
                      fields.setEnd(selection.end);
                      walkthroughAction("dates-selected");
                    }}
                  >
                    {!selection.dates.length && <option value="">{datePlaceholder}</option>}
                    {selection.dates.map((day) => (
                      <option key={day.date} value={day.date}>
                        {day.date}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field className="min-w-0 gap-1.5">
                  <FieldLabel htmlFor="analysis-end" className="text-xs">
                    Through (UTC)
                  </FieldLabel>
                  <select
                    id="analysis-end"
                    className={fieldClass}
                    value={selection.end}
                    disabled={!selection.ends.length}
                    required
                    onChange={(event) => {
                      fields.setEnd(event.target.value);
                      walkthroughAction("dates-selected");
                    }}
                  >
                    {!selection.ends.length && <option value="">{datePlaceholder}</option>}
                    {selection.ends.map((day) => (
                      <option key={day.date} value={day.date}>
                        {day.date}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <p className="text-xs leading-5 text-muted-foreground">
                {selection.dates.length > 0
                  ? `${selection.selected.length} of ${selection.dates.length} candidate dates selected for this range. `
                  : ""}
                Select one date or a range of up to 31 days. Only candidate dates are listed.
              </p>
            </FieldSet>

            <Field className="min-w-0 gap-1.5">
              <FieldLabel htmlFor="analysis-wavelength" className="text-sm">
                Wavelength Range
              </FieldLabel>
              <select
                id="analysis-wavelength"
                data-walkthrough="analysis-wavelength"
                aria-describedby="analysis-wavelength-help"
                className={fieldClass}
                value={customRange ? "custom" : fields.freq}
                onChange={(event) => {
                  setDraftRange(null);
                  walkthroughAction("wavelength-selected");
                  setCustom(event.target.value === "custom");
                  if (event.target.value === "custom") {
                    const range = wavelengthLimits(fields.freq);
                    fields.setFreq(`${range[0].toFixed(3)}-${range[1].toFixed(3)}um`);
                  } else fields.setFreq(event.target.value);
                }}
              >
                <optgroup label="Wider Ranges">
                  {WAVELENGTHS.filter((freq) => freq.includes("-")).map((freq) => (
                    <option key={freq} value={freq}>
                      {wavelengthLabel(freq)}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Narrow Presets">
                  {WAVELENGTHS.filter((freq) => !freq.includes("-")).map((freq) => (
                    <option key={freq} value={freq}>
                      {wavelengthLabel(freq)}
                    </option>
                  ))}
                </optgroup>
                <option value="custom">Custom Range…</option>
              </select>
              {customRange && (
                <div className="grid grid-cols-2 gap-3">
                  <Field className="min-w-0 gap-1.5">
                    <FieldLabel htmlFor="analysis-wavelength-min" className="text-xs">
                      From (µm)
                    </FieldLabel>
                    <input
                      id="analysis-wavelength-min"
                      type="number"
                      className={fieldClass}
                      min="0.75"
                      max="4.999"
                      step="0.001"
                      required
                      value={range.low}
                      onChange={(event) => changeRange(event.target.value, range.high)}
                    />
                  </Field>
                  <Field className="min-w-0 gap-1.5">
                    <FieldLabel htmlFor="analysis-wavelength-max" className="text-xs">
                      Through (µm)
                    </FieldLabel>
                    <input
                      id="analysis-wavelength-max"
                      type="number"
                      className={fieldClass}
                      min="0.751"
                      max="5"
                      step="0.001"
                      required
                      value={range.high}
                      onChange={(event) => changeRange(range.low, event.target.value)}
                    />
                  </Field>
                </div>
              )}
              {!validWavelength && (
                <p role="alert" className="text-xs text-destructive">
                  Enter a lower and upper wavelength from 0.750 to 5.000 µm, with the lower value first.
                </p>
              )}
              <p id="analysis-wavelength-help" className="text-xs leading-5 text-muted-foreground">
                {!coverage && "Wavelength availability unknown until lookup completes. "}
                Choose 0.750–5.000 µm, with the lower value below the upper value. Wider ranges can show fuller imagery
                and may take longer to process. The same bounds apply to every timeline date. Broad ranges mix
                wavelengths; actual pixel wavelengths can differ between dates, and masked or unobserved areas remain
                empty.
              </p>
            </Field>
          </FieldGroup>
          <p className="text-xs leading-5 text-muted-foreground">
            Run Analysis asks the shared processor to download and prepare these observations. An uncached region
            usually takes several minutes (see the estimate below); you can keep exploring while it runs.
          </p>
        </div>
      </ScrollArea>
      <div className="shrink-0 space-y-2 border-t pt-3">
        {message && (
          <p
            role="alert"
            className="max-h-24 overflow-y-auto rounded-md border border-destructive/50 bg-destructive/10 p-2 text-xs leading-5 break-words"
          >
            {message}
          </p>
        )}
        {estimate && (
          <p role="status" aria-live="polite" className="text-xs leading-5 text-muted-foreground">
            {estimate}
          </p>
        )}
        <Button
          type="submit"
          data-walkthrough="analysis-run"
          className="h-10 w-full"
          disabled={busy || !coverage || selection.photos === 0}
          aria-busy={busy}
        >
          {busy ? "Starting Analysis…" : "Run Analysis"}
        </Button>
      </div>
    </form>
  );
}
