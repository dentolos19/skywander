import { Tabs } from "@base-ui/react/tabs";
import { Effect, Option, Schema } from "effect";
import { MapPinnedIcon } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";

import { AtlasRegionDetails } from "#/components/atlas-region-details";
import { AtlasRegionDirectory } from "#/components/atlas-region-directory";
import { AtlasRegionForm } from "#/components/atlas-region-form";
import { SkyPanel, SkyPopover } from "#/components/sky-panel";
import { Button } from "#/components/ui/button";
import { PopoverTrigger } from "#/components/ui/popover";
import type { RegionDirectory } from "#/hooks/use-region-directory";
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
import { statusMessage, submitRequest } from "#/lib/atlas/region-requests";
import {
  type CachedRegion,
  CachedRegionResults,
  ExactRegion,
  isActive,
  RegionInput,
  RegionRequest,
  RegionSelection,
  STATE_LABELS,
} from "#/lib/atlas/regions";
import { getJson } from "#/lib/client";
import { DataError } from "#/lib/errors";
import type { SkyObject } from "#/lib/sky/objects";
import { walkthroughAction } from "#/lib/sky/walkthrough";

const estimateUnavailable = "The observation index is unavailable. Retry shortly.";

const numeric = (value: string) => (value === "" ? Number.NaN : Number(value));
const decodeSelection = (ra: string, dec: string, width: string) =>
  Schema.decodeUnknownOption(RegionSelection)({ ra: numeric(ra), dec: numeric(dec), size_deg: numeric(width) });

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
  directory: RegionDirectory;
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
    ra: numeric(ra),
    dec: numeric(dec),
    size_deg: numeric(width),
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
        if (isActive(value.state)) timer = setTimeout(poll, 3000);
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
    const input = decodeSelection(ra, dec, width);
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
    const input = decodeSelection(ra, dec, width);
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
    const input = decodeSelection(ra, dec, width);
    if (Option.isSome(input)) onPreview([input.value.ra % 360, input.value.dec], input.value.size_deg);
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
      <SkyPopover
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
        <PopoverTrigger
          render={
            <Button
              variant="outline"
              disabled={!initialized}
              aria-label={job ? `Regions: ${STATE_LABELS[job.state]}` : "Regions"}
              data-walkthrough="regions"
            />
          }
        >
          <MapPinnedIcon /> Regions
        </PopoverTrigger>
        <SkyPanel
          className="h-[min(42rem,var(--available-height),calc(100svh-2rem))] w-[36rem] max-sm:h-[calc(100svh-8.75rem)] [&>[data-slot=popover-header]]:border-b-0 [&>[data-slot=popover-header]]:pb-0"
          title={tab === "new" ? "New Region" : "All Regions"}
          closeLabel="Close Regions"
          closeTarget="regions-close"
          description={
            tab === "new"
              ? "Choose a sky region and observations to load."
              : "Open shared results and follow processing."
          }
          showDescription
          finalFocus={!selecting}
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
              <Tabs.Tab
                ref={newTab}
                value="new"
                data-walkthrough="regions-new"
                onClick={() => walkthroughAction("region-new")}
                className="rounded-md px-3 py-2 text-xs font-medium whitespace-nowrap text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring data-active:bg-background data-active:text-foreground"
              >
                New Region
              </Tabs.Tab>
              <Tabs.Tab
                ref={regionsTab}
                value="regions"
                data-walkthrough="regions-list"
                onClick={() => {
                  setDetails(false);
                  walkthroughAction("regions-tab");
                }}
                className="rounded-md px-3 py-2 text-xs font-medium whitespace-nowrap text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring data-active:bg-background data-active:text-foreground"
              >
                All Regions{directory.processing.length > 0 ? ` (${directory.processing.length})` : ""}
              </Tabs.Tab>
            </Tabs.List>
            <div className="mt-3 shrink-0 border-b" />
            <Tabs.Panel value="new" className="flex min-h-0 flex-1 flex-col outline-none">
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
            </Tabs.Panel>
            <Tabs.Panel value="regions" className="flex min-h-0 flex-1 flex-col outline-none">
              {details && requestId ? (
                <AtlasRegionDetails
                  active={Boolean(job && isActive(job.state))}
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
            </Tabs.Panel>
          </Tabs.Root>
        </SkyPanel>
      </SkyPopover>
      {selecting && (
        <Button variant="outline" aria-label="Cancel region selection" onClick={onCancelSelect}>
          Cancel
        </Button>
      )}
      <p className="sr-only" aria-live="polite">
        {selecting
          ? "Select a region center on the map, or press Enter for the center. Escape cancels."
          : job
            ? STATE_LABELS[job.state]
            : ""}
      </p>
    </>
  );
}
