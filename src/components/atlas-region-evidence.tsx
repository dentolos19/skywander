import { Effect } from "effect";
import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "#/components/ui/button";
import { getJson } from "#/lib/atlas/client";
import { RegionObservations } from "#/lib/atlas/regions";

export function AtlasRegionEvidence({ requestId, snapshotId }: { requestId: string; snapshotId: string }) {
  const [data, setData] = useState<RegionObservations>({ observations: [], next_offset: null });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);

  const load = useCallback(
    async (offset = 0) => {
      active.current?.abort();
      const controller = new AbortController();
      active.current = controller;
      setBusy(true);
      setError("");
      try {
        const query = new URLSearchParams({ snapshot: snapshotId, offset: String(offset) });
        const page = await Effect.runPromise(
          getJson(
            RegionObservations,
            `/api/sky/region-requests/${requestId}/observations?${query}`,
            "Observation metadata is temporarily unavailable.",
          ),
          { signal: controller.signal },
        );
        setData((previous) => ({
          observations: offset ? [...previous.observations, ...page.observations] : page.observations,
          next_offset: page.next_offset,
        }));
      } catch {
        if (!controller.signal.aborted) setError("Observation metadata is temporarily unavailable.");
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    },
    [requestId, snapshotId],
  );
  useEffect(() => {
    if (!open) return;
    void load();
    return () => active.current?.abort();
  }, [open, load]);

  return (
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Region Observation Metadata</summary>
      <p>Source inventory for this published region; the snapshot uses observations through its selected date.</p>
      <ul>
        {data.observations.map((item, index) => (
          <li key={`${item.source_id ?? "observation"}/${item.processing_version ?? ""}/${index}`}>
            {item.observed_at && (
              <span>
                {item.observed_at}
                <br />
              </span>
            )}
            {item.source_id && (
              <span>
                {item.source_id}
                <br />
              </span>
            )}
            {item.detector && (
              <span>
                Detector: {item.detector}.<br />
              </span>
            )}
            {item.processing_version && (
              <span>
                Revision: {item.processing_version}.<br />
              </span>
            )}
            {item.status && (
              <span>
                Status: {item.status}.<br />
              </span>
            )}
            {item.reason && (
              <span>
                {item.reason}
                <br />
              </span>
            )}
            {item.footprint && (
              <details>
                <summary>Source Footprint</summary>
                <p className="break-all">{item.footprint}</p>
              </details>
            )}
            {item.wavelength_range_um && (
              <span>
                Wavelength: {item.wavelength_range_um.join("–")} µm.
                <br />
              </span>
            )}
            {item.bandwidth_range_um && (
              <span>
                Bandwidth: {item.bandwidth_range_um.join("–")} µm.
                <br />
              </span>
            )}
            {item.source_url && (
              <a href={item.source_url} target="_blank" rel="noreferrer">
                Source Observation
              </a>
            )}
          </li>
        ))}
      </ul>
      {busy && <p role="status">Loading Observation Metadata…</p>}
      {error && <p role="alert">{error}</p>}
      {data.next_offset !== null && (
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void load(data.next_offset!)}>
          Load More
        </Button>
      )}
    </details>
  );
}
