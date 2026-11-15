import { Schema } from "effect";
import { ChartSplineIcon, CrosshairIcon, LoaderCircleIcon } from "lucide-react";
import { Tabs } from "radix-ui";
import { useEffect, useId, useRef, useState } from "react";

import { SkyPanel } from "#/components/sky-panel";
import { Button } from "#/components/ui/button";
import { Popover, PopoverTrigger } from "#/components/ui/popover";
import { ScrollArea } from "#/components/ui/scroll-area";
import {
  bestBand,
  contaminationSummary,
  describeFlags,
  DETECTOR_COLOURS,
  FLAG_MEANINGS,
  matchedPoints,
  mJy,
  plotPoints,
  plotTime,
  spectrumCounts,
  spectrumEmptyMessage,
  spectrumErrorMessage,
  SpectrumResult,
} from "#/lib/atlas/spectrum";

const W = 320;
const H = 160;
const AXIS = 52; // room left of the plot for the brightness labels
const fieldClass =
  "h-9 min-w-0 w-full rounded-lg border border-input bg-background px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 sm:text-sm";
type Plotted = { ra: number; dec: number; result: SpectrumResult };

/** The API uses an exclusive UTC end while the panel displays an inclusive date. */
export const spectrumEndExclusive = (through: string) =>
  new Date(Date.parse(`${through}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

export function AtlasSpectrum({
  getView,
  initialDates,
  onOpenChange,
  onPosition,
  onSelectMap,
  open,
  position,
  selectedObject,
  selecting,
}: {
  getView: () => { center: [number, number]; fov: number } | null;
  initialDates: { start: string; end: string };
  onOpenChange: (open: boolean) => void;
  onPosition: (position: [number, number]) => void;
  onSelectMap: () => void;
  open: boolean;
  position?: [number, number];
  selectedObject?: { name: string; position: [number, number] };
  selecting: boolean;
}) {
  const ids = useId();
  const [start, setStart] = useState(initialDates.start);
  const [end, setEnd] = useState(initialDates.end);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const [message, setMessage] = useState("");
  const [plotted, setPlotted] = useState<Plotted | null>(null);
  const [band, setBand] = useState(0);
  const run = useRef(0);
  const request = useRef<AbortController | null>(null);
  const choosing = useRef(false);

  useEffect(
    () => () => {
      run.current += 1;
      request.current?.abort();
    },
    [],
  );

  const clearResult = () => {
    run.current += 1;
    request.current?.abort();
    request.current = null;
    setPlotted(null);
    setMessage("");
    setState("idle");
  };

  const choose = (next: [number, number]) => {
    clearResult();
    onPosition(next);
  };

  const plot = async () => {
    if (!position) return;
    const [ra, dec] = position;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const id = ++run.current;
    setState("loading");
    // Clear the previous answer so an error for this request is never read alongside an older result.
    setPlotted(null);
    setMessage("");
    try {
      const params = new URLSearchParams({
        ra: (((ra % 360) + 360) % 360) + "",
        dec: String(dec),
        start,
        end: spectrumEndExclusive(end),
      });
      const response = await fetch(`/api/sky/spectrum?${params}`, {
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(300_000)]),
      });
      const body: unknown = await response.json().catch(() => undefined);
      if (id !== run.current) return;
      if (!response.ok) {
        const detail = typeof body === "object" && body && "error" in body ? String(body.error) : undefined;
        setState("error");
        setMessage(spectrumErrorMessage(response.status, detail));
        return;
      }
      const result = Schema.decodeUnknownSync(SpectrumResult)(body);
      setBand(bestBand(result.points));
      setPlotted({ ra, dec, result });
      setState("idle");
    } catch (error) {
      if (id !== run.current) return;
      setState("error");
      const timedOut = error instanceof DOMException && error.name === "TimeoutError";
      setMessage(spectrumErrorMessage(timedOut ? "timeout" : error instanceof TypeError ? "network" : 502));
    }
  };

  const shape = plotted ? plotPoints(plotted.result.points, W, H) : null;
  const detectors = plotted ? [...new Set(plotted.result.points.map((p) => p.detector))].sort() : [];
  const dates = plotted ? plotted.result.points.map((p) => p.observed_at.slice(0, 10)).sort() : [];

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="outline" aria-label="Spectrum" data-walkthrough="spectrum">
          <ChartSplineIcon /> Spectrum
        </Button>
      </PopoverTrigger>
      <SkyPanel
        className="h-[min(44rem,var(--radix-popover-content-available-height),calc(100svh-2rem))]"
        title="Spectrum"
        description="Explore measured brightness at a selected sky position."
        onCloseAutoFocus={(event) => {
          if (choosing.current || selecting) event.preventDefault();
          choosing.current = false;
        }}
      >
        {/* Scroll inside the panel so the title and close button stay on screen on short phones. */}
        <ScrollArea className="min-h-0 flex-1" type="always">
          <div className="flex flex-col gap-4 pt-4 pr-3 pb-1">
            <p className="text-xs leading-5 text-muted-foreground">
              DR1 and QR3 exposures provide the available measurements; a position may have fewer than 102 colors.
              Wavelengths are approximate visualization values, and observations can cover different dates.
            </p>
            <div className="space-y-2">
              <p className="text-sm font-medium">Sky Position</p>
              <p className="text-xs text-muted-foreground tabular-nums" role="status">
                {position
                  ? `RA ${position[0].toFixed(4)}°, Dec ${position[1].toFixed(4)}°`
                  : "Choose a position to measure."}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={state === "loading"}
                  onClick={() => {
                    const view = getView();
                    if (view) choose(view.center);
                  }}
                >
                  Use Map Center
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={state === "loading"}
                  onClick={() => {
                    clearResult();
                    choosing.current = true;
                    onSelectMap();
                  }}
                >
                  <CrosshairIcon /> Pick On Map
                </Button>
              </div>
              {selectedObject && (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full"
                    disabled={state === "loading"}
                    onClick={() => choose(selectedObject.position)}
                  >
                    Use {selectedObject.name}
                  </Button>
                  <p className="text-xs leading-5 text-muted-foreground">
                    Object coordinates are reference positions and may change by the observation date.
                  </p>
                </>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-xs text-muted-foreground" htmlFor={`${ids}-start`}>
                From (UTC)
                <input
                  id={`${ids}-start`}
                  className={fieldClass}
                  type="date"
                  value={start}
                  disabled={state === "loading"}
                  onChange={(e) => {
                    setStart(e.target.value);
                    clearResult();
                  }}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs text-muted-foreground" htmlFor={`${ids}-end`}>
                Through (UTC)
                <input
                  id={`${ids}-end`}
                  className={fieldClass}
                  type="date"
                  value={end}
                  disabled={state === "loading"}
                  onChange={(e) => {
                    setEnd(e.target.value);
                    clearResult();
                  }}
                />
              </label>
            </div>
            <Button
              type="button"
              onClick={plot}
              disabled={state === "loading" || !position || !start || !end || start > end}
            >
              {state === "loading" ? <LoaderCircleIcon className="animate-spin" /> : <ChartSplineIcon />}
              {state === "loading" ? "Reading exposures (1 to 3 minutes)…" : "Plot Spectrum"}
            </Button>
            {state === "loading" && (
              <p role="status" className="text-xs text-muted-foreground">
                You can close this panel while it finishes.
              </p>
            )}
            {state === "error" && (
              <p
                role="alert"
                className="rounded-md border border-destructive/50 bg-destructive/10 p-2 text-sm leading-5"
              >
                {message}
              </p>
            )}
            {plotted && shape && (
              <section aria-label="Spectrum chart" className="flex flex-col gap-2">
                <p className="text-xs text-muted-foreground">
                  RA {plotted.ra.toFixed(4)}°, Dec {plotted.dec.toFixed(4)}° · {spectrumCounts(plotted.result)}
                </p>
                {plotted.result.index_complete === false && (
                  <p role="status" className="text-xs leading-5 text-muted-foreground">
                    The observation index is incomplete. These measurements include currently indexed exposures; more
                    observations may become available.
                  </p>
                )}
                {plotted.result.points.length === 0 ? (
                  <p
                    role="status"
                    className="rounded-md border border-amber-400/40 bg-amber-400/10 p-2 text-sm leading-5"
                  >
                    {spectrumEmptyMessage(plotted.result)}
                  </p>
                ) : (
                  <>
                    <Tabs.Root defaultValue="spectrum">
                      <Tabs.List aria-label="Measurement views" className="grid grid-cols-2 rounded-lg bg-muted p-1">
                        <Tabs.Trigger
                          value="spectrum"
                          className="rounded-md px-2 py-2 text-xs font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=active]:bg-background data-[state=active]:text-foreground"
                        >
                          Spectrum
                        </Tabs.Trigger>
                        <Tabs.Trigger
                          value="time"
                          className="rounded-md px-2 py-2 text-xs font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=active]:bg-background data-[state=active]:text-foreground"
                        >
                          Brightness Over Time
                        </Tabs.Trigger>
                      </Tabs.List>
                      <Tabs.Content value="spectrum" className="space-y-2 pt-3">
                        <p className="text-xs leading-5">
                          Each dot is one SPHEREx exposure of this spot, in its own infrared color and on its own date.
                        </p>
                        <p className="text-xs font-medium text-muted-foreground">Brightness (mJy)</p>
                        <svg
                          viewBox={`${-AXIS} -6 ${AXIS + W + 12} ${H + 30}`}
                          role="img"
                          aria-label="Brightness against wavelength"
                          className="w-full"
                        >
                          <line x1="0" y1={H} x2={W} y2={H} stroke="currentColor" opacity="0.4" />
                          <line x1="0" y1="0" x2="0" y2={H} stroke="currentColor" opacity="0.4" />
                          {shape.marks.map((mark, markIndex) => {
                            const colour = DETECTOR_COLOURS[mark.point.detector] ?? "#e5e7eb";
                            return (
                              <g key={`${mark.point.source_id ?? mark.point.observed_at}-${markIndex}`}>
                                <line
                                  x1={mark.cx}
                                  x2={mark.cx}
                                  y1={mark.top}
                                  y2={mark.bottom}
                                  stroke={colour}
                                  opacity="0.55"
                                />
                                {mark.point.flags_at_source.length > 0 ? (
                                  <circle
                                    cx={mark.cx}
                                    cy={mark.cy}
                                    r="3.5"
                                    fill="none"
                                    stroke={colour}
                                    strokeWidth="1.5"
                                  />
                                ) : (
                                  <circle cx={mark.cx} cy={mark.cy} r="3" fill={colour} />
                                )}
                                <title>
                                  {mark.point.wavelength_um.toFixed(3)} µm · bandwidth{" "}
                                  {mark.point.bandwidth_um.toFixed(3)} µm · {mark.point.detector} ·{" "}
                                  {mark.point.observed_at} · {mark.point.release?.toUpperCase() ?? "Release unknown"} ·{" "}
                                  {mJy(mark.point.flux_jy).toFixed(1)} ± {mJy(mark.point.error_jy).toFixed(1)} mJy ·
                                  signal-to-noise {mark.point.snr.toFixed(1)} · reduced χ² {mark.point.chi2.toFixed(1)}
                                  {mark.point.flags_at_source.length > 0
                                    ? `
Flags at the source: ${describeFlags(mark.point.flags_at_source).join("; ")}`
                                    : ""}
                                  {mark.point.flags_near.length > 0
                                    ? `
Flags nearby: ${mark.point.flags_near.join(", ")}`
                                    : ""}
                                </title>
                              </g>
                            );
                          })}
                          <text x="0" y={H + 14} fontSize="10" fill="currentColor" opacity="0.7">
                            {shape.x[0].toFixed(2)} µm
                          </text>
                          <text x={W} y={H + 14} fontSize="10" textAnchor="end" fill="currentColor" opacity="0.7">
                            {shape.x[1].toFixed(2)} µm
                          </text>
                          {/* Brightness labels sit left of the axis so they never cover points. */}
                          <text
                            x="-6"
                            y="4"
                            fontSize="10"
                            textAnchor="end"
                            dominantBaseline="middle"
                            fill="currentColor"
                            opacity="0.7"
                          >
                            {shape.y[1].toFixed(0)} mJy
                          </text>
                          <text
                            x="-6"
                            y={H}
                            fontSize="10"
                            textAnchor="end"
                            dominantBaseline="middle"
                            fill="currentColor"
                            opacity="0.7"
                          >
                            {shape.y[0].toFixed(0)}
                          </text>
                        </svg>
                        <p className="text-center text-xs font-medium text-muted-foreground">
                          Wavelength (µm): the color of infrared light, shorter to longer
                        </p>
                        <p className="text-xs leading-5 text-muted-foreground">
                          How to read it: the vertical line through each dot is its uncertainty. Hollow dots may be
                          affected by contamination (see the note below).
                        </p>
                        <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                          {detectors.map((name) => (
                            <span key={name} className="inline-flex items-center gap-1">
                              <span className="size-2 rounded-full" style={{ background: DETECTOR_COLOURS[name] }} />
                              {name.replace("SPHEREx-", "Detector ")}
                            </span>
                          ))}
                        </p>
                      </Tabs.Content>
                      <Tabs.Content value="time" className="space-y-2 pt-3">
                        <BrightnessTime points={plotted.result.points} band={band} onBand={setBand} />
                      </Tabs.Content>
                    </Tabs.Root>
                  </>
                )}
                <Contamination points={plotted.result.points} />
                {plotted.result.points.length > 0 && (
                  <p className="text-xs leading-5 text-muted-foreground">
                    How sure are these numbers? Brightness is fitted from the shape of the star's image, with the sky
                    background removed and bad pixels left out. Each error bar includes an extra 5% allowance based on
                    five QR3 steady stars; DR1 has not been checked against catalogs. Wavelengths use the visualization
                    WCS-WAVE values; science analysis needs the CWAVE/CBAND calibration product. Exposures are from{" "}
                    {dates[0]} to {dates.at(-1)}, so a star that changes brightness mixes dates. Low signal-to-noise or
                    a poor fit can make a measurement unreliable; a point alone does not establish a detection or
                    variability.
                  </p>
                )}
              </section>
            )}
          </div>
        </ScrollArea>
      </SkyPanel>
    </Popover>
  );
}

function BrightnessTime({
  points,
  band,
  onBand,
}: {
  points: SpectrumResult["points"];
  band: number;
  onBand: (index: number) => void;
}) {
  const id = useId();
  const anchor = points[band];
  if (!anchor) return null;
  const selected = matchedPoints(points, anchor);
  const plot = plotTime(selected, W, H);
  const days = new Set(selected.map((point) => point.observed_at.slice(0, 10))).size;
  const formatDate = (time: number) => new Date(time).toISOString().slice(0, 10);
  return (
    <div className="space-y-2">
      <label htmlFor={`${id}-band`} className="block text-xs font-medium">
        Match Wavelength
      </label>
      <select
        id={`${id}-band`}
        className={fieldClass}
        value={band}
        onChange={(event) => onBand(Number(event.target.value))}
      >
        {points.map((point, index) => (
          <option key={`${point.source_id ?? point.observed_at}-${index}`} value={index}>
            {point.wavelength_um.toFixed(3)} µm · {point.detector.replace("SPHEREx-", "Detector ")} ·{" "}
            {point.observed_at.slice(0, 10)}
          </option>
        ))}
      </select>
      <p className="text-xs leading-5 text-muted-foreground">
        Showing {selected.length} nearby-wavelength {selected.length === 1 ? "measurement" : "measurements"} on {days}{" "}
        UTC {days === 1 ? "date" : "dates"} from the same detector. Their bandpasses are similar, not identical; changes
        can reflect wavelength or coverage rather than variability.
      </p>
      {days < 2 && (
        <p role="status" className="text-xs text-muted-foreground">
          More than one date is needed to compare brightness over time.
        </p>
      )}
      {plot.marks.length > 0 && (
        <>
          <p className="text-xs font-medium text-muted-foreground">Brightness (mJy)</p>
          <svg
            viewBox={`${-AXIS} -6 ${AXIS + W + 12} ${H + 30}`}
            role="img"
            aria-label="Measured brightness over time"
            className="w-full"
          >
            <line x1="0" y1={H} x2={W} y2={H} stroke="currentColor" opacity="0.4" />
            <line x1="0" y1="0" x2="0" y2={H} stroke="currentColor" opacity="0.4" />
            {plot.marks.map((mark, index) => {
              const colour = DETECTOR_COLOURS[mark.point.detector] ?? "#e5e7eb";
              return (
                <g key={`${mark.point.source_id ?? mark.point.observed_at}-${index}`}>
                  <line x1={mark.cx} x2={mark.cx} y1={mark.top} y2={mark.bottom} stroke={colour} opacity="0.55" />
                  <circle
                    cx={mark.cx}
                    cy={mark.cy}
                    r="3.5"
                    fill={mark.point.flags_at_source.length ? "none" : colour}
                    stroke={colour}
                    strokeWidth="1.5"
                  />
                  <title>
                    {mark.point.observed_at} · {mark.point.wavelength_um.toFixed(3)} µm · bandwidth{" "}
                    {mark.point.bandwidth_um.toFixed(3)} µm · {mark.point.release?.toUpperCase() ?? "Release unknown"} ·{" "}
                    {mJy(mark.point.flux_jy).toFixed(1)} ± {mJy(mark.point.error_jy).toFixed(1)} mJy · signal-to-noise{" "}
                    {mark.point.snr.toFixed(1)} · reduced χ² {mark.point.chi2.toFixed(1)} ·{" "}
                    {mark.point.flags_at_source.length
                      ? describeFlags(mark.point.flags_at_source).join("; ")
                      : "No source contamination flags"}
                    {mark.point.flags_near.length ? `; nearby: ${mark.point.flags_near.join(", ")}` : ""}
                  </title>
                </g>
              );
            })}
            <text x="0" y={H + 14} fontSize="10" fill="currentColor" opacity="0.7">
              {formatDate(plot.x[0])}
            </text>
            {plot.x[1] !== plot.x[0] && (
              <text x={W} y={H + 14} fontSize="10" textAnchor="end" fill="currentColor" opacity="0.7">
                {formatDate(plot.x[1])}
              </text>
            )}
            <text
              x="-6"
              y="4"
              fontSize="10"
              textAnchor="end"
              dominantBaseline="middle"
              fill="currentColor"
              opacity="0.7"
            >
              {plot.y[1].toFixed(0)} mJy
            </text>
            <text
              x="-6"
              y={H}
              fontSize="10"
              textAnchor="end"
              dominantBaseline="middle"
              fill="currentColor"
              opacity="0.7"
            >
              {plot.y[0].toFixed(0)}
            </text>
          </svg>
          <p className="text-xs leading-5 text-muted-foreground">
            The vertical lines show uncertainty; hollow dots carry source contamination flags. No interpolation is
            shown.
          </p>
          <details className="text-xs">
            <summary className="cursor-pointer font-medium">Measurements ({selected.length})</summary>
            <div className="overflow-x-auto pt-2">
              <table className="w-full text-left tabular-nums">
                <thead>
                  <tr>
                    <th>Date (UTC)</th>
                    <th>µm</th>
                    <th>Bandwidth (µm)</th>
                    <th>mJy ± Error</th>
                    <th>Signal-to-noise</th>
                    <th>Reduced χ²</th>
                    <th>Source</th>
                    <th>Flags</th>
                  </tr>
                </thead>
                <tbody>
                  {plot.marks.map(({ point }, index) => (
                    <tr key={`${point.source_id ?? point.observed_at}-${index}`}>
                      <td className="pr-2 whitespace-nowrap">{point.observed_at}</td>
                      <td className="pr-2">{point.wavelength_um.toFixed(3)}</td>
                      <td className="pr-2">{point.bandwidth_um.toFixed(3)}</td>
                      <td className="pr-2 whitespace-nowrap">
                        {mJy(point.flux_jy).toFixed(1)} ± {mJy(point.error_jy).toFixed(1)}
                      </td>
                      <td className="pr-2">{point.snr.toFixed(1)}</td>
                      <td className="pr-2">{point.chi2.toFixed(1)}</td>
                      <td className="pr-2" title={point.source_id}>
                        {point.release?.toUpperCase() ?? "Unknown"}
                      </td>
                      <td>
                        {point.flags_at_source.length
                          ? `At source: ${point.flags_at_source.join(", ")}`
                          : "None at source"}
                        {point.flags_near.length ? `; nearby: ${point.flags_near.join(", ")}` : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </div>
  );
}

function Contamination({ points }: { points: SpectrumResult["points"] }) {
  const { flagged, total, names } = contaminationSummary(points);
  if (total === 0) return null;
  return flagged === 0 ? (
    <p className="text-xs text-muted-foreground">No contamination flags at the source in any of these exposures.</p>
  ) : (
    <p role="status" className="rounded-md border border-amber-400/40 bg-amber-400/10 p-2 text-xs leading-5">
      <strong>
        {flagged} of {total} exposures
      </strong>{" "}
      carry contamination flags at the source (hollow dots):{" "}
      {names.map((name) => `${name} (${FLAG_MEANINGS[name] ?? name})`).join("; ")}. Treat those fluxes with caution.
    </p>
  );
}
