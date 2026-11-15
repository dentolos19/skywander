import type { RegionInput } from "./regions";

export type Benchmark = RegionInput & { name: string };

export const benchmarks: readonly Benchmark[] = [
  {
    name: "Barnard's Star",
    ra: 269.452077,
    dec: 4.693365,
    size_deg: 0.3,
    freq: "0.910um",
    start_date: "2026-08-24",
    end_date: "2026-08-29",
  },
  {
    name: "Epsilon Indi B",
    ra: 331.044147,
    dec: -56.782844,
    size_deg: 0.9,
    freq: "0.931um",
    start_date: "2026-04-17",
    end_date: "2026-04-21",
  },
  {
    name: "WISE 0855",
    ra: 133.818908,
    dec: -7.247048,
    size_deg: 0.3,
    freq: "0.910um",
    start_date: "2026-05-04",
    end_date: "2026-05-05",
  },
  {
    name: "RW Aurigae",
    ra: 76.956526,
    dec: 30.401438,
    size_deg: 1,
    freq: "0.931um",
    start_date: "2026-09-08",
    end_date: "2026-09-09",
  },
  {
    name: "R Draconis",
    ra: 248.167611,
    dec: 66.754979,
    size_deg: 0.3,
    freq: "0.931um",
    start_date: "2026-07-09",
    end_date: "2026-07-11",
  },
];
