import { Schema } from "effect";
import { ChartSplineIcon, LoaderCircleIcon } from "lucide-react";
import { useId, useRef, useState } from "react";

import { SkyPanel } from "#/components/sky-panel";
import { Button } from "#/components/ui/button";
import { Popover, PopoverTrigger } from "#/components/ui/popover";
import { ScrollArea } from "#/components/ui/scroll-area";
import {
  contaminationSummary,
  describeFlags,
  DETECTOR_COLOURS,
  FLAG_MEANINGS,
  mJy,
  plotPoints,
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
}: {
  getView: () => { center: [number, number]; fov: number } | null;
  initialDates?: { start: string; end: string };
}) {
  const ids = useId();
  const [start, setStart] = useState(initialDates?.start ?? "2026-07-01");
  const [end, setEnd] = useState(initialDates?.end ?? "2026-10-31");
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const [message, setMessage] = useState("");
  const [plotted, setPlotted] = useState<Plotted | null>(null);
  const run = useRef(0);

  const clearResult = () => {
    setPlotted(null);
    setMessage("");
    setState("idle");
  };

  const plot = async () => {
    const view = getView();
    if (!view) return;
    const [ra, dec] = view.center;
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
        signal: AbortSignal.timeout(300_000),
      });
      const body: unknown = await response.json().catch(() => undefined);
      if (id !== run.current) return;
      if (!response.ok) {
        const detail = typeof body === "object" && body && "error" in body ? String(body.error) : undefined;
        setState("error");
        setMessage(spectrumErrorMessage(response.status, detail));
        return;
      }
      setPlotted({ ra, dec, result: Schema.decodeUnknownSync(SpectrumResult)(body) });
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
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" aria-label="Spectrum">
          <ChartSplineIcon /> Spectrum
        </Button>
      </PopoverTrigger>
      <SkyPanel
        className="max-h-[min(44rem,var(--radix-popover-content-available-height),calc(100svh-2rem))]"
        title="Spectrum"
        description="Brightness (flux density) of the source at the map center, color by color."
      >
        {/* Scroll inside the panel so the title and close button stay on screen on short phones. */}
        <ScrollArea className="min-h-0 shrink" type="always">
          <div className="flex flex-col gap-4 pt-4 pr-3 pb-1">
            <p className="text-xs leading-5 text-muted-foreground">
              Spectrum uses QR3 observations only. Region imagery may also include DR1; choose a period with QR3
              coverage if the selected region's dates have no matching spectrum.
            </p>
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
            <Button type="button" onClick={plot} disabled={state === "loading" || !start || !end || start > end}>
              {state === "loading" ? <LoaderCircleIcon className="animate-spin" /> : <ChartSplineIcon />}
              {state === "loading" ? "Reading exposures (1 to 3 minutes)…" : "Plot Spectrum At Map Center"}
            </Button>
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
                    The observation index is incomplete. These measurements include currently indexed exposures;
                    more observations may become available.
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
                      {shape.marks.map((mark) => {
                        const colour = DETECTOR_COLOURS[mark.point.detector] ?? "#e5e7eb";
                        return (
                          <g key={`${mark.point.observed_at}-${mark.point.wavelength_um}`}>
                            <line
                              x1={mark.cx}
                              x2={mark.cx}
                              y1={mark.top}
                              y2={mark.bottom}
                              stroke={colour}
                              opacity="0.55"
                            />
                            {mark.point.flags_at_source.length > 0 ? (
                              <circle cx={mark.cx} cy={mark.cy} r="3.5" fill="none" stroke={colour} strokeWidth="1.5" />
                            ) : (
                              <circle cx={mark.cx} cy={mark.cy} r="3" fill={colour} />
                            )}
                            <title>
                              {mark.point.wavelength_um.toFixed(3)} µm · {mark.point.detector} ·{" "}
                              {mark.point.observed_at.slice(0, 10)} · {mJy(mark.point.flux_jy).toFixed(1)} ±{" "}
                              {mJy(mark.point.error_jy).toFixed(1)} mJy · signal-to-noise {mark.point.snr.toFixed(0)}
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
                      How to read it: the vertical line through each dot is its uncertainty. Hollow dots may be affected
                      by contamination (see the note below).
                    </p>
                    <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                      {detectors.map((name) => (
                        <span key={name} className="inline-flex items-center gap-1">
                          <span className="size-2 rounded-full" style={{ background: DETECTOR_COLOURS[name] }} />
                          {name.replace("SPHEREx-", "Detector ")}
                        </span>
                      ))}
                    </p>
                  </>
                )}
                <Contamination points={plotted.result.points} />
                {plotted.result.points.length > 0 && (
                  <p className="text-xs leading-5 text-muted-foreground">
                    How sure are these numbers? Brightness is fitted from the shape of the star's image, with the sky
                    background removed and bad pixels left out. Each error bar includes an extra 5% allowance, measured
                    on five steady stars. On those stars, brightness at 3.4 µm came out 2–9% lower than the WISE W1
                    catalog (median 3% lower). No catalog check was made at 0.75–1.1 µm. Exposures are from {dates[0]}{" "}
                    to {dates.at(-1)}, so a star that changes brightness mixes dates.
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
