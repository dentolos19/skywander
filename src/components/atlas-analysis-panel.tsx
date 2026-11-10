import { cn } from "cn";
import { CrosshairIcon } from "lucide-react";
import { type FormEventHandler, useState } from "react";

import { Button } from "#/components/ui/button";
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "#/components/ui/field";
import { ScrollArea } from "#/components/ui/scroll-area";
import type { RegionInput, RegionRequest } from "#/lib/atlas/regions";

const fieldClass =
  "h-9 min-w-0 w-full rounded-lg border border-input bg-background px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 sm:text-sm";

export function AtlasAnalysisPanel({
  active,
  busy,
  cancelError,
  canceling,
  fields,
  job,
  message,
  onCancel,
  onRefresh,
  onRetry,
  onSelectMap,
  onSubmit,
  stage,
  statusError,
}: {
  active: boolean;
  busy: boolean;
  cancelError?: string;
  canceling?: string;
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
  onSelectMap: () => void;
  onSubmit: FormEventHandler<HTMLFormElement>;
  stage: string;
  statusError: string;
}) {
  const [action, setAction] = useState<"form" | "job">("form");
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
            <Button type="button" variant="outline" className="w-full" onClick={onSelectMap}>
              <CrosshairIcon data-icon="inline-start" /> Select Center On Map
            </Button>
            <p className="text-xs leading-5 text-muted-foreground">
              Click or tap the sky, or focus the map and press Enter. Escape cancels.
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
        <Button type="submit" className="h-9 w-full" disabled={busy}>
          Load Region
        </Button>
      </form>
    </ScrollArea>
  );
}
