import type { SkySelection } from "./types";

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseSelection(value: unknown): SkySelection {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid sky selection.");
  const input = value as Record<string, unknown>;
  const selection: SkySelection = {};
  for (const key of ["region", "freq", "grid", "frameA", "frameB"] as const) {
    const entry = input[key];
    if (entry === undefined || entry === "") continue;
    const pattern = key.startsWith("frame") ? UUID_PATTERN : /^[\w.-]{1,64}$/;
    if (typeof entry !== "string" || !pattern.test(entry)) throw new Error(`Invalid ${key}.`);
    selection[key] = entry;
  }
  if (
    Boolean(selection.frameA) !== Boolean(selection.frameB) ||
    (selection.frameA && selection.frameA === selection.frameB)
  ) {
    throw new Error("Choose two different observations.");
  }
  return selection;
}
