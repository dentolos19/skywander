import { DateTime, Effect, Option, Schema } from "effect";

import { DataError } from "#/lib/errors";

export const Uuid = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
);
export const Pair = Schema.mutable(Schema.Tuple([Schema.Finite, Schema.Finite]));
export const Timestamp = Schema.String.check(Schema.makeFilter((value) => Option.isSome(DateTime.make(value))));
export const Day = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/),
  Schema.makeFilter((value) => {
    const date = DateTime.make(value);
    return Option.isSome(date) && DateTime.formatIsoDate(date.value) === value;
  }),
);

export const decodeId = (id: unknown, message: string) =>
  Schema.decodeUnknownEffect(Uuid)(id).pipe(Effect.mapError(() => new DataError({ message, status: 400 })));
