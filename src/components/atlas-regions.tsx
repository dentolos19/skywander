import { Effect, Option, Schema } from "effect";
import { MapPinnedIcon } from "lucide-react";
import { Tabs } from "radix-ui";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";

import { AtlasRegionDetails } from "#/components/atlas-region-details";
import { AtlasRegionDirectory } from "#/components/atlas-region-directory";
import { AtlasRegionForm } from "#/components/atlas-region-form";
import { SkyPanel } from "#/components/sky-panel";
import { Button } from "#/components/ui/button";
import { Popover, PopoverTrigger } from "#/components/ui/popover";
import { type Benchmark, REGION_DEFAULTS } from "#/lib/atlas/benchmarks";
import type { RegionCandidates } from "#/lib/atlas/candidates";
import {
  estimateText,
  observationSelection,
  parseCoordinates,
  RegionCoverage,
  regionFromView,
  regionInputProblem,
  regionSendError,
} from "#/lib/atlas/region-guide";
import {
  type CachedRegion,
  CachedRegionResults,
  CachedRegions,
  ExactRegion,
  RegionInput,
  RegionRequest,
  RegionSelection,
} from "#/lib/atlas/regions";
import { getJson } from "#/lib/client";
import { DataError } from "#/lib/errors";
import type { SkyObject } from "#/lib/sky/objects";
import { walkthroughAction } from "#/lib/sky/walkthrough";

const terminal = new Set(["ready", "empty", "failed", "limited", "canceled"]);
export const stages: Record<RegionRequest["state"], string> = {
  queued: "Queued",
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
const statusMessage = "Region information is temporarily unavailable. Please try again.";
const estimateUnavailable = "The observation index is unavailable. Retry shortly.";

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
  candidates,
  candidateError,
  directory,
  onPreview,
  getView,
  resolveName,
  onSelectMap,
  onCancelSelect,
  onOpen,
  onDetached,
  onUpdate,
  open,
  onOpenChange: setOpen,
  tab,
  onTabChange: setTab,
}: {
  initialized: boolean;
  requestId?: string;
  center: [number, number] | null;
  size: number;
  selecting: boolean;
  selectionVersion: number;
  candidates: RegionCandidates | null;
  candidateError: string;
  directory: ReturnType<typeof useAtlasRegionDirectory>;
  onPreview: (center: [number, number], size: number) => void;
  getView: () => { center: [number, number]; fov: number } | null;
  resolveName: (name: string) => Effect.Effect<SkyObject, DataError>;
  onSelectMap: () => void;
  onCancelSelect: () => void;
  onOpen: (value: RegionRequest | CachedRegion) => void;
  onDetached: (value: RegionRequest, previousRequest?: string) => void;
  onUpdate: (value: RegionRequest) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tab: "new" | "regions";
  onTabChange: (tab: "new" | "regions") => void;
}) {
  const [details, setDetails] = useState(Boolean(requestId));
  const newTab = useRef<HTMLButtonElement>(null);
  const regionsTab = useRef<HTMLButtonElement>(null);
  const [ra, setRa] = useState("");
  const [dec, setDec] = useState("");
  const [width, setWidth] = useState(String(size));
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [freq, setFreq] = useState<RegionInput["freq"]>(REGION_DEFAULTS.freq);
  const [job, setJob] = useState<RegionRequest | null>(null);
  const [message, setMessage] = useState("");
  const [statusError, setStatusError] = useState("");
  const [busy, setBusy] = useState(false);
  const [viewMessage, setViewMessage] = useState("");
  const [findMessage, setFindMessage] = useState("");
  const [finding, setFinding] = useState(false);
  const [coverage, setCoverage] = useState<RegionCoverage | null>(null);
  const [coverageMessage, setCoverageMessage] = useState("");
  const [cachedResults, setCachedResults] = useState<CachedRegionResults | null>(null);
  const [cachedMessage, setCachedMessage] = useState("");
  const [cachedKey, setCachedKey] = useState("");
  const [exactResult, setExactResult] = useState<{ key: string; region: RegionRequest | null } | null>(null);
  const [pinnedDates, setPinnedDates] = useState(false);
  const currentCacheKey = JSON.stringify([ra, dec, width, freq]);
  const selection = observationSelection(coverage, freq, start, end);
  const holdPinnedDates = pinnedDates && Boolean(start && end);
  const activeStart = holdPinnedDates ? start : selection.start || start;
  const activeEnd = holdPinnedDates ? end : selection.end || end;
  const exactInput = Schema.decodeUnknownOption(RegionInput)({
    ra: ra === "" ? Number.NaN : Number(ra),
    dec: dec === "" ? Number.NaN : Number(dec),
    size_deg: width === "" ? Number.NaN : Number(width),
    start_date: activeStart,
    end_date: activeEnd,
    freq,
  });
  const exactKey = Option.isSome(exactInput) ? JSON.stringify(exactInput.value) : "";
  const exactRegion = exactResult?.key === exactKey ? exactResult.region : null;
  useEffect(() => {
    if (holdPinnedDates) {
      if (exactResult?.key === exactKey && !exactResult.region && selection.start && selection.end) {
        setPinnedDates(false);
        setStart(selection.start);
        setEnd(selection.end);
      }
      return;
    }
    if (selection.start && selection.end) {
      setStart(selection.start);
      setEnd(selection.end);
    }
  }, [holdPinnedDates, exactResult, exactKey, selection.start, selection.end]);
  const estimate = coverage ? estimateText(selection.photos) : "";
  const [coverageIndex, setCoverageIndex] = useState(0);
  const [refreshIndex, setRefreshIndex] = useState(0);
  const callback = useRef(onUpdate);
  callback.current = onUpdate;
  const seen = useRef("");
  const mounted = useRef(false);
  const lookup = useRef<AbortController | null>(null);

  const cancelFind = useCallback(() => {
    lookup.current?.abort();
    lookup.current = null;
    setFinding(false);
    setFindMessage("");
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      lookup.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!center) return;
    cancelFind();
    // Preserve stored precision so copying settings keeps the exact cache identity.
    setRa(String(center[0]));
    setDec(String(center[1]));
  }, [center, cancelFind]);

  useEffect(() => {
    if (selectionVersion) {
      setOpen(true);
      setTab("new");
    }
  }, [selectionVersion, setOpen, setTab]);

  useEffect(() => {
    const value = directory.processing.find((item) => item.id === requestId) ?? directory.lastChange;
    if (!value || value.id !== requestId) return;
    setJob(value);
    setStatusError("");
    setRefreshIndex((current) => current + 1);
  }, [directory.lastChange, directory.processing, requestId]);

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
  }, [requestId, refreshIndex, directory.changeVersion]);

  useEffect(() => {
    setCoverage(null);
    setCoverageMessage("");
    if (!open || tab !== "new" || selecting) return;
    const input = Schema.decodeUnknownOption(RegionSelection)({
      ra: ra === "" ? Number.NaN : Number(ra),
      dec: dec === "" ? Number.NaN : Number(dec),
      size_deg: width === "" ? Number.NaN : Number(width),
    });
    if (Option.isNone(input) || Option.isNone(Schema.decodeUnknownOption(RegionInput.fields.freq)(freq))) return;
    const controller = new AbortController();
    const params = new URLSearchParams(Object.entries(input.value).map(([key, value]) => [key, String(value)]));
    params.set("coverage", "1");
    params.set("freq", freq);
    setCoverageMessage("Finding available DR1 and QR3 dates and wavelengths…");
    const timer = setTimeout(() => {
      fetch(`/api/sky/region-estimate?${params}`, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35_000)]),
      })
        .then(async (response) => {
          if (!response.ok) {
            const problem = Schema.decodeUnknownOption(Schema.Struct({ error: Schema.String }))(
              await response.json().catch(() => undefined),
            );
            throw new DataError({
              message: Option.isSome(problem) ? problem.value.error : estimateUnavailable,
              status: response.status,
            });
          }
          return Schema.decodeUnknownSync(Schema.Struct({ coverage: RegionCoverage }))(await response.json());
        })
        .then((value) => {
          if (!controller.signal.aborted) {
            setCoverage(value.coverage);
            setCoverageMessage("");
          }
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted)
            setCoverageMessage(
              error instanceof DataError
                ? error.message
                : "Observation availability could not be checked. Retry shortly; this does not mean there are no observations.",
            );
        });
    }, 750);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, selecting, tab, ra, dec, width, freq, coverageIndex]);

  useEffect(() => {
    setCachedResults(null);
    setCachedMessage("");
    setCachedKey(currentCacheKey);
    if (!open || tab !== "new" || selecting) return;
    const input = Schema.decodeUnknownOption(RegionSelection)({
      ra: ra === "" ? Number.NaN : Number(ra),
      dec: dec === "" ? Number.NaN : Number(dec),
      size_deg: width === "" ? Number.NaN : Number(width),
    });
    if (Option.isNone(input) || Option.isNone(Schema.decodeUnknownOption(RegionInput.fields.freq)(freq))) return;
    const params = new URLSearchParams(Object.entries(input.value).map(([key, value]) => [key, String(value)]));
    params.set("coverage", "1");
    params.set("cached", "1");
    params.set("freq", freq);
    setCachedMessage("Finding cached results…");
    return Effect.runCallback(
      Effect.sleep("350 millis").pipe(
        Effect.andThen(
          getJson(CachedRegionResults, `/api/sky/region-estimate?${params}`, "Cached results are unavailable."),
        ),
        Effect.tap((value) =>
          Effect.sync(() => {
            setCachedResults(value);
            setCachedMessage("");
          }),
        ),
        Effect.catch(() =>
          Effect.sync(() => {
            setCachedMessage("Cached results could not be checked. Try again or open Regions.");
          }),
        ),
      ),
    );
  }, [open, selecting, tab, ra, dec, width, freq, currentCacheKey, coverageIndex, refreshIndex]);

  useEffect(() => {
    if (!open || tab !== "new" || selecting || !exactKey) return;
    const params = new URLSearchParams(
      Object.entries(JSON.parse(exactKey) as RegionInput).map(([key, value]) => [key, String(value)]),
    );
    return Effect.runCallback(
      Effect.sleep("350 millis").pipe(
        Effect.andThen(getJson(ExactRegion, `/api/sky/region-match?${params}`, "Cached imagery could not be checked.")),
        Effect.tap((result) =>
          Effect.sync(() => {
            setExactResult({ key: exactKey, region: result.region });
            if (result.region) setMessage("");
          }),
        ),
        Effect.catch(() => Effect.sync(() => setExactResult({ key: exactKey, region: null }))),
      ),
    );
  }, [open, tab, selecting, exactKey, refreshIndex]);

  const place = (nextRa: number, nextDec: number, nextWidth = Number(width)) => {
    setPinnedDates(false);
    setViewMessage("");
    walkthroughAction("region-selected");
    setRa(String(nextRa));
    setDec(String(nextDec));
    if (Number.isFinite(nextWidth) && nextWidth >= 0.05 && nextWidth <= 1) onPreview([nextRa, nextDec], nextWidth);
  };
  const selectTarget = (target: Benchmark) => {
    cancelFind();
    setPinnedDates(false);
    setCoverage(null);
    setCoverageMessage("Finding available DR1 and QR3 dates and wavelengths…");
    setCoverageIndex((value) => value + 1);
    setMessage("");
    setWidth(String(target.size_deg));
    setFreq(target.freq);
    setStart("");
    setEnd("");
    place(target.ra, target.dec, target.size_deg);
  };
  const fillFromView = () => {
    cancelFind();
    const view = getView();
    if (!view) return;
    const region = regionFromView(view.center, view.fov);
    if (!region.ok) {
      setViewMessage(region.message);
      return;
    }
    setWidth(String(region.width));
    place(region.ra, region.dec, region.width);
  };
  const find = (text: string) => {
    cancelFind();
    const coordinates = parseCoordinates(text);
    if (Option.isSome(coordinates)) {
      place(coordinates.value.ra, coordinates.value.dec);
      return;
    }
    const controller = new AbortController();
    lookup.current = controller;
    setFinding(true);
    setFindMessage("Looking up name…");
    void Effect.runPromise(resolveName(text), { signal: controller.signal })
      .then((found) => {
        if (!mounted.current || controller.signal.aborted) return;
        place(found.ra, found.dec);
        setFindMessage(`Centered on ${found.name}.`);
      })
      .catch((error: unknown) => {
        if (mounted.current && !controller.signal.aborted)
          setFindMessage(error instanceof DataError ? error.message : "That name could not be found.");
      })
      .finally(() => {
        if (mounted.current && !controller.signal.aborted) {
          lookup.current = null;
          setFinding(false);
        }
      });
  };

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
    if (!exactRegion && (!coverage || selection.photos === 0)) {
      setMessage("Choose available observation dates before running analysis.");
      return;
    }
    let input: RegionInput;
    try {
      input = Schema.decodeUnknownSync(RegionInput)(
        exactRegion?.parameters ?? {
          ra: Number(ra),
          dec: Number(dec),
          size_deg: Number(width),
          start_date: activeStart,
          end_date: activeEnd,
          freq: selection.freq,
        },
      );
    } catch {
      setMessage(
        `${regionInputProblem({ ra, dec, width, start: activeStart, end: activeEnd }) ?? "Check the region and dates."} Fix it, then press Load Region again.`,
      );
      return;
    }
    setBusy(true);
    try {
      let cached = exactRegion;
      if (!cached && exactResult?.key !== exactKey) {
        const matchParams = new URLSearchParams(Object.entries(input).map(([key, value]) => [key, String(value)]));
        const checked = await Effect.runPromise(
          getJson(ExactRegion, `/api/sky/region-match?${matchParams}`, "Cached imagery could not be checked.").pipe(
            Effect.catch(() => Effect.succeed({ region: null })),
          ),
        );
        cached = checked.region;
        if (mounted.current && exactKey) setExactResult({ key: exactKey, region: cached });
      }
      const result = cached ?? (await submitRequest("/api/sky/regions", input));
      if (!mounted.current) {
        onDetached(result, requestId);
        return;
      }
      setJob(result);
      setTab("regions");
      regionsTab.current?.focus();
      setDetails(true);
      directory.note(result);
      onPreview([result.parameters.ra, result.parameters.dec], result.parameters.size_deg);
      onOpen(result);
      walkthroughAction("region-submitted");
      setRefreshIndex((value) => value + 1);
    } catch (error) {
      if (mounted.current)
        setMessage(regionSendError(error) ?? (error instanceof Error ? error.message : statusMessage));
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
      if (mounted.current)
        setMessage(regionSendError(error) ?? (error instanceof Error ? error.message : statusMessage));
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
          walkthroughAction(value ? "regions-open" : "regions-closed");
          if (!value) cancelFind();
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
            aria-label={job ? `Regions: ${stages[job.state]}` : "Regions"}
            data-walkthrough="regions"
          >
            <MapPinnedIcon /> Regions
          </Button>
        </PopoverTrigger>
        <SkyPanel
          className="h-[min(42rem,var(--radix-popover-content-available-height),calc(100svh-2rem))] w-[36rem] [&>[data-slot=popover-header]]:border-b-0 [&>[data-slot=popover-header]]:pb-0"
          title={tab === "new" ? "New Region" : "All Regions"}
          closeLabel="Close Regions"
          closeTarget="regions-close"
          description={
            tab === "new"
              ? "Choose a sky region and observations to load."
              : "Open shared results and follow processing."
          }
          showDescription
          onCloseAutoFocus={(event) => {
            if (selecting) event.preventDefault();
          }}
        >
          <Tabs.Root
            value={tab}
            onValueChange={(value) => {
              if (value !== "new" && value !== "regions") return;
              setTab(value);
              if (value === "regions") setDetails(false);
              walkthroughAction(value === "new" ? "region-new" : "regions-tab");
              setMessage("");
            }}
            className="flex min-h-0 flex-1 flex-col"
          >
            <Tabs.List aria-label="Region sections" className="mt-3 grid shrink-0 grid-cols-2 rounded-lg bg-muted p-1">
              <Tabs.Trigger
                ref={newTab}
                value="new"
                data-walkthrough="regions-new"
                onClick={() => walkthroughAction("region-new")}
                className="rounded-md px-3 py-2 text-xs font-medium whitespace-nowrap text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=active]:bg-background data-[state=active]:text-foreground"
              >
                New Region
              </Tabs.Trigger>
              <Tabs.Trigger
                ref={regionsTab}
                value="regions"
                data-walkthrough="regions-list"
                onClick={() => {
                  setDetails(false);
                  walkthroughAction("regions-tab");
                }}
                className="rounded-md px-3 py-2 text-xs font-medium whitespace-nowrap text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=active]:bg-background data-[state=active]:text-foreground"
              >
                All Regions{directory.processing.length > 0 ? ` (${directory.processing.length})` : ""}
              </Tabs.Trigger>
            </Tabs.List>
            <div className="mt-3 shrink-0 border-b" />
            <Tabs.Content
              value="new"
              className="flex min-h-0 flex-1 flex-col outline-none data-[state=inactive]:hidden"
            >
              <AtlasRegionForm
                busy={busy}
                estimate={estimate}
                coverage={coverage}
                coverageMessage={coverageMessage}
                exactRegion={exactRegion}
                cachedResults={cachedKey === currentCacheKey ? cachedResults : null}
                cachedMessage={cachedKey === currentCacheKey ? cachedMessage : ""}
                finding={finding}
                findMessage={findMessage}
                fields={{
                  ra,
                  dec,
                  width,
                  start,
                  end,
                  freq,
                  setRa: (value) => {
                    cancelFind();
                    setPinnedDates(false);
                    setRa(value);
                  },
                  setDec: (value) => {
                    cancelFind();
                    setPinnedDates(false);
                    setDec(value);
                  },
                  setWidth: (value) => {
                    cancelFind();
                    setPinnedDates(false);
                    setWidth(value);
                  },
                  setStart: (value) => {
                    setPinnedDates(false);
                    setStart(value);
                  },
                  setEnd: (value) => {
                    setPinnedDates(false);
                    setEnd(value);
                  },
                  setFreq: (value) => {
                    setPinnedDates(false);
                    setFreq(value);
                  },
                  preview,
                }}
                message={message}
                onCoverageRetry={() => setCoverageIndex((value) => value + 1)}
                onOpenCached={(value) => {
                  setJob(null);
                  setMessage("");
                  setStatusError("");
                  setTab("regions");
                  regionsTab.current?.focus();
                  setDetails(true);
                  onOpen(value);
                  setRefreshIndex((current) => current + 1);
                }}
                onFind={find}
                onFindChange={cancelFind}
                onSelectTarget={selectTarget}
                onUseView={fillFromView}
                onSelectMap={() => {
                  cancelFind();
                  setOpen(false);
                  onSelectMap();
                }}
                onSubmit={(event) => void submit(event)}
                viewMessage={viewMessage}
              />
            </Tabs.Content>
            <Tabs.Content
              value="regions"
              className="flex min-h-0 flex-1 flex-col outline-none data-[state=inactive]:hidden"
            >
              {details && requestId ? (
                <AtlasRegionDetails
                  active={Boolean(job && !terminal.has(job.state))}
                  busy={busy || Boolean(directory.retrying || directory.canceling)}
                  candidates={candidates}
                  candidateError={candidateError}
                  cancelError={job && directory.cancelError?.id === job.id ? directory.cancelError.message : undefined}
                  canceling={directory.canceling}
                  job={job?.id === requestId ? job : null}
                  message={message}
                  onBack={() => {
                    setDetails(false);
                    setMessage("");
                    regionsTab.current?.focus();
                  }}
                  onCancel={() => {
                    if (job) void directory.cancel(job.id);
                  }}
                  onRefresh={() => void restart("refresh")}
                  onRetry={() => void restart("retry")}
                  onUseSettings={() => {
                    if (!job) return;
                    cancelFind();
                    const parameters = job.parameters;
                    setPinnedDates(Boolean(parameters.start_date && parameters.end_date));
                    setRa(String(parameters.ra));
                    setDec(String(parameters.dec));
                    setWidth(String(parameters.size_deg));
                    setStart(parameters.start_date);
                    setEnd(parameters.end_date);
                    setFreq(parameters.freq);
                    onPreview([parameters.ra, parameters.dec], parameters.size_deg);
                    setTab("new");
                    setMessage("");
                    newTab.current?.focus();
                  }}
                  statusError={statusError}
                />
              ) : (
                <AtlasRegionDirectory
                  directory={directory}
                  onOpen={(value) => {
                    setJob("region_id" in value ? value : null);
                    setDetails(true);
                    setMessage("");
                    setStatusError("");
                    regionsTab.current?.focus();
                    onOpen(value);
                    setRefreshIndex((current) => current + 1);
                  }}
                />
              )}
            </Tabs.Content>
          </Tabs.Root>
        </SkyPanel>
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
  const [retrying, setRetrying] = useState<string>();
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

  const change = async (id: string, action: "cancel" | "retry") => {
    const setPending = action === "cancel" ? setCanceling : setRetrying;
    setPending(id);
    setCancelError(undefined);
    try {
      const value = await submitRequest(`/api/sky/region-requests/${id}/${action}`);
      note(value);
    } catch (error) {
      if (mounted.current) setCancelError({ id, message: error instanceof Error ? error.message : statusMessage });
    } finally {
      if (mounted.current) setPending(undefined);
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
    retrying,
    lastChange,
    changeVersion,
    cancel: (id: string) => change(id, "cancel"),
    retry: (id: string) => change(id, "retry"),
    note,
  };
}
