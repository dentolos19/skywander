import { describe, expect, mock, test } from "bun:test";

import { Effect, Exit } from "effect";
import { FetchHttpClient } from "effect/http";

import "./helpers/container";
import "./helpers/database";
import {
  changedCatalogs,
  describeWiseContamination,
  gaiaDetails,
  gaiaQuery,
  MAX_OVERLAY_RADIUS_DEG,
  OVERLAY_MAX_FOV_DEG,
  overlayMessage,
  overlayNotice,
  overlayRadius,
  wiseCone,
  wiseDetails,
  wiseMagnitudeLimit,
} from "../src/lib/sky/overlays";
import {
  fetchOverlay,
  normalizeOverlayQuery,
  parseCsv,
  parseIpacTable,
  toGaia,
  toWise,
} from "../src/lib/sky/overlays.server";
import { mockFetch } from "./helpers/http";

const { overlay } = await import("../src/routes/api/sky/overlay");
const { toResponse } = await import("../src/lib/http.server");

describe("overlay catalogue rows", () => {
  test("parses TAP csv into rows and keeps empty cells empty", () => {
    const rows = parseCsv("source_id,ra,dec,phot_g_mean_mag,parallax\n1,10.5,-2,12.1,\n2,11,-3,13,0.5\n", [
      "source_id",
      "ra",
      "dec",
      "phot_g_mean_mag",
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ source_id: "1", ra: "10.5", dec: "-2", phot_g_mean_mag: "12.1", parallax: "" });
  });

  test("builds a Gaia source with missing values as null", () => {
    const [row] = parseCsv(
      "source_id,ra,dec,phot_g_mean_mag,parallax,pmra,pmdec,ruwe,duplicated_source\n99,10.5,-2,12.1,,,,1.9,true",
    );
    expect(toGaia(row!)).toEqual({
      id: "99",
      ra: 10.5,
      dec: -2,
      g: 12.1,
      parallax_mas: null,
      pmra_mas_yr: null,
      pmdec_mas_yr: null,
      ruwe: 1.9,
      duplicated: true,
    });
  });

  test("builds a WISE source with contamination flags", () => {
    const [row] = parseCsv(
      "designation,ra,dec,w1mpro,w2mpro,w3mpro,w4mpro,ext_flg,cc_flags,nb\nJ1632+6645,248.1,66.7,5.79,5.791,,5.74,0,hhh0,1",
      ["designation", "ra", "dec", "w1mpro"],
    );
    const source = toWise(row!);
    expect(source).toMatchObject({ id: "J1632+6645", w1: 5.79, w3: null, contamination: "hhh0", blend: 1 });
  });
});

describe("IPAC table", () => {
  test("reads rows below the four header lines and ignores comment lines", () => {
    const table = [
      "\\ comment line",
      "\\RowsRetrieved = 2",
      "|designation|ra|dec|w1mpro|w2mpro|w3mpro|w4mpro|ext_flg|cc_flags|nb|",
      "|char|double|double|double|double|double|double|int|char|int|",
      "|   |deg|deg|mag|mag|mag|mag| | | |",
      "|null|null|null|null|null|null|null|null|null|null|",
      " J1632+6645 248.1 66.7 5.790 null null null 0 hhh0 1 ",
      " J1633+6646 248.2 66.8 null null null null 0 0000 1 ",
    ].join("\n");
    const rows = parseIpacTable(table);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      designation: "J1632+6645",
      ra: "248.1",
      dec: "66.7",
      w1mpro: "5.790",
      cc_flags: "hhh0",
    });
    expect(toWise({ ...rows[1]!, w2mpro: "null" }).w1).toBeNull();
    expect(() => parseIpacTable("not a table")).toThrow("Invalid catalogue header");
  });
});

describe("overlay upstream responses", () => {
  const gaiaHeader = "source_id,ra,dec,phot_g_mean_mag,parallax,pmra,pmdec,ruwe,duplicated_source";
  test("uses the Gaia partner mirror after a failed primary and reads numeric duplication flags", async () => {
    const urls: string[] = [];
    const result = await Effect.runPromise(
      fetchOverlay({ catalog: "gaia", ra: 248, dec: 66, radius: 0.1 }).pipe(
        Effect.provideService(
          FetchHttpClient.Fetch,
          mockFetch(async (request) => {
            urls.push(String(request));
            return urls.length === 1
              ? new Response("Unavailable", { status: 503 })
              : new Response(`${gaiaHeader}\n1,248,66,12,,,,1,1`);
          }),
        ),
      ),
    );
    expect(urls).toHaveLength(2);
    expect(urls[1]).toContain("gaia.ari.uni-heidelberg.de");
    expect(new URL(urls[1]!).searchParams.get("QUERY")).not.toContain("ORDER BY");
    expect(result.sources[0]).toMatchObject({ id: "1", duplicated: true });
  });
  const wiseHeader = [
    "|designation|ra|dec|w1mpro|w2mpro|w3mpro|w4mpro|ext_flg|cc_flags|nb|",
    "|char|double|double|double|double|double|double|int|char|int|",
    "|   |deg|deg|mag|mag|mag|mag| | | |",
    "|null|null|null|null|null|null|null|null|null|null|",
  ].join("\n");
  const run = (catalog: "gaia" | "wise", body: string) =>
    Effect.runPromise(
      fetchOverlay({ catalog, ra: 248, dec: 66, radius: 0.1 }).pipe(
        Effect.provideService(
          FetchHttpClient.Fetch,
          mockFetch(async () => new Response(body)),
        ),
      ),
    );

  test("accepts genuine empty tables and rejects error pages and truncated rows", async () => {
    expect(await run("gaia", gaiaHeader)).toEqual({ catalog: "gaia", truncated: false, sources: [] });
    expect(await run("wise", wiseHeader)).toEqual({ catalog: "wise", truncated: false, sources: [] });
    for (const [catalog, body] of [
      ["gaia", "<html>Temporarily unavailable</html>"],
      ["gaia", "source_id,ra,dec,phot_g_mean_mag\n1,248,66,12"],
      ["gaia", `${gaiaHeader}\n1,248,66`],
      ["wise", "<html>Temporarily unavailable</html>"],
      [
        "wise",
        "|designation|ra|dec|w1mpro|\n|char|double|double|double|\n| |deg|deg|mag|\n|null|null|null|null|\nJ1 248 66 12",
      ],
      ["wise", `${wiseHeader}\nJ1632 248.1`],
      ["gaia", `${gaiaHeader}\n1,361,66,12,,,,,false`],
      ["gaia", `${gaiaHeader}\n1,not-a-number,66,12,,,,,false`],
    ] as const) {
      const error = await run(catalog, body).catch((failure) => failure);
      expect(error.status).toBe(502);
    }
  });

  test("cache failures do not block valid data, and malformed or oversized data is never cached", async () => {
    const originalCaches = globalThis.caches;
    const put = mock(async (_request: Request, _response: Response) => {
      throw new Error("cache unavailable");
    });
    const cache = {
      match: async () => {
        throw new Error("cache unavailable");
      },
      put,
    };
    const request = new Request("https://skywander.example/api/sky/overlay?catalog=gaia&ra=248&dec=66&radius=0.1");
    const fetch = mockFetch(async () => new Response(gaiaHeader));
    const run = () =>
      Effect.runPromise(toResponse(overlay(request)).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)));
    try {
      Object.assign(globalThis, { caches: { default: cache } });
      const response = await run();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ catalog: "gaia", truncated: false, sources: [] });
      expect(put).toHaveBeenCalledTimes(1);
      expect(put.mock.calls[0]?.[0].url).toContain("overlay.cache.invalid/v3/");
      put.mockClear();
      fetch.mockResolvedValueOnce(new Response("<html>error</html>"));
      fetch.mockResolvedValueOnce(new Response("<html>error</html>"));
      const malformed = await run();
      expect(malformed.status).toBe(502);
      expect(malformed.headers.get("Cache-Control")).toBe("no-store");
      expect(malformed.headers.get("Retry-After")).toBe("60");
      expect(((await malformed.json()) as { error: string }).error).toContain("partner mirror");
      expect(put).not.toHaveBeenCalled();
      fetch.mockResolvedValueOnce(new Response(new Uint8Array(4 * 1024 * 1024 + 1)));
      fetch.mockResolvedValueOnce(new Response(new Uint8Array(4 * 1024 * 1024 + 1)));
      const oversized = await run();
      expect(oversized.status).toBe(502);
      expect(put).not.toHaveBeenCalled();
    } finally {
      Object.assign(globalThis, { caches: originalCaches });
    }
  });
});

describe("overlay contamination", () => {
  test("explains AllWISE cc_flags per band, upper case as probably spurious", () => {
    expect(describeWiseContamination("hh00")).toEqual(["W1: possible halo", "W2: possible halo"]);
    expect(describeWiseContamination("0D0o")).toEqual([
      "W2: probably spurious (diffraction spike)",
      "W4: possible optical ghost",
    ]);
    expect(describeWiseContamination("0000")).toEqual([]);
  });

  test("lists Gaia and WISE concerns before the measurements", () => {
    const gaia = gaiaDetails({
      id: "1",
      ra: 1,
      dec: 1,
      g: 10,
      parallax_mas: 1,
      pmra_mas_yr: 2,
      pmdec_mas_yr: 3,
      ruwe: 2.2,
      duplicated: true,
    });
    expect(gaia.flags).toEqual(["poor astrometric fit (RUWE 2.20)", "duplicated source"]);
    // Just above the 1.4 limit must not read as 1.4.
    const edge = gaiaDetails({
      id: "2",
      ra: 1,
      dec: 1,
      g: 10,
      parallax_mas: 1,
      pmra_mas_yr: 2,
      pmdec_mas_yr: 3,
      ruwe: 1.43,
      duplicated: false,
    });
    expect(edge.flags).toEqual(["poor astrometric fit (RUWE 1.43)"]);
    expect(gaia.rows[2]).toEqual(["Proper motion RA, Dec (mas/yr)", "2.0, 3.0"]);
    const wise = wiseDetails({
      id: "J1",
      ra: 1,
      dec: 1,
      w1: 8,
      w2: null,
      w3: null,
      w4: null,
      extended: 1,
      contamination: "H000",
      blend: 2,
    });
    expect(wise.flags).toEqual([
      "W1: probably spurious (halo)",
      "extended: profile-fit χ² too high",
      "blended (2 components)",
    ]);
    expect(wise.rows[1]).toEqual(["W2 4.6 µm", "–"]);
  });
});

describe("overlay queries", () => {
  test("queries Gaia brightest first, with the cone and a source cap", () => {
    expect(gaiaQuery(248.1675, 66.755, 0.2)).toContain("CIRCLE('ICRS',248.1675,66.755,0.2)");
    expect(gaiaQuery(1, 2, 0.1)).toContain("ORDER BY phot_g_mean_mag");
    expect(gaiaQuery(1, 2, 0.1)).toContain("TOP 601");
  });

  test("builds the AllWISE cone with a magnitude limit that tightens for wide views", () => {
    expect(wiseCone(248.168, 66.755, 0.225)).toMatchObject({
      catalog: "allwise_p3as_psd",
      objstr: "248.168 66.755",
      radius: "810",
      constraints: "w1mpro < 15",
    });
    expect(wiseMagnitudeLimit(0.4)).toBe(13.5);
    expect(wiseMagnitudeLimit(0.75)).toBe(12);
  });

  test("covers a view and never exceeds the server limit", () => {
    expect(overlayRadius(0.4)).toBeCloseTo(0.3);
    expect(overlayRadius(100)).toBe(MAX_OVERLAY_RADIUS_DEG);
    expect(overlayRadius(0.0001)).toBe(0.005);
  });

  test("validates and rounds the request", () => {
    const query = Effect.runSync(
      normalizeOverlayQuery({ catalog: "wise", ra: "248.16750012", dec: "66.755049", radius: "0.2004" }),
    );
    expect(query).toEqual({ catalog: "wise", ra: 248.168, dec: 66.755, radius: 0.2 });
    for (const bad of [
      { catalog: "foo", ra: "1", dec: "1", radius: "0.1" },
      { catalog: "gaia", ra: "400", dec: "1", radius: "0.1" },
      { catalog: "gaia", ra: "1", dec: "1", radius: "5" },
      { catalog: "gaia", ra: "1", dec: "1", radius: "0" },
      { catalog: "gaia" },
    ] as Record<string, string>[]) {
      expect(Exit.isFailure(Effect.runSyncExit(normalizeOverlayQuery(bad)))).toBe(true);
    }
  });
});

describe("overlay toggles", () => {
  test("ticking WISE after Gaia refreshes only WISE", () => {
    expect(changedCatalogs({ gaia: true, wise: false }, { gaia: true, wise: true })).toEqual(["wise"]);
    expect(changedCatalogs({ gaia: false, wise: false }, { gaia: true, wise: false })).toEqual(["gaia"]);
    expect(changedCatalogs({ gaia: true, wise: true }, { gaia: true, wise: true })).toEqual([]);
  });
});

describe("overlay notices", () => {
  const off = { state: "off" } as const;

  test("a switched-on layer in a view wider than the limit asks to zoom to the limit", () => {
    const notice = overlayNotice({ gaia: { state: "zoom", fov: 24.54 }, wise: { state: "zoom", fov: 24.54 } });
    expect(notice?.kind).toBe("zoom");
    expect(notice?.targetFov).toBe(OVERLAY_MAX_FOV_DEG);
    expect(notice?.text).toBe("Zoom in until the map is about 1.5° wide to see Gaia stars and WISE sources (now 25°).");
    expect(overlayMessage({ state: "zoom", fov: 3.2 })).toBe(
      "Paused: the map is 3.2° wide. Zoom in to 1.5° or less to load sources.",
    );
  });

  test("a truncated layer suggests halving the view; nothing shows when all fits or layers are off", () => {
    const truncated = overlayNotice({
      gaia: { state: "ok", shown: 600, flagged: 86, truncated: true, fov: 1 },
      wise: off,
    });
    expect(truncated).toEqual({
      kind: "truncated",
      text: "Only 600 Gaia stars in the searched area are shown. Zoom in to see more sources.",
      targetFov: 0.5,
    });
    expect(
      overlayNotice({ gaia: { state: "ok", shown: 10, flagged: 0, truncated: false, fov: 1 }, wise: off }),
    ).toBeNull();
    expect(overlayNotice({ gaia: off, wise: { state: "loading" } })).toBeNull();
  });
});

test("catalogue searches are limited per visitor and per catalogue, and cached answers are never counted", async () => {
  const { env } = await import("cloudflare:workers");
  const originalCaches = globalThis.caches;
  const fetch = mockFetch(
    async () => new Response("source_id,ra,dec,phot_g_mean_mag,parallax,pmra,pmdec,ruwe,duplicated_source\n"),
  );
  const ask = (catalog: string, radius = "0.1") =>
    Effect.runPromise(
      toResponse(
        overlay(
          new Request(`https://skywander.example/api/sky/overlay?catalog=${catalog}&ra=248&dec=66&radius=${radius}`, {
            headers: { "CF-Connecting-IP": "203.0.113.7" },
          }),
        ),
      ).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)),
    );
  const limit = mock(async (_options: { key: string }) => ({ success: false }));
  let saved: Response | undefined;
  Object.assign(env, { REQUEST_LIMIT: { limit } });
  Object.assign(globalThis, { caches: { default: { match: async () => saved, put: async () => {} } } });
  try {
    const refused = await ask("gaia");
    expect(refused.status).toBe(429);
    expect(refused.headers.get("Retry-After")).toBe("60");
    expect(await refused.json()).toEqual({ error: "Too many Gaia star requests. Wait a minute and retry." });
    expect((await ask("wise")).status).toBe(429);
    expect(fetch).not.toHaveBeenCalled();
    expect(limit.mock.calls[0][0].key).not.toBe(limit.mock.calls[1][0].key);

    // Neither a refused query nor a cached answer uses up the allowance.
    expect((await ask("gaia", "9")).status).toBe(400);
    saved = Response.json({ catalog: "gaia", truncated: false, sources: [] });
    expect((await ask("gaia")).status).toBe(200);
    expect(limit).toHaveBeenCalledTimes(2);

    saved = undefined;
    limit.mockResolvedValue({ success: true });
    expect((await ask("gaia")).status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    Reflect.deleteProperty(env, "REQUEST_LIMIT");
    Object.assign(globalThis, { caches: originalCaches });
  }
});
