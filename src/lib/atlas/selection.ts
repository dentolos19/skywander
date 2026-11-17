import { Effect, Schema } from "effect";

import { DataError } from "#/lib/errors";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const Uuid = Schema.String.check(Schema.isPattern(UUID_PATTERN));

export const decodeId = (id: unknown, message: string) =>
  Schema.decodeUnknownEffect(Uuid)(id).pipe(Effect.mapError(() => new DataError({ message, status: 400 })));
