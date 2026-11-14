import { Effect, Schema } from "effect";

import { DataError } from "../errors";
import { SPECTRUM_ENGINE, SpectrumQuery, SpectrumResult } from "./spectrum";

const MAX_DAYS = 125;
const DAY = 86_400_000;
const ErrorBody = Schema.Struct({ error: Schema.String });

/** An optional local Python server is available only in development. */
export function localSpectrumUrl(development: boolean, port: string | undefined) {
  if (!development || !port || !/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) return undefined;
  return `http://127.0.0.1:${Number(port)}/spectrum`;
}

/** Cache key and container query: positions are rounded to 0.36 arcsec so near-identical clicks share a result. */
export const normalizeSpectrumQuery = (params: Record<string, string>) =>
  Schema.decodeUnknownEffect(SpectrumQuery)(params).pipe(
    Effect.mapError(
      () =>
        new DataError({
          message: "The position or dates are not valid (RA 0 to 360°, Dec −90 to 90°, dates as YYYY-MM-DD).",
          status: 400,
        }),
    ),
    Effect.flatMap((query) => {
      const days = (Date.parse(query.end) - Date.parse(query.start)) / DAY;
      return Number.isFinite(days) && days > 0 && days <= MAX_DAYS
        ? Effect.succeed(
            new URLSearchParams({
              ra: query.ra.toFixed(4),
              dec: query.dec.toFixed(4),
              start: query.start,
              end: query.end,
            }).toString(),
          )
        : Effect.fail(
            new DataError({
              message: `The date range must be 1 to ${MAX_DAYS} days long, with the end after the start.`,
              status: 400,
            }),
          );
    }),
  );

/** Decodes a container/local-server reply into a typed spectrum or a DataError carrying its message. */
export const readSpectrumReply = Effect.fnUntraced(function* (reply: { status: number; body: string }) {
  const body: unknown = yield* Effect.try({ try: () => JSON.parse(reply.body), catch: () => undefined }).pipe(
    Effect.orElseSucceed(() => undefined),
  );
  if (reply.status === 200) {
    const result = yield* Schema.decodeUnknownEffect(SpectrumResult)(body).pipe(
      Effect.mapError(() => new DataError({ message: "The spectrum reply was not understood.", status: 502 })),
    );
    // A container still running an older image must not answer: its numbers may be wrong or differently shaped.
    if (result.engine !== SPECTRUM_ENGINE) {
      return yield* new DataError({
        message: "The spectrum service is updating. Try again in a few minutes.",
        status: 503,
      });
    }
    return result;
  }
  const message = Schema.decodeUnknownOption(ErrorBody)(body);
  return yield* new DataError({
    message:
      message._tag === "Some"
        ? message.value.error
        : `The spectrum could not be read right now (service answered ${reply.status}${reply.body ? `: ${reply.body.replace(/\s+/g, " ").slice(0, 100)}` : ""}).`,
    status: reply.status === 429 ? 429 : reply.status >= 400 && reply.status < 500 ? 400 : 502,
  });
});
