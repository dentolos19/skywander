import type { RegionInput } from "./regions";

export const REGION_DEFAULTS = { freq: "0.750-5.000um", size_deg: 0.5 } as const;
export type Benchmark = Pick<RegionInput, "ra" | "dec" | "freq" | "size_deg"> & { name: string };

export const benchmarks: readonly Benchmark[] = [
  {
    name: "Barnard's Star",
    ra: 269.452077,
    dec: 4.693365,
    ...REGION_DEFAULTS,
  },
  {
    name: "Epsilon Indi B",
    ra: 331.044147,
    dec: -56.782844,
    ...REGION_DEFAULTS,
    size_deg: 0.9,
  },
  {
    name: "WISE 0855",
    ra: 133.818908,
    dec: -7.247048,
    ...REGION_DEFAULTS,
  },
  {
    name: "RW Aurigae",
    ra: 76.956526,
    dec: 30.401438,
    ...REGION_DEFAULTS,
    size_deg: 1,
  },
  {
    name: "R Draconis",
    ra: 248.167611,
    dec: 66.754979,
    ...REGION_DEFAULTS,
  },
];

/** Names a region centered on one of the suggested targets, so lists do not show coordinates alone. */
export function targetName({ ra, dec }: Pick<RegionInput, "ra" | "dec">) {
  return benchmarks.find((target) => Math.abs(target.ra - ra) < 1e-4 && Math.abs(target.dec - dec) < 1e-4)?.name;
}
