import { Effect, Schema } from "effect";
import { MapPinnedIcon, SlidersHorizontalIcon } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";

import { Button } from "#/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "#/components/ui/popover";
import { ScrollArea } from "#/components/ui/scroll-area";
import { getJson } from "#/lib/atlas/client";
import { type CachedRegion, CachedRegions, RegionInput, RegionRequest } from "#/lib/atlas/regions";

const terminal = new Set(["ready", "empty", "failed", "limited", "canceled"]);
const stages: Record<RegionRequest["state"], string> = {
  queued: "Waiting For Processor To Start",
  discovering: "Finding Observations",
  reading: "Reading Source Data",
  processing: "Processing Images",
  publishing: "Publishing Images",
  ready: "Ready",
  empty: "No Usable Imagery",
  failed: "Could Not Load Region",
  limited: "Work Limit Reached",
  canceled: "Canceled",
};
const fieldClass = "h-8 w-full rounded-lg border border-input bg-background px-2 text-base sm:text-sm";
const statusMessage = "Region information is temporarily unavailable. Please try again.";

export function regionRequestError(data: unknown) {
  const error = Schema.decodeUnknownOption(
    Schema.Struct({ error: Schema.String, retry_at: Schema.optionalKey(Schema.Unknown) }),
  )(data);
  if (error._tag === "None") return statusMessage;
  const retryAt = typeof error.value.retry_at === "string" ? new Date(error.value.retry_at) : null;
  if (retryAt && Number.isFinite(retryAt.getTime())) {
    const time = new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      second: "2-digit",
      timeZoneName: "short",
    }).format(retryAt);
    const punctuation = /[.!?]$/.test(error.value.error) ? "" : ".";
    return `${error.value.error}${punctuation} Try again ${time}.`;
  }
  return error.value.error;
}

async function submitRequest(url: string, body?: unknown) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(15_000),
  });
  const data: unknown = await response.json();
  if (!response.ok) throw new Error(regionRequestError(data));
  return Schema.decodeUnknownSync(RegionRequest)(data);
}

export function AtlasRegions({
  initialized,
  requestId,
  center,
  size,
  selecting,
  selectionVersion,
  watchVersion,
  directory,
  onPreview,
  onSelectMap,
  onCancelSelect,
  onOpen,
  onDetached,
  onUpdate,
}: {
  initialized: boolean;
  requestId?: string;
  center: [number, number] | null;
  size: number;
  selecting: boolean;
  selectionVersion: number;
  watchVersion: number;
  directory: ReturnType<typeof useAtlasRegionDirectory>;
  onPreview: (center: [number, number], size: number) => void;
  onSelectMap: () => void;
  onCancelSelect: () => void;
  onOpen: (value: RegionRequest | CachedRegion) => void;
  onDetached: (value: RegionRequest, previousRequest?: string) => void;
  onUpdate: (value: RegionRequest) => void;
}) {
  const [open, setOpen] = useState(false);
  const [ra, setRa] = useState("");
  const [dec, setDec] = useState("");
  const [width, setWidth] = useState(String(size));
  const [start, setStart] = useState("2026-07-23");
  const [end, setEnd] = useState("2026-07-23");
  const [freq, setFreq] = useState<RegionInput["freq"]>("0.910um");
  const [job, setJob] = useState<RegionRequest | null>(null);
  const [message, setMessage] = useState("");
  const [statusError, setStatusError] = useState("");
  const [busy, setBusy] = useState(false);
  const [refreshIndex, setRefreshIndex] = useState(0);
  const callback = useRef(onUpdate);
  callback.current = onUpdate;
  const seen = useRef("");
  const populatedJob = useRef("");
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!center) return;
    setRa(String(Number(center[0].toFixed(6))));
    setDec(String(Number(center[1].toFixed(6))));
  }, [center]);

  useEffect(() => {
    if (selectionVersion) setOpen(true);
  }, [selectionVersion]);

  useEffect(() => {
    if (watchVersion) setOpen(true);
  }, [watchVersion]);

  useEffect(() => {
    const value = directory.lastChange;
    if (!value || value.id !== requestId) return;
    setJob(value);
    setStatusError("");
    setRefreshIndex((current) => current + 1);
  }, [directory.lastChange, requestId]);

  useEffect(() => {
    if (!job || populatedJob.current === job.id) return;
    populatedJob.current = job.id;
    const parameters = job.parameters;
    setRa(String(parameters.ra));
    setDec(String(parameters.dec));
    setWidth(String(parameters.size_deg));
    setStart(parameters.start_date);
    setEnd(parameters.end_date);
    setFreq(parameters.freq);
  }, [job]);

  useEffect(() => {
    if (!requestId) {
      setJob(null);
      setStatusError("");
      return;
    }
    setJob((current) => (current?.id === requestId ? current : null));
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    seen.current = "";
    const poll = async () => {
      const revision = directory.changeVersion.current;
      try {
        const value = await Effect.runPromise(
          getJson(RegionRequest, `/api/sky/region-requests/${requestId}`, statusMessage),
          { signal: controller.signal },
        );
        if (cancelled) return;
        if (revision !== directory.changeVersion.current) {
          timer = setTimeout(poll, 0);
          return;
        }
        setJob(value);
        setStatusError("");
        const identity = `${value.id}/${value.state}/${value.published_generation_id ?? ""}`;
        if (seen.current !== identity) {
          seen.current = identity;
          callback.current(value);
        }
        if (!terminal.has(value.state)) timer = setTimeout(poll, 3000);
      } catch {
        if (!cancelled) {
          setStatusError(statusMessage);
          timer = setTimeout(poll, 10_000);
        }
      }
    };
    void poll();
    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [requestId, refreshIndex]);

  const preview = () => {
    const nextRa = Number(ra),
      nextDec = Number(dec),
      nextWidth = Number(width);
    if (
      ra !== "" &&
      dec !== "" &&
      width !== "" &&
      Number.isFinite(nextRa) &&
      nextRa >= 0 &&
      nextRa <= 360 &&
      Number.isFinite(nextDec) &&
      nextDec >= -90 &&
      nextDec <= 90 &&
      Number.isFinite(nextWidth) &&
      nextWidth >= 0.05 &&
      nextWidth <= 1
    )
      onPreview([nextRa % 360, nextDec], nextWidth);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setMessage("");
    let input: RegionInput;
    try {
      input = Schema.decodeUnknownSync(RegionInput)({
        ra: Number(ra),
        dec: Number(dec),
        size_deg: Number(width),
        start_date: start,
        end_date: end,
        freq,
      });
    } catch {
      setMessage("Enter valid coordinates, a width from 0.05° to 1°, and a date range of at most 31 days.");
      return;
    }
    setBusy(true);
    try {
      const result = await submitRequest("/api/sky/regions", input);
      if (!mounted.current) {
        onDetached(result, requestId);
        return;
      }
      setJob(result);
      directory.note(result);
      onPreview([result.parameters.ra, result.parameters.dec], result.parameters.size_deg);
      onOpen(result);
      setRefreshIndex((value) => value + 1);
    } catch (error) {
      if (mounted.current) setMessage(error instanceof Error ? error.message : statusMessage);
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const restart = async (action: "retry" | "refresh") => {
    if (!job) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await submitRequest(`/api/sky/region-requests/${job.id}/${action}`);
      if (!mounted.current) return;
      setJob(result);
      directory.note(result);
      setRefreshIndex((value) => value + 1);
    } catch (error) {
      if (mounted.current) setMessage(error instanceof Error ? error.message : statusMessage);
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(value) => {
          setOpen(value);
          if (value) {
            setMessage("");
            if (selecting) onCancelSelect();
          }
        }}
      >
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            disabled={!initialized}
            aria-label={job ? `Analysis: ${stages[job.state]}` : "Analysis"}
          >
            <SlidersHorizontalIcon /> Analysis
          </Button>
        </PopoverTrigger>
        <PopoverContent
          className="dark h-[min(42rem,var(--radix-popover-content-available-height),calc(100svh-2rem))] w-80 max-w-[calc(100vw-2rem)] overflow-hidden p-4"
          align="start"
          side="top"
          collisionPadding={16}
          onCloseAutoFocus={(event) => {
            if (selecting) event.preventDefault();
          }}
        >
          <PopoverHeader className="shrink-0">
            <PopoverTitle>Load SPHEREx</PopoverTitle>
            <PopoverDescription>
              Choose a center, width, dates, and wavelength. Uncached regions may take several minutes.
            </PopoverDescription>
          </PopoverHeader>
          <ScrollArea className="min-h-0 flex-1" type="always">
            <form className="flex flex-col gap-3 pr-3" onSubmit={(event) => void submit(event)}>
              {job && (
                <div className="rounded-lg border p-3 text-sm" aria-live="polite">
                  <p>
                    <strong>{stages[job.state]}.</strong>
                  </p>
                  {Object.keys(job.counts).length > 0 && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {Object.entries(job.counts)
                        .map(([key, value]) => `${key.replaceAll("_", " ")}: ${value}`)
                        .join(" · ")}
                    </p>
                  )}
                  {job.error && <p className="mt-1">{job.error}</p>}
                  {!terminal.has(job.state) && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Processing is shared; canceling stops it for everyone.
                    </p>
                  )}
                  <div className="mt-2 flex gap-2">
                    {(job.state === "failed" ||
                      job.state === "canceled" ||
                      (job.state === "queued" && Date.now() - Date.parse(job.updated_at) >= 30_000)) && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => void restart("retry")}
                      >
                        Retry
                      </Button>
                    )}
                    {!terminal.has(job.state) && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy || Boolean(directory.canceling)}
                        onClick={() => void directory.cancel(job.id)}
                      >
                        {directory.canceling === job.id ? "Canceling…" : "Cancel Processing"}
                      </Button>
                    )}
                    {(job.state === "ready" ||
                      job.state === "empty" ||
                      job.state === "failed" ||
                      job.state === "canceled") && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => void restart("refresh")}
                      >
                        Refresh
                      </Button>
                    )}
                  </div>
                  {directory.cancelError?.id === job.id && (
                    <p className="mt-2" role="alert">
                      {directory.cancelError.message}
                    </p>
                  )}
                </div>
              )}
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setOpen(false);
                  onSelectMap();
                }}
              >
                Select Center On Map
              </Button>
              <p className="text-xs text-muted-foreground">
                Click or tap the sky, or focus the map and press Enter. Escape cancels.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  RA (Degrees)
                  <input
                    className={fieldClass}
                    type="number"
                    min="0"
                    max="360"
                    step="any"
                    value={ra}
                    onChange={(event) => setRa(event.target.value)}
                    onBlur={preview}
                    required
                  />
                </label>
                <label className="flex flex-col gap-1">
                  Dec (Degrees)
                  <input
                    className={fieldClass}
                    type="number"
                    min="-90"
                    max="90"
                    step="any"
                    value={dec}
                    onChange={(event) => setDec(event.target.value)}
                    onBlur={preview}
                    required
                  />
                </label>
              </div>
              <label className="flex flex-col gap-1">
                Region Width (Degrees)
                <input
                  className={fieldClass}
                  type="number"
                  min="0.05"
                  max="1"
                  step="0.01"
                  value={width}
                  onChange={(event) => setWidth(event.target.value)}
                  onBlur={preview}
                  required
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex min-w-0 flex-col gap-1">
                  Start Date (UTC)
                  <input
                    className={fieldClass}
                    type="date"
                    value={start}
                    onChange={(event) => setStart(event.target.value)}
                    required
                  />
                </label>
                <label className="flex min-w-0 flex-col gap-1">
                  End Date (UTC)
                  <input
                    className={fieldClass}
                    type="date"
                    value={end}
                    onChange={(event) => setEnd(event.target.value)}
                    required
                  />
                </label>
              </div>
              <label className="flex flex-col gap-1">
                Wavelength
                <select
                  className={fieldClass}
                  value={freq}
                  onChange={(event) => setFreq(event.target.value as RegionInput["freq"])}
                >
                  <option value="0.910um">0.910 µm</option>
                  <option value="0.931um">0.931 µm</option>
                </select>
              </label>
              <p className="text-xs text-muted-foreground">
                The outline shows the requested field; actual valid-pixel coverage may be smaller.
              </p>
              <Button type="submit" disabled={busy}>
                Load Region
              </Button>
              {statusError && (
                <p role="status" className="text-sm">
                  {statusError}
                </p>
              )}
              {message && (
                <p role="alert" className="text-sm">
                  {message}
                </p>
              )}
            </form>
          </ScrollArea>
        </PopoverContent>
      </Popover>
      {selecting && (
        <Button variant="outline" aria-label="Cancel region selection" onClick={onCancelSelect}>
          Cancel
        </Button>
      )}
      <p className="sr-only" aria-live="polite">
        {selecting
          ? "Select a region center on the map, or press Enter for the center. Escape cancels."
          : job
            ? stages[job.state]
            : ""}
      </p>
    </>
  );
}

function mergeRegions(...lists: CachedRegion[][]) {
  const merged = new Map<string, CachedRegion>();
  for (const list of lists)
    for (const region of list) if (!merged.has(region.request_id)) merged.set(region.request_id, region);
  return [...merged.values()];
}

export function useAtlasRegionDirectory(active: boolean) {
  const [regions, setRegions] = useState<CachedRegion[]>([]);
  const [processing, setProcessing] = useState<RegionRequest[]>([]);
  const [failed, setFailed] = useState<RegionRequest[]>([]);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");
  const [canceling, setCanceling] = useState<string>();
  const [cancelError, setCancelError] = useState<{ id: string; message: string }>();
  const [lastChange, setLastChange] = useState<RegionRequest>();
  const [refreshIndex, setRefreshIndex] = useState(0);
  const request = useRef<AbortController | null>(null);
  const changeVersion = useRef(0);
  const mounted = useRef(false);
  const lastFullRefresh = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const note = (value: RegionRequest) => {
    if (!mounted.current) return;
    changeVersion.current += 1;
    setLastChange(value);
    setProcessing((current) => [
      ...(!terminal.has(value.state) ? [value] : []),
      ...current.filter((item) => item.id !== value.id),
    ]);
    setFailed((current) => [
      ...(["failed", "limited", "canceled"].includes(value.state) ? [value] : []),
      ...current.filter((item) => item.id !== value.id),
    ]);
    request.current?.abort();
    setRefreshIndex((current) => current + 1);
  };

  const cancel = async (id: string) => {
    setCanceling(id);
    setCancelError(undefined);
    try {
      const value = await submitRequest(`/api/sky/region-requests/${id}/cancel`);
      note(value);
    } catch (error) {
      if (mounted.current) setCancelError({ id, message: error instanceof Error ? error.message : statusMessage });
    } finally {
      if (mounted.current) setCanceling(undefined);
    }
  };

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    request.current = controller;
    const fetchPage = (cursor?: string) => {
      const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
      return Effect.runPromise(getJson(CachedRegions, `/api/sky/regions${query}`, statusMessage), {
        signal: controller.signal,
      });
    };
    const poll = async () => {
      try {
        const first = await fetchPage();
        if (cancelled || controller.signal.aborted) return;
        setProcessing(first.processing);
        setFailed(first.failed);
        setRegions((current) => mergeRegions(first.regions, current));
        setMessage("");
        if (!first.next_cursor) {
          setRegions(first.regions);
          lastFullRefresh.current = Date.now();
        } else if (Date.now() - lastFullRefresh.current >= 120_000) {
          lastFullRefresh.current = Date.now();
          let all = first.regions;
          let cursor: string | null = first.next_cursor;
          const visited = new Set<string>();
          while (cursor) {
            if (visited.has(cursor)) throw new Error(statusMessage);
            visited.add(cursor);
            const page = await fetchPage(cursor);
            if (cancelled || controller.signal.aborted) return;
            all = mergeRegions(all, page.regions);
            setRegions((current) => mergeRegions(all, current));
            cursor = page.next_cursor;
          }
          setRegions(all);
        }
      } catch {
        if (!cancelled && !controller.signal.aborted) setMessage(statusMessage);
      } finally {
        if (!cancelled && !controller.signal.aborted) {
          setBusy(false);
          timer = setTimeout(poll, 15_000);
        }
      }
    };
    void poll();
    return () => {
      cancelled = true;
      controller.abort();
      if (request.current === controller) request.current = null;
      clearTimeout(timer);
    };
  }, [active, refreshIndex]);

  return {
    regions,
    processing,
    failed,
    busy,
    message,
    canceling,
    cancelError,
    lastChange,
    changeVersion,
    cancel,
    note,
  };
}

export function AtlasRegionDirectory({
  initialized,
  directory,
  onOpen,
}: {
  initialized: boolean;
  directory: ReturnType<typeof useAtlasRegionDirectory>;
  onOpen: (value: RegionRequest | CachedRegion) => void;
}) {
  const [open, setOpen] = useState(false);
  const [visible, setVisible] = useState(10);
  const { regions, processing, failed, busy, message } = directory;
  const openRegion = (value: RegionRequest | CachedRegion) => {
    setOpen(false);
    onOpen(value);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" disabled={!initialized}>
          <MapPinnedIcon /> Regions
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="dark h-[min(36rem,var(--radix-popover-content-available-height),calc(100svh-2rem))] w-80 max-w-[calc(100vw-2rem)] overflow-hidden p-4"
        align="start"
        side="top"
        collisionPadding={16}
      >
        <PopoverHeader className="shrink-0">
          <PopoverTitle>Regions</PopoverTitle>
          <PopoverDescription>Requests are shared. Canceling stops processing for everyone.</PopoverDescription>
        </PopoverHeader>
        <ScrollArea className="min-h-0 flex-1" type="always">
          <div className="flex flex-col gap-3 pr-3">
            <section aria-label="Processing regions">
              <h3 className="mb-1 font-medium">
                Processing ({processing.length === 100 ? "100 shown" : processing.length})
              </h3>
              {processing.map((job) => (
                <RegionEntry
                  key={job.id}
                  parameters={job.parameters}
                  status={stages[job.state]}
                  error={directory.cancelError?.id === job.id ? directory.cancelError.message : undefined}
                  onClick={() => openRegion(job)}
                  action={
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={Boolean(directory.canceling)}
                      aria-label={`Cancel processing at RA ${job.parameters.ra.toFixed(3)}°, Dec ${job.parameters.dec.toFixed(3)}°`}
                      onClick={() => void directory.cancel(job.id)}
                    >
                      {directory.canceling === job.id ? "Canceling…" : "Cancel"}
                    </Button>
                  }
                />
              ))}
              {!processing.length && !busy && (
                <p className="text-xs text-muted-foreground">No regions are processing.</p>
              )}
            </section>
            <section aria-label="Failed or canceled regions">
              <h3 className="mb-1 font-medium">
                Failed / Canceled ({failed.length === 100 ? "100 shown" : failed.length})
              </h3>
              {failed.map((job) => (
                <RegionEntry
                  key={job.id}
                  parameters={job.parameters}
                  status={stages[job.state]}
                  message={job.error ?? undefined}
                  onClick={() => openRegion(job)}
                />
              ))}
              {!failed.length && !busy && (
                <p className="text-xs text-muted-foreground">No failed or canceled regions.</p>
              )}
            </section>
            <section aria-label="Cached regions">
              <h3 className="mb-1 font-medium">Cached ({regions.length})</h3>
              {regions.slice(0, visible).map((region) => (
                <RegionEntry
                  key={region.request_id}
                  parameters={region.parameters}
                  status="Ready"
                  onClick={() => openRegion(region)}
                />
              ))}
              {!regions.length && !busy && <p className="text-xs text-muted-foreground">No cached regions yet.</p>}
              {visible < regions.length && (
                <Button
                  className="mt-2"
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setVisible((count) => count + 10)}
                >
                  Load More
                </Button>
              )}
            </section>
            {busy && (
              <p className="text-xs text-muted-foreground" role="status">
                Loading Regions…
              </p>
            )}
            {message && (
              <p className="text-xs" role="alert">
                {message}
              </p>
            )}
            {directory.cancelError && !processing.some((job) => job.id === directory.cancelError?.id) && (
              <p className="text-xs" role="alert">
                {directory.cancelError.message}
              </p>
            )}
          </div>
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}

function RegionEntry({
  parameters,
  status,
  message,
  error,
  action,
  onClick,
}: {
  parameters: RegionRequest["parameters"];
  status: string;
  message?: string;
  error?: string;
  action?: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        className="min-w-0 flex-1 rounded-lg px-2 py-1.5 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
        onClick={onClick}
      >
        <span className="block">
          RA {parameters.ra.toFixed(3)}°, Dec {parameters.dec.toFixed(3)}°
        </span>
        <span className="block text-xs text-muted-foreground">
          {status} · {parameters.size_deg}° · {parameters.freq} · {parameters.start_date} to {parameters.end_date}
        </span>
        {message && <span className="block text-xs">{message}</span>}
        {error && (
          <span className="block text-xs" role="alert">
            {error}
          </span>
        )}
      </button>
      {action}
    </div>
  );
}
