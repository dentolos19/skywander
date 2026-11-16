import { Option, Schema } from "effect";
import { LoaderCircleIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "#/components/ui/button";
import { ScrollArea } from "#/components/ui/scroll-area";
import {
  CubeResult,
  DifferenceResult,
  discoveryLabel,
  EmptyDifferenceResult,
  productAsset,
  ProductInput,
  type ProductRequest,
  ProductRequest as ProductRequestSchema,
  RgbResult,
} from "#/lib/atlas/products";
import type { RegionParameters } from "#/lib/atlas/regions";

const fieldClass =
  "h-10 min-w-0 w-full rounded-lg border border-input bg-background px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 sm:text-sm";
const terminal = new Set(["ready", "empty", "failed", "limited", "canceled"]);
const Products = Schema.Struct({ products: Schema.Array(ProductRequestSchema) });
const labels: Record<ProductRequest["state"], string> = {
  queued: "Queued",
  discovering: "Finding Source Data",
  reading: "Reading Source Data",
  processing: "Processing",
  publishing: "Publishing",
  ready: "Ready",
  empty: "No Usable Data",
  failed: "Failed",
  limited: "Work Limit Reached",
  canceled: "Canceled",
};
const title = (job: ProductRequest) =>
  job.parameters.kind === "candidates"
    ? "Candidate Search"
    : job.parameters.kind === "cube"
      ? "102-Channel Cube"
      : job.parameters.kind === "rgb"
        ? "False-Color Composite"
        : "Calibrated Exposure Difference";
const geometry = (job: ProductRequest) => {
  const params = job.parameters;
  if (params.kind === "candidates") return `Region ${params.request_id.slice(0, 8)}`;
  return params.kind === "rgb"
    ? `Cube ${params.cube_id.slice(0, 8)}`
    : `RA ${params.ra.toFixed(3)}°, Dec ${params.dec.toFixed(3)}° · ${params.size_deg}°`;
};

async function readResponse(response: Response) {
  const data: unknown = await response.json();
  if (!response.ok) {
    const problem = Schema.decodeUnknownOption(Schema.Struct({ error: Schema.String }))(data);
    throw new Error(Option.isSome(problem) ? problem.value.error : "The product request could not be completed.");
  }
  return Schema.decodeUnknownSync(ProductRequestSchema)(data);
}

export function AtlasProducts({
  active,
  onRegions,
  currentProduct,
  currentChannel,
  region,
  onRunningChange,
  onView,
}: {
  active: boolean;
  onRegions?: () => void;
  currentProduct?: string;
  currentChannel?: number;
  region: RegionParameters | null;
  onRunningChange?: (running: boolean) => void;
  onView: (id: string, channel?: number) => void;
}) {
  const initialDates = region ? { start: region.start_date, end: region.end_date } : undefined;
  const [jobs, setJobs] = useState<readonly ProductRequest[]>([]);
  const [selectedId, setSelectedId] = useState(currentProduct);
  const [selected, setSelected] = useState<ProductRequest | null>(null);
  const [kind, setKind] = useState<"cube" | "rgb" | "difference">("cube");
  const [channel, setChannel] = useState(0);
  const [colors, setColors] = useState<{ red?: number; green?: number; blue?: number }>({});
  const [differenceChannel, setDifferenceChannel] = useState("1");
  const [aStart, setAStart] = useState(initialDates?.start ?? "");
  const [aEnd, setAEnd] = useState(initialDates?.start ?? "");
  const [bStart, setBStart] = useState(initialDates && initialDates.end !== initialDates.start ? initialDates.end : "");
  const [bEnd, setBEnd] = useState(initialDates && initialDates.end !== initialDates.start ? initialDates.end : "");
  const [message, setMessage] = useState("");
  const [directoryMessage, setDirectoryMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const generation = useRef(0);

  const working = [selected, ...jobs].filter((item) => {
    if (!item || item.parameters.kind === "candidates" || terminal.has(item.state)) return false;
    if (item.id === selectedId) return true;
    const input = item.parameters;
    const source = input.kind === "rgb" ? jobs.find((cube) => cube.id === input.cube_id) : item;
    const parameters = source?.parameters;
    return (
      region &&
      parameters &&
      (parameters.kind === "cube" || parameters.kind === "difference") &&
      parameters.ra === region.ra &&
      parameters.dec === region.dec &&
      parameters.size_deg === (parameters.kind === "difference" ? Math.min(region.size_deg, 0.1) : region.size_deg)
    );
  });
  const running = busy || working.length > 0;
  const cubeRunning = working.some((item) => item?.parameters.kind === "cube");
  const rgbRunning = working.some((item) => item?.parameters.kind === "rgb");
  const differenceRunning = working.some((item) => item?.parameters.kind === "difference");

  useEffect(() => {
    onRunningChange?.(running);
    return () => onRunningChange?.(false);
  }, [running, onRunningChange]);

  useEffect(() => {
    if (currentProduct) setSelectedId(currentProduct);
  }, [currentProduct]);

  useEffect(() => {
    if (currentChannel !== undefined) setChannel(currentChannel);
  }, [currentProduct, currentChannel]);

  useEffect(() => {
    if (!active && !running) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const responses = await Promise.all([
          fetch("/api/sky/products", { signal: controller.signal }),
          selectedId ? fetch(`/api/sky/products/${selectedId}`, { signal: controller.signal }) : null,
        ]);
        if (!responses[0].ok) throw new Error("Product jobs are temporarily unavailable.");
        const list = Schema.decodeUnknownSync(Products)(await responses[0].json());
        const detail = responses[1] ? await readResponse(responses[1]) : null;
        if (controller.signal.aborted) return;
        setJobs(list.products);
        setSelected(detail);
        setDirectoryMessage("");
      } catch (error) {
        if (!controller.signal.aborted)
          setDirectoryMessage(error instanceof Error ? error.message : "Product jobs are temporarily unavailable.");
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(poll, 4000);
      }
    };
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [active, selectedId, revision, running]);

  const action = async (input: unknown, suffix = "") => {
    setMessage("");
    if (!suffix && Option.isNone(Schema.decodeUnknownOption(ProductInput)(input))) {
      setMessage(
        "Check the region, channel, and dates. Difference epochs must be ordered, disjoint, at most 31 days each, and within 400 days.",
      );
      return;
    }
    setBusy(true);
    const token = ++generation.current;
    try {
      const response = await fetch(suffix ? `/api/sky/products/${selectedId}/${suffix}` : "/api/sky/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(15_000),
      });
      const job = await readResponse(response);
      if (token !== generation.current) return;
      setSelectedId(job.id);
      setSelected(job);
      setRevision((value) => value + 1);
    } catch (error) {
      if (token === generation.current)
        setMessage(error instanceof Error ? error.message : "The product request could not be completed.");
    } finally {
      if (token === generation.current) setBusy(false);
    }
  };

  const job = selected?.id === selectedId ? selected : (jobs.find((item) => item.id === selectedId) ?? null);
  const cubeOption = job?.state === "ready" ? Schema.decodeUnknownOption(CubeResult)(job.result) : Option.none();
  const cube = Option.isSome(cubeOption) ? cubeOption.value : null;
  const rgbOption = job?.state === "ready" ? Schema.decodeUnknownOption(RgbResult)(job.result) : Option.none();
  const rgb = Option.isSome(rgbOption) ? rgbOption.value : null;
  const differenceOption =
    job?.state === "ready" ? Schema.decodeUnknownOption(DifferenceResult)(job.result) : Option.none();
  const difference = Option.isSome(differenceOption) ? differenceOption.value : null;
  const emptyOption =
    job?.state === "empty" ? Schema.decodeUnknownOption(EmptyDifferenceResult)(job.result) : Option.none();
  const empty = Option.isSome(emptyOption) ? emptyOption.value : null;
  const available = cube?.channels.filter((item) => item.available && item.preview) ?? [];
  const selectedChannel = available.find((item) => item.index === channel) ?? available[0];
  const defaults = {
    red: available.at(-1)?.index,
    green: available[Math.floor(available.length / 2)]?.index,
    blue: available[0]?.index,
  };
  const color = (name: "red" | "green" | "blue") =>
    available.some((item) => item.index === colors[name]) ? colors[name] : defaults[name];
  const numeric = (value: string) => (value.trim() ? Number(value) : Number.NaN);
  const base = region ? { ra: region.ra, dec: region.dec, size_deg: region.size_deg } : null;
  const selectJob = (value: ProductRequest) => {
    setSelectedId(value.id);
    setSelected(value);
    setChannel(value.id === currentProduct ? (currentChannel ?? 0) : 0);
    setColors({});
  };
  const selectChannel = (next: number) => {
    if (!cube || !job) return;
    const match =
      available.find((item) => item.index === next) ??
      (next > (selectedChannel?.index ?? 0)
        ? (available.find((item) => item.index > next) ?? available.at(-1))
        : ([...available].reverse().find((item) => item.index < next) ?? available[0]));
    if (!match) return;
    setChannel(match.index);
    onView(job.id, match.index);
  };
  const channelText = (item: (typeof available)[number]) =>
    `Channel ${item.number} · ${item.wavelength_um.toFixed(3)} µm`;

  return (
    <ScrollArea className="min-h-0 flex-1" type="always">
      <div className="flex flex-col gap-5 pt-4 pr-3 pb-5">
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer text-sm font-semibold">Shared Products ({jobs.length})</summary>
          <p className="mt-2 text-xs text-muted-foreground">
            Jobs are shared. Canceling stops processing for everyone.
          </p>
          {jobs.length === 100 && (
            <p className="mt-2 text-xs text-muted-foreground">
              Showing the 100 most recently updated jobs. Older products can still be opened using their saved links.
            </p>
          )}
          {jobs.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">No product jobs yet.</p>
          ) : (
            <div className="mt-2 flex max-h-52 flex-col gap-1 overflow-y-auto">
              {jobs.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`rounded-md p-2 text-left text-sm hover:bg-muted ${item.id === selectedId ? "bg-muted" : ""}`}
                  onClick={() => selectJob(item)}
                >
                  <span className="block font-medium">
                    {title(item)} · {labels[item.state]}
                  </span>
                  <span className="block text-xs text-muted-foreground">{geometry(item)}</span>
                </button>
              ))}
            </div>
          )}
        </details>
        {job && (
          <section aria-label="Selected product" className="rounded-lg border p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h3 className="text-sm font-semibold">{title(job)}</h3>
              <span className="text-xs text-muted-foreground">{labels[job.state]}</span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{geometry(job)}</p>
            {!terminal.has(job.state) && (
              <p className="mt-2 text-xs text-muted-foreground">
                {Object.entries(job.counts)
                  .map(([key, value]) => `${key.replaceAll("_", " ")}: ${value}`)
                  .join(" · ") || "Waiting for progress…"}
              </p>
            )}
            {job.error && <p className="mt-2 text-sm">{job.error}</p>}
            {empty && (
              <div className="mt-2 text-xs text-muted-foreground">
                {(["a", "b"] as const).map((epoch) => {
                  const item = empty.epochs[epoch];
                  return (
                    <div key={epoch}>
                      <p>
                        Period {epoch.toUpperCase()}: {item.examined} of {item.candidates} candidates examined
                        {item.sampled ? " (sampled)" : ""}; {item.prepared} prepared
                        {item.rejected === undefined ? "" : `, ${item.rejected} rejected`}
                        {item.read_failed === undefined ? "" : `, ${item.read_failed} read failures`}
                        {item.index_incomplete ? "; observation index incomplete" : ""}.
                      </p>
                      {Object.entries(item.rejection_reasons ?? {}).map(([reason, count]) => (
                        <p key={reason} className="mt-1">
                          {count} excluded: {reason}
                        </p>
                      ))}
                    </div>
                  );
                })}
                {Object.entries(empty.pair_rejections ?? {}).map(([reason, count]) => (
                  <p key={reason} className="mt-1">
                    {count} pairs excluded: {reason}
                  </p>
                ))}
                <p className="mt-2">
                  Try a different channel or date range. Choose a field with usable pixels and matching wavelengths on
                  both dates. Retrying the same inputs cannot restore masked pixels.
                </p>
              </div>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              {!terminal.has(job.state) && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  aria-busy={busy || undefined}
                  onClick={() => void action({}, "cancel")}
                >
                  Cancel
                </Button>
              )}
              {["failed", "limited", "canceled", "empty"].includes(job.state) && (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    aria-busy={busy || undefined}
                    onClick={() => void action({}, "retry")}
                  >
                    {busy && (
                      <LoaderCircleIcon aria-hidden="true" className="size-3 animate-spin motion-reduce:animate-none" />
                    )}
                    Retry
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    aria-busy={busy || undefined}
                    onClick={() => void action({}, "refresh")}
                  >
                    {busy && (
                      <LoaderCircleIcon aria-hidden="true" className="size-3 animate-spin motion-reduce:animate-none" />
                    )}
                    Start Again
                  </Button>
                  <p className="basis-full text-xs text-muted-foreground">
                    Retry keeps the existing source inventory and remaining work allowance. Start Again discovers
                    sources again with a fresh work allowance; attempt quotas still apply.
                  </p>
                </>
              )}
            </div>
            {cube && selectedChannel && (
              <div className="mt-3 flex flex-col gap-2">
                <p className="text-xs text-muted-foreground">
                  DR1 composite · {cube.date_start.slice(0, 10)} to {cube.date_end.slice(0, 10)} UTC · {cube.units}.
                  These dates describe the composite, not separate epochs.
                </p>
                <label className="text-xs font-medium" htmlFor="product-channel">
                  Spectral Channel
                </label>
                <select
                  id="product-channel"
                  className={fieldClass}
                  value={selectedChannel.index}
                  onChange={(event) => selectChannel(Number(event.target.value))}
                >
                  {cube.channels.map((item) => (
                    <option key={item.index} value={item.index} disabled={!item.available}>
                      {channelText(item)}
                      {item.available ? "" : item.unavailable_reason === "blank" ? " · Blank" : " · No Coverage"}
                    </option>
                  ))}
                </select>
                <input
                  aria-label="Spectral channel"
                  className="w-full accent-primary"
                  type="range"
                  min={0}
                  max={101}
                  value={selectedChannel.index}
                  onChange={(event) => selectChannel(Number(event.target.value))}
                />
                <p className="text-xs text-muted-foreground">
                  Coverage: {(selectedChannel.coverage * 100).toFixed(1)}%. Channels 51 and 52 are blank in the NASA DR1
                  cube.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" onClick={() => onView(job.id, selectedChannel.index)}>
                    View Channel
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => setKind("rgb")}>
                    {(busy || rgbRunning) && (
                      <LoaderCircleIcon aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
                    )}
                    Create Composite
                  </Button>
                  {productAsset(job.id, cube, "cube.fits") && (
                    <a className="self-center text-xs underline" href={productAsset(job.id, cube, "cube.fits")}>
                      Download Cube FITS
                    </a>
                  )}
                </div>
              </div>
            )}
            {rgb && (
              <div className="mt-3 flex flex-col gap-2 text-xs text-muted-foreground">
                <p>
                  DR1 composite · R/G/B channels {rgb.channels.red + 1}/{rgb.channels.green + 1}/{rgb.channels.blue + 1}{" "}
                  · {(rgb.coverage * 100).toFixed(1)}% common coverage. Colors are a stretched visualization.
                </p>
                <div className="flex items-center gap-3">
                  <Button type="button" size="sm" onClick={() => onView(job.id)}>
                    View Composite
                  </Button>
                  {productAsset(job.id, rgb, "rgb.fits") && (
                    <a className="underline" href={productAsset(job.id, rgb, "rgb.fits")}>
                      Download FITS
                    </a>
                  )}
                </div>
              </div>
            )}
            {(cube || rgb) && (
              <details className="mt-3 rounded-md border p-2 text-xs text-muted-foreground">
                <summary className="cursor-pointer font-medium text-foreground">NASA Source Tiles</summary>
                {(cube ?? rgb)?.source_tiles.map((source) => (
                  <p key={source.key} className="mt-2 break-all">
                    {source.key} · ETag {source.etag} · {source.bytes.toLocaleString()} bytes.
                  </p>
                ))}
              </details>
            )}
            {difference && (
              <div className="mt-3 flex flex-col gap-2 text-xs text-muted-foreground">
                <p>
                  Calibrated difference B − A. Red shows brighter in B, cyan brighter in A. Display range ±
                  {difference.display_scale_mjy_sr.toPrecision(3)} MJy/sr; inspect the FITS uncertainties and masks
                  before interpreting a change.
                </p>
                <p>
                  Channel {difference.channel.index + 1} · {difference.channel.center_um.toFixed(3)} µm ·{" "}
                  {(difference.quality.overlap_fraction * 100).toFixed(1)}% overlap. {difference.quality.matched_stars}{" "}
                  matched stars, median offset {difference.quality.median_offset_pixels.toFixed(2)} pixels and scatter{" "}
                  {difference.quality.scatter_pixels.toFixed(2)} pixels. Median flux ratio{" "}
                  {difference.quality.median_flux_ratio.toFixed(2)}.
                </p>
                <details className="rounded-md border p-2">
                  <summary className="cursor-pointer font-medium text-foreground">Exposure Pair &amp; Quality</summary>
                  <p className="mt-2">One exposure per period, not a stack of the whole period.</p>
                  {(["a", "b"] as const).map((epoch) => {
                    const item = difference.epochs[epoch];
                    return (
                      <div key={epoch} className="mt-2 break-all">
                        <p>
                          {epoch.toUpperCase()}: Observation {String(item.source.observation_id)} ·{" "}
                          {item.source.observed_at}
                        </p>
                        <p>
                          Examined {item.examined} of {item.candidates} candidates{item.sampled ? " (sampled)." : "."}{" "}
                          {discoveryLabel(item.source)}
                        </p>
                        <p>
                          Source: {item.source.uri} · ETag {item.source.etag}
                        </p>
                      </div>
                    );
                  })}
                  {Object.entries(difference.calibrations).map(([release, item]) => (
                    <p key={release} className="mt-2 break-all">
                      {release.toUpperCase()} calibration: {item.channel_key} (ETag {item.channel_etag});{" "}
                      {item.spectral_key} (ETag {item.spectral_etag}).
                    </p>
                  ))}
                </details>
                <p>
                  These residuals are exploratory: matching uses the embedded spectral lookup, not an independently
                  resolved calibration UUID. Bandpasses are similar but not identical. Noise is correlated and
                  calibration, background and other systematics are not fully modeled.
                </p>
                <div className="flex items-center gap-3">
                  <Button type="button" size="sm" onClick={() => onView(job.id)}>
                    View Difference
                  </Button>
                  {productAsset(job.id, difference, "difference.fits") && (
                    <a className="underline" href={productAsset(job.id, difference, "difference.fits")}>
                      Download FITS
                    </a>
                  )}
                </div>
              </div>
            )}
          </section>
        )}
        <section className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold">Create Product</h3>
          <label className="text-xs font-medium" htmlFor="product-kind">
            Product Type
          </label>
          <select
            id="product-kind"
            className={fieldClass}
            value={kind}
            onChange={(event) => setKind(event.target.value as typeof kind)}
          >
            <option value="cube">102-Channel DR1 Cube</option>
            <option value="rgb">False-Color Composite</option>
            <option value="difference">Calibrated Exposure Difference</option>
          </select>
          {!region && (
            <div className="flex items-center justify-between gap-3 rounded-lg border bg-background/40 p-2.5">
              <p className="text-xs leading-5 text-muted-foreground">Choose a region before creating a product.</p>
              {onRegions && (
                <Button type="button" variant="outline" size="sm" onClick={onRegions}>
                  Choose Region
                </Button>
              )}
            </div>
          )}
          {kind === "cube" && (
            <>
              <p className="text-xs text-muted-foreground">DR1 all-sky composite · 102 channels · 0.05°–1°.</p>
              <Button
                type="button"
                disabled={busy || !region}
                aria-busy={busy || cubeRunning || undefined}
                onClick={() => void action({ kind: "cube", ...base })}
              >
                {(busy || cubeRunning) && (
                  <LoaderCircleIcon aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
                )}
                Create Cube
              </Button>
            </>
          )}
          {kind === "rgb" && (
            <>
              {!cube || !job ? (
                <p className="text-sm text-muted-foreground">Choose a ready cube from Shared Products first.</p>
              ) : (
                <>
                  <p className="text-xs text-muted-foreground">
                    Choose three channels. Only their shared coverage is shown.
                  </p>
                  {(["red", "green", "blue"] as const).map((name) => (
                    <label key={name} className="text-xs font-medium capitalize">
                      {name}
                      <select
                        className={`${fieldClass} mt-1`}
                        value={color(name)}
                        onChange={(event) => setColors((value) => ({ ...value, [name]: Number(event.target.value) }))}
                      >
                        {available.map((item) => (
                          <option key={item.index} value={item.index}>
                            {channelText(item)}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                  <Button
                    type="button"
                    disabled={busy || !region || !available.length}
                    aria-busy={busy || rgbRunning || undefined}
                    onClick={() =>
                      void action({
                        kind: "rgb",
                        cube_id: job.id,
                        red: color("red"),
                        green: color("green"),
                        blue: color("blue"),
                      })
                    }
                  >
                    {(busy || rgbRunning) && (
                      <LoaderCircleIcon aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
                    )}
                    Create Composite
                  </Button>
                </>
              )}
            </>
          )}
          {kind === "difference" && (
            <>
              <p className="text-xs text-muted-foreground">
                Compare one checked exposure per period · 0.05°–0.1° · up to 31 days per period.
              </p>
              <p className="text-xs text-muted-foreground">
                Only pixels within each exposure’s calibrated PSF zone are compared. Coverage can be smaller than the
                cutout; an unsuitable pair produces an explanation instead of an image.
              </p>
              {region && region.size_deg > 0.1 && (
                <p className="text-xs text-muted-foreground">Uses a centered 0.1° cutout of the selected region.</p>
              )}
              <label className="text-xs font-medium">
                Channel Number (1–102)
                <input
                  className={`${fieldClass} mt-1`}
                  type="number"
                  min="1"
                  max="102"
                  step="1"
                  value={differenceChannel}
                  onChange={(event) => setDifferenceChannel(event.target.value)}
                />
              </label>
              <p className="text-xs text-muted-foreground">
                NASA DR1 cube channels 51 and 52 are blank and cannot be selected.
              </p>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ["Epoch A From", aStart, setAStart],
                    ["Epoch A Through", aEnd, setAEnd],
                    ["Epoch B From", bStart, setBStart],
                    ["Epoch B Through", bEnd, setBEnd],
                  ] as const
                ).map(([name, value, set]) => (
                  <label key={name} className="text-xs font-medium">
                    {name} (UTC)
                    <input
                      className={`${fieldClass} mt-1`}
                      type="date"
                      value={value}
                      onChange={(event) => set(event.target.value)}
                    />
                  </label>
                ))}
              </div>
              <Button
                type="button"
                disabled={busy || !region}
                aria-busy={busy || differenceRunning || undefined}
                onClick={() =>
                  void action({
                    kind: "difference",
                    ...base,
                    size_deg: region ? Math.min(0.1, region.size_deg) : undefined,
                    channel: numeric(differenceChannel) - 1,
                    epoch_a: { start_date: aStart, end_date: aEnd },
                    epoch_b: { start_date: bStart, end_date: bEnd },
                  })
                }
              >
                {(busy || differenceRunning) && (
                  <LoaderCircleIcon aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
                )}
                Run Subtraction
              </Button>
            </>
          )}
        </section>
        {(message || directoryMessage) && (
          <p role="status" className="rounded-lg border p-3 text-sm">
            {message || directoryMessage}
          </p>
        )}
      </div>
    </ScrollArea>
  );
}
