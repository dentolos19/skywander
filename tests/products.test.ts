import { expect, test } from "bun:test";

import { Schema } from "effect";

import {
  discoveryLabel,
  EmptyDifferenceResult,
  productImage,
  ProductInput,
  type ProductRequest,
} from "../src/lib/atlas/products";
import { parseMapSearch } from "../src/lib/sky/map";

const parse = Schema.decodeUnknownSync(ProductInput);
const id = "00000000-0000-5000-8000-000000000001";
const difference = {
  kind: "difference",
  ra: 12,
  dec: -20,
  size_deg: 0.1,
  channel: 0,
  epoch_a: { start_date: "2025-01-01", end_date: "2025-01-31" },
  epoch_b: { start_date: "2025-02-01", end_date: "2025-03-03" },
};

test("product inputs enforce channel, geometry and inclusive epoch limits", () => {
  expect(parse(difference)).toMatchObject({ kind: "difference", channel: 0 });
  expect(() => parse({ ...difference, channel: 50 })).toThrow();
  expect(() => parse({ ...difference, size_deg: 0.11 })).toThrow();
  expect(() => parse({ ...difference, epoch_a: { start_date: "2025-01-01", end_date: "2025-02-01" } })).toThrow();
  expect(() => parse({ ...difference, epoch_b: { start_date: "2025-01-31", end_date: "2025-02-01" } })).toThrow();
  expect(() => parse({ ...difference, epoch_a: { start_date: "2025-02-29", end_date: "2025-03-01" } })).toThrow();
  expect(() => parse({ ...difference, epoch_b: { start_date: "2026-04-01", end_date: "2026-04-01" } })).toThrow();
  expect(() => parse({ kind: "rgb", cube_id: id, red: 51, green: 2, blue: 3 })).toThrow();
  expect(parse({ kind: "cube", ra: 360, dec: -90, size_deg: 1 })).toMatchObject({ kind: "cube" });
});

test("shared product links validate their immutable ID and channel", () => {
  expect(parseMapSearch({ product: id, product_channel: "0" })).toMatchObject({ product: id, product_channel: 0 });
  for (const product_channel of ["50", "51", "102", "1.5", "NaN"]) {
    const search = parseMapSearch({ product: id, product_channel });
    expect(search.product).toBe(id);
    expect(search.product_channel).toBeUndefined();
  }
  expect(parseMapSearch({ product: "../../anything" }).product).toBeUndefined();
});

test("discovery provenance distinguishes live IRSA from incomplete indexes", () => {
  expect(discoveryLabel({ discovery_source: "irsa", index_complete: false })).toBe("Discovered through IRSA.");
  expect(discoveryLabel({ discovery_source: "index", index_complete: true })).toContain("complete observation index");
  expect(discoveryLabel({ discovery_source: "index", index_complete: false })).toContain("incomplete");
  expect(discoveryLabel({})).toBe("Discovery source unknown.");
});

test("empty subtraction preserves sampled search counts", () => {
  const epoch = { candidates: 12, examined: 5, prepared: 1, rejected: 4, sampled: true, index_incomplete: true };
  const result = Schema.decodeUnknownSync(EmptyDifferenceResult)({
    kind: "difference",
    available: false,
    reason: "No validated exposure pair was found.",
    epochs: { a: epoch, b: epoch },
  });
  expect(result.epochs.a).toMatchObject(epoch);
});

test("product imagery uses only the published product asset and a valid celestial WCS", () => {
  const preview = "channel-000.png";
  const asset = `/api/sky/products/${id}/assets/${preview}`;
  const result = {
    kind: "cube",
    width: 10,
    height: 10,
    release: "dr1",
    units: "MJy/sr",
    date_start: "2025-01-01",
    date_end: "2025-06-01",
    source_tiles: [],
    region: { ra: 12, dec: -20, size_deg: 0.1 },
    wcs: {
      CRVAL1: 12,
      CRVAL2: -20,
      CRPIX1: 5.5,
      CRPIX2: 5.5,
      CDELT1: -0.001,
      CDELT2: 0.001,
      CTYPE1: "RA---TAN",
      CTYPE2: "DEC--TAN",
    },
    channels: Array.from({ length: 102 }, (_, index) => ({
      index,
      number: index + 1,
      detector: Math.floor(index / 17) + 1,
      subchannel: (index % 17) + 1,
      wavelength_um: 0.75,
      min_um: 0.74,
      max_um: 0.76,
      bandwidth_um: 0.02,
      available: index === 0,
      coverage: index === 0 ? 1 : 0,
      preview: index === 0 ? preview : null,
      unavailable_reason: index === 0 ? null : index === 50 || index === 51 ? "blank" : "no_data",
    })),
    assets: { [preview]: asset },
  };
  const job: ProductRequest = {
    id,
    parameters: { kind: "cube", ra: 12, dec: -20, size_deg: 0.1 },
    state: "ready",
    counts: {},
    error: null,
    created_at: "",
    updated_at: "",
    result,
  };
  expect(productImage(job, 0)).toMatchObject({ url: asset, wcs: { NAXIS: 2, NAXIS1: 10, NAXIS2: 10 } });
  expect(productImage({ ...job, state: "processing" }, 0)).toBeUndefined();
  expect(productImage(job, 50)).toBeUndefined();
  expect(
    productImage({ ...job, result: { ...result, assets: { [preview]: "https://example.com/image.png" } } }, 0),
  ).toBeUndefined();
  expect(
    productImage({ ...job, result: { ...result, wcs: { ...result.wcs, CTYPE1: "RA---AIT" } } }, 0),
  ).toBeUndefined();
});
