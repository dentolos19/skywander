import { cn } from "cn";
import { CrosshairIcon, ScanIcon, SearchIcon } from "lucide-react";
import { type FormEventHandler, useState } from "react";

import { Button } from "#/components/ui/button";
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "#/components/ui/field";
import { ScrollArea } from "#/components/ui/scroll-area";
import { estimateMinutes } from "#/lib/atlas/region-guide";
import type { RegionInput, RegionRequest } from "#/lib/atlas/regions";

const fieldClass =
  "h-9 min-w-0 w-full rounded-lg border border-input bg-background px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 sm:text-sm";

export function AtlasAnalysisPanel({
  active,
  busy,
  cancelError,
  canceling,
  estimate,
  fields,
  finding,
  findMessage,
  job,
  message,
  onCancel,
  onRefresh,
  onRetry,
  onFind,
  onSelectMap,
  onSubmit,
  onUseView,
  stage,
  statusError,
  viewMessage,
}: {
  active: boolean;
  busy: boolean;
  cancelError?: string;
  canceling?: string;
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
  job: RegionRequest | null;
  message: string;
  onCancel: () => void;
  onRefresh: () => void;
  onRetry: () => void;
  onFind: (text: string) => void;
  onSelectMap: () => void;
  onSubmit: FormEventHandler<HTMLFormElement>;
  onUseView: () => void;
  stage: string;
  statusError: string;
  viewMessage: string;
}) {
  const [action, setAction] = useState<"form" | "job">("form");
  const [findText, setFindText] = useState("");
  const discovered = Math.max(0, job?.counts.discovered ?? 0);
  const processed = Math.max(0, Math.min(discovered, job?.counts.processed ?? 0));
  const snapshots = job?.snapshots.length ?? 0;
  const stalled = job && active && job.state !== "queued" && Date.now() - Date.parse(job.updated_at) >= 120_000;
  const canRetry =
    job &&
    (job.state === "failed" ||
      job.state === "canceled" ||
      job.state === "limited" ||
      (job.state === "queued" && Date.now() - Date.parse(job.updated_at) >= 30_000) ||
      stalled);
  const slow =
    active &&
    !stalled &&
    discovered > 0 &&
    Date.now() - Date.parse(job?.created_at ?? "") > estimateMinutes(discovered).high * 60_000;

  return (
    <ScrollArea className="min-h-0 flex-1" type="always">
      <form
        className="flex flex-col gap-5 pt-4 pr-3 pb-1"
        onSubmit={(event) => {
          setAction("form");
          onSubmit(event);
        }}
      >
        {!job && statusError && (
          <p role="status" className="text-xs leading-5">
            {statusError}
          </p>
        )}
        {job && (
          <section className="flex flex-col gap-2 rounded-lg border bg-background/40 p-3" aria-label="Request status">
            <div className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className={cn("size-2 shrink-0 rounded-full", active ? "bg-primary" : "bg-muted-foreground")}
              />
              <p className="text-sm font-medium" aria-live="polite">
                {stage}
              </p>
            </div>
            {discovered > 0 && (
              <div className="flex flex-col gap-1.5">
                <p className="text-xs text-muted-foreground">
                  {processed} of {discovered} observations processed
                </p>
                {active && (
                  <div
                    aria-label="Observations processed"
                    aria-valuemin={0}
                    aria-valuemax={discovered}
                    aria-valuenow={processed}
                    aria-valuetext={`${processed} of ${discovered} observations processed`}
                    className="h-1.5 overflow-hidden rounded-full bg-muted"
                    role="progressbar"
                  >
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${(processed / discovered) * 100}%` }}
                    />
                  </div>
                )}
              </div>
            )}
            {slow && (
              <p className="text-xs leading-5 text-muted-foreground">
                This is taking longer than usual. It is still working.
              </p>
            )}
            {snapshots > 0 && (
              <p className="text-xs text-muted-foreground">
                {snapshots} observation {snapshots === 1 ? "date" : "dates"} available
              </p>
            )}
            {job.error && <p className="text-xs leading-5">{job.error}</p>}
            {stalled && <p className="text-xs leading-5">No recent updates. Retry to resume processing.</p>}
            {statusError && (
              <p role="status" className="text-xs leading-5">
                {statusError}
              </p>
            )}
            {action === "job" && message && (
              <p role="alert" className="text-xs leading-5">
                {message}
              </p>
            )}
            {active && (
              <p className="text-xs leading-5 text-muted-foreground">
                This request is shared. Canceling stops it for everyone.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {canRetry && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    setAction("job");
                    onRetry();
                  }}
                >
                  Retry
                </Button>
              )}
              {active && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy || Boolean(canceling)}
                  onClick={onCancel}
                >
                  {canceling === job.id ? "Canceling…" : "Cancel Processing"}
                </Button>
              )}
              {!active && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    setAction("job");
                    onRefresh();
                  }}
                >
                  Refresh
                </Button>
              )}
            </div>
            {cancelError && (
              <p className="text-xs" role="alert">
                {cancelError}
              </p>
            )}
          </section>
        )}

        <FieldGroup className="gap-5">
          <FieldSet className="min-w-0 gap-3">
            <FieldLegend variant="label" className="mb-2">
              Sky Region
            </FieldLegend>
            <Field className="min-w-0 gap-1.5">
              <FieldLabel htmlFor="analysis-find" className="text-xs">
                Coordinates or Name
              </FieldLabel>
              <div className="flex gap-2">
                <input
                  id="analysis-find"
                  className={fieldClass}
                  type="text"
                  placeholder="08h55m10.8s -07d14m42s, or R Draconis"
                  value={findText}
                  onChange={(event) => setFindText(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter") return;
                    event.preventDefault();
                    if (findText.trim() && !finding) onFind(findText);
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  className="h-9 shrink-0"
                  aria-label="Find coordinates or name"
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
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant="outline" className="w-full" onClick={onUseView}>
                <ScanIcon data-icon="inline-start" /> Use Current View
              </Button>
              <Button type="button" variant="outline" className="w-full" onClick={onSelectMap}>
                <CrosshairIcon data-icon="inline-start" /> Pick On Map
              </Button>
            </div>
            {viewMessage ? (
              <p role="status" className="text-xs leading-5">
                {viewMessage}
              </p>
            ) : (
              <p className="text-xs leading-5 text-muted-foreground">
                Use what you are looking at (up to 1° wide), or click the sky to set a center.
              </p>
            )}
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
                onChange={(event) => fields.setWidth(event.target.value)}
                onBlur={fields.preview}
                required
              />
            </Field>
            <p className="text-xs leading-5 text-muted-foreground">
              The outline shows the requested field; actual valid-pixel coverage may be smaller.
            </p>
          </FieldSet>

          <FieldSet className="min-w-0 gap-3 border-t pt-4">
            <FieldLegend className="sr-only">Observation Dates</FieldLegend>
            <p className="text-sm font-medium" aria-hidden="true">
              Observation Dates
            </p>
            <FieldGroup className="grid grid-cols-2 gap-3">
              <Field className="min-w-0 gap-1.5">
                <FieldLabel htmlFor="analysis-start" className="text-xs">
                  Start Date (UTC)
                </FieldLabel>
                <input
                  id="analysis-start"
                  className={fieldClass}
                  type="date"
                  value={fields.start}
                  onChange={(event) => fields.setStart(event.target.value)}
                  required
                />
              </Field>
              <Field className="min-w-0 gap-1.5">
                <FieldLabel htmlFor="analysis-end" className="text-xs">
                  End Date (UTC)
                </FieldLabel>
                <input
                  id="analysis-end"
                  className={fieldClass}
                  type="date"
                  value={fields.end}
                  onChange={(event) => fields.setEnd(event.target.value)}
                  required
                />
              </Field>
            </FieldGroup>
          </FieldSet>

          <Field className="min-w-0 gap-1.5">
            <FieldLabel htmlFor="analysis-wavelength" className="text-sm">
              Wavelength
            </FieldLabel>
            <select
              id="analysis-wavelength"
              className={fieldClass}
              value={fields.freq}
              onChange={(event) => fields.setFreq(event.target.value as RegionInput["freq"])}
            >
              <option value="0.910um">0.910 µm</option>
              <option value="0.931um">0.931 µm</option>
            </select>
          </Field>
        </FieldGroup>

        {message && (!job || action === "form") && (
          <p role="alert" className="text-xs leading-5">
            {message}
          </p>
        )}
        {estimate && (
          <p role="status" aria-live="polite" className="text-xs leading-5 text-muted-foreground">
            {estimate}
          </p>
        )}
        <Button type="submit" className="h-9 w-full" disabled={busy}>
          Load Region
        </Button>
      </form>
    </ScrollArea>
  );
}
