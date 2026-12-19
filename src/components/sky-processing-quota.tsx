import { Effect } from "effect";
import { useEffect, useState } from "react";

import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "#/components/ui/dropdown-menu";
import { PROCESSING_QUOTAS, ProcessingQuota } from "#/lib/atlas/quotas";
import { getJson } from "#/lib/client";

export function SkyProcessingQuota() {
  const [quota, setQuota] = useState<ProcessingQuota | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    setError("");
    return Effect.runCallback(
      getJson(ProcessingQuota, "/api/sky/processing-quota", "Usage is unavailable. Refresh to retry.").pipe(
        Effect.tap((value) => Effect.sync(() => setQuota(value))),
        Effect.catch(() =>
          Effect.sync(() => {
            setQuota(null);
            setError("Usage is unavailable. Refresh to retry.");
          }),
        ),
      ),
    );
  }, [revision]);
  const rows = [
    ["shared", "Shared Work · 24h"],
    ["connection", "Your Connection · 1h"],
    ["shared_wakes", "Shared Recovery · 24h"],
    ["connection_wakes", "Your Recovery · 1h"],
  ] as const;
  const blocked = quota
    ? rows
        .map(([key]) => quota[key].retry_at)
        .filter((value): value is string => value !== null)
        .sort()
        .at(-1)
    : undefined;
  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel>Processing Quotas</DropdownMenuLabel>
        <div
          className="space-y-2 px-2 pb-2 text-xs"
          data-walkthrough="processing-quotas"
          aria-label="Processing quotas"
          aria-live="polite"
        >
          <p className="text-muted-foreground">Used / Limit. Regions and analysis jobs share these limits.</p>
          <dl className="space-y-2">
            {rows.map(([key, label]) => {
              const limit = quota?.[key].limit ?? PROCESSING_QUOTAS[key];
              const used = quota?.[key].used;
              const full = quota?.[key].remaining === 0;
              return (
                <div key={key} className="space-y-1">
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className={full ? "font-medium text-amber-300 tabular-nums" : "tabular-nums"}>
                      {used ?? "—"} / {limit}
                    </dd>
                  </div>
                  <div
                    className="h-1.5 overflow-hidden rounded-full bg-muted"
                    role="progressbar"
                    aria-label={label}
                    aria-valuemin={0}
                    aria-valuemax={limit}
                    aria-valuenow={used}
                  >
                    <div
                      className={full ? "h-full bg-amber-300" : "h-full bg-primary"}
                      style={{ width: `${used === undefined ? 0 : Math.min(100, (used / limit) * 100)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </dl>
          <p className="text-muted-foreground">
            {error ||
              (!quota
                ? "Checking usage…"
                : !quota.enforced
                  ? "Development: quotas are not enforced."
                  : "Rolling windows; cached imagery is free to open.")}
          </p>
          {blocked && quota?.enforced && (
            <p>
              All blocked limits clear by {new Date(blocked).toLocaleString()}. Others may use the next available slot.
            </p>
          )}
        </div>
        <DropdownMenuItem
          className="min-h-8 px-2 text-xs"
          closeOnClick={false}
          onClick={() => setRevision((value) => value + 1)}
        >
          Refresh Quotas
        </DropdownMenuItem>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
    </>
  );
}
