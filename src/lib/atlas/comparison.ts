import { Schema } from "effect";

import { SnapshotSummary } from "./map";
import { Uuid } from "./selection";

const Day = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/));

export const ComparisonSnapshot = Schema.Struct({
  ...SnapshotSummary.fields,
  request_id: Uuid,
  start_date: Day,
  end_date: Day,
  collection: Schema.NonEmptyString,
});
export type ComparisonSnapshot = typeof ComparisonSnapshot.Type;

export const ComparisonCatalogSchema = Schema.Struct({
  snapshots: Schema.mutable(Schema.Array(ComparisonSnapshot)),
  truncated: Schema.Boolean,
  requested: Schema.NullOr(ComparisonSnapshot),
});
export type ComparisonCatalog = typeof ComparisonCatalogSchema.Type;

export function comparisonDates(
  snapshots: readonly ComparisonSnapshot[],
  requestedId: string | undefined,
  requested: ComparisonSnapshot | null | undefined,
) {
  const id = requestedId?.toLowerCase();
  if (!id || requested?.id.toLowerCase() !== id || snapshots.some((snapshot) => snapshot.id.toLowerCase() === id))
    return [...snapshots];
  return [...snapshots, requested];
}
