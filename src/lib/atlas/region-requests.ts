import { Schema } from "effect";

import { RegionRequest } from "./regions";

export const statusMessage = "Region information is temporarily unavailable. Please try again.";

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

export async function submitRequest(url: string, body?: unknown) {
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
