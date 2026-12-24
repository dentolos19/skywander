import { Effect } from "effect";
import { useEffect, useRef, useState } from "react";

import { statusMessage, submitRequest } from "#/lib/atlas/region-requests";
import { type CachedRegion, CachedRegions, isActive, isStopped, type RegionRequest } from "#/lib/atlas/regions";
import { getJson } from "#/lib/client";

function mergeRegions(...lists: CachedRegion[][]) {
  const merged = new Map<string, CachedRegion>();
  for (const list of lists)
    for (const region of list) if (!merged.has(region.request_id)) merged.set(region.request_id, region);
  return [...merged.values()];
}

export function useRegionDirectory(active: boolean) {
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
      ...(isActive(value.state) ? [value] : []),
      ...current.filter((item) => item.id !== value.id),
    ]);
    setFailed((current) => [
      ...(isStopped(value.state) ? [value] : []),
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

export type RegionDirectory = ReturnType<typeof useRegionDirectory>;
