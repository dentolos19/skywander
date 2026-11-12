import { DateTime, Option, Schema } from "effect";

export const Pair = Schema.mutable(Schema.Tuple([Schema.Finite, Schema.Finite]));
export const Timestamp = Schema.String.check(Schema.makeFilter((value) => Option.isSome(DateTime.make(value))));
