import { DateTime, Schema } from "effect";

export const PROCESSING_QUOTAS = { shared: 100, connection: 10, shared_wakes: 200, connection_wakes: 20 } as const;

export const QuotaState = Schema.Struct({
  now_ms: Schema.Finite,
  midnight_ms: Schema.Finite,
  attempts: Schema.Array(Schema.Finite),
  client_attempts: Schema.Array(Schema.Finite),
  wakes: Schema.Array(Schema.Finite),
  client_wakes: Schema.Array(Schema.Finite),
});

const Window = Schema.Struct({
  used: Schema.Int,
  limit: Schema.Int,
  remaining: Schema.Int,
  retry_at: Schema.NullOr(Schema.String),
});
export const ProcessingQuota = Schema.Struct({
  enforced: Schema.Boolean,
  checked_at: Schema.String,
  shared: Window,
  connection: Window,
  shared_wakes: Window,
  connection_wakes: Window,
});
export type ProcessingQuota = typeof ProcessingQuota.Type;

export function quotaStatus(state: typeof QuotaState.Type, enforced: boolean): ProcessingQuota {
  const window = (events: readonly number[], limit: number, duration: number, ceiling = Infinity) => ({
    used: events.length,
    limit,
    remaining: Math.max(0, limit - events.length),
    retry_at:
      events.length >= limit
        ? DateTime.formatIso(DateTime.makeUnsafe(Math.ceil(Math.min(events[limit - 1] + duration, ceiling))))
        : null,
  });
  return {
    enforced,
    checked_at: DateTime.formatIso(DateTime.makeUnsafe(state.now_ms)),
    shared: window(state.attempts, PROCESSING_QUOTAS.shared, 86_400_000),
    connection: window(state.client_attempts, PROCESSING_QUOTAS.connection, 3_600_000, state.midnight_ms),
    shared_wakes: window(state.wakes, PROCESSING_QUOTAS.shared_wakes, 86_400_000),
    connection_wakes: window(state.client_wakes, PROCESSING_QUOTAS.connection_wakes, 3_600_000, state.midnight_ms),
  };
}
