import { expect, mock, onTestFinished, test } from "bun:test";

import type A from "aladin-lite";
import { Cause, Effect, Exit, Fiber } from "effect";
import { FetchHttpClient } from "effect/http";

import { mockFetch } from "./helpers/http";

const { identifyObject, resolveObject } = await import("../src/lib/sky/objects");
const { DataError } = await import("../src/lib/errors");
const { CONSTELLATIONS, CONSTELLATION_LINES } = await import("../src/lib/sky/constellations");

type ResolveName = typeof A.Utils.Sesame.resolveAstronomicalName;
const apiWithResolver = (resolveAstronomicalName: ResolveName) => ({ Utils: { Sesame: { resolveAstronomicalName } } });

test("resolves all 88 constellation names and abbreviations without Sesame", async () => {
  const resolver = mock(() => {
    throw new Error("Constellations should resolve locally.");
  });
  for (const [name, abbreviation, ra, dec, fov] of CONSTELLATIONS) {
    for (const query of [name, abbreviation.toLowerCase()]) {
      await expect(Effect.runPromise(resolveObject(apiWithResolver(resolver), query))).resolves.toEqual({
        name,
        ra,
        dec,
        fov,
        type: "Constellation",
      });
    }
  }
  expect(resolver).not.toHaveBeenCalled();
});

test("accepts constellation case, accents, spacing, and displayed Serpens and Corona names", async () => {
  const resolver = mock(() => {
    throw new Error("Constellations should resolve locally.");
  });
  for (const [query, name] of [
    ["  URSA   MAJOR  ", "Ursa Major"],
    ["bootES", "Boötes"],
    ["Boo\u0308tes", "Boötes"],
    ["Corona Austrina", "Corona Australis"],
    ["Serpens Caput", "Serpens"],
    ["Serpens Cauda", "Serpens"],
  ]) {
    const found = await Effect.runPromise(resolveObject(apiWithResolver(resolver), query));
    expect(found.name).toBe(name);
    expect(found.type).toBe("Constellation");
  }
  expect(resolver).not.toHaveBeenCalled();
});

test("constellation search views enclose every figure vertex, including RA wrap and polar figures", () => {
  expect(CONSTELLATIONS).toHaveLength(88);
  expect(new Set<string>(CONSTELLATIONS.map(([, abbreviation]) => abbreviation))).toEqual(
    new Set(Object.keys(CONSTELLATION_LINES)),
  );
  for (const [, abbreviation, ra, dec, fov] of CONSTELLATIONS) {
    expect(Number.isFinite(ra) && ra >= 0 && ra < 360).toBe(true);
    expect(Number.isFinite(dec) && dec >= -90 && dec <= 90).toBe(true);
    expect(Number.isFinite(fov) && fov > 0 && fov <= 180).toBe(true);
    for (const [starRa, starDec] of CONSTELLATION_LINES[abbreviation].flat()) {
      const angle = Math.PI / 180;
      const cosine =
        Math.sin(dec * angle) * Math.sin(starDec * angle) +
        Math.cos(dec * angle) * Math.cos(starDec * angle) * Math.cos((ra - starRa) * angle);
      expect(Math.acos(Math.max(-1, Math.min(1, cosine))) / angle).toBeLessThan(fov / 2);
    }
  }
});

test("keeps names containing a constellation name in the astronomical object resolver", async () => {
  const resolver = mock<ResolveName>((name, success) => {
    expect(name).toBe("Orion Nebula");
    success({ ra: 83.822, dec: -5.391 });
  });
  await expect(Effect.runPromise(resolveObject(apiWithResolver(resolver), "Orion Nebula"))).resolves.toEqual({
    name: "Orion Nebula",
    ra: 83.822,
    dec: -5.391,
  });
  expect(resolver).toHaveBeenCalledTimes(1);
});

test("resolves a named object and validates the returned coordinates", async () => {
  const resolveAstronomicalName = mock<ResolveName>((name, success) => {
    expect(name).toBe("Sirius");
    success({ ra: 101.287, dec: -16.716 });
  });
  await expect(Effect.runPromise(resolveObject(apiWithResolver(resolveAstronomicalName), " Sirius "))).resolves.toEqual(
    { name: "Sirius", ra: 101.287, dec: -16.716 },
  );
  expect(resolveAstronomicalName).toHaveBeenCalledTimes(1);
});

test("rejects an empty name and an invalid Sesame position", async () => {
  const resolver = mock<ResolveName>((_name, success) => success({ ra: 361, dec: 0 }));
  await expect(Effect.runPromise(resolveObject(apiWithResolver(resolver), "  "))).rejects.toThrow(
    "Enter a celestial object name.",
  );
  await expect(Effect.runPromise(resolveObject(apiWithResolver(resolver), "Sirius"))).rejects.toThrow(
    "invalid position",
  );
  expect(resolver).toHaveBeenCalledTimes(1);
});

test("distinguishes an unresolved name from a Sesame service failure", async () => {
  const notFound = apiWithResolver(mock<ResolveName>((_name, _success, error) => error("coo not found")));
  const unavailable = apiWithResolver(mock<ResolveName>((_name, _success, error) => error(new Error("offline"))));
  await expect(Effect.runPromise(resolveObject(notFound, "Unknown star"))).rejects.toThrow("No known object matched");
  await expect(Effect.runPromise(resolveObject(unavailable, "Sirius"))).rejects.toThrow(
    "lookup service is unavailable",
  );
});

test("either service can answer for the other", async () => {
  // The browser resolves same-origin paths against its address.
  const original = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: new URL("https://skywander.example/"),
  });
  onTestFinished(() => {
    if (original) Object.defineProperty(globalThis, "location", original);
    else Reflect.deleteProperty(globalThis, "location");
  });
  const fetch = mockFetch(async (url) => {
    expect(String(url)).toEndWith("/api/sky/lookup?name=Tau+Ceti");
    return Response.json({ position: { ra: 26.017, dec: -15.937 } });
  });
  for (const resolver of [
    mock<ResolveName>(() => {}),
    mock<ResolveName>((_name, _success, error) => error(new Error("offline"))),
  ])
    await expect(
      Effect.runPromise(
        resolveObject(apiWithResolver(resolver), "Tau Ceti").pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)),
      ),
    ).resolves.toEqual({ name: "Tau Ceti", ra: 26.017, dec: -15.937 });
  // One service not knowing a name must not hide the other's answer, whichever is quicker.
  const notFound = mock<ResolveName>((_name, _success, error) => error("coo not found"));
  await expect(
    Effect.runPromise(
      resolveObject(apiWithResolver(notFound), "Tau Ceti").pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)),
    ),
  ).resolves.toEqual({ name: "Tau Ceti", ra: 26.017, dec: -15.937 });
  const unknown = mockFetch(async () => Response.json({ position: null }));
  const late = mock<ResolveName>((_name, success) => void setTimeout(() => success({ ra: 1, dec: 2 }), 30));
  await expect(
    Effect.runPromise(
      resolveObject(apiWithResolver(late), "Tau Ceti").pipe(Effect.provideService(FetchHttpClient.Fetch, unknown)),
    ),
  ).resolves.toEqual({ name: "Tau Ceti", ra: 1, dec: 2 });
  // The name is unknown once neither service finds it, even if one of them failed.
  for (const resolver of [notFound, mock<ResolveName>((_name, _success, error) => error(new Error("offline")))])
    await expect(
      Effect.runPromise(
        resolveObject(apiWithResolver(resolver), "Nothing").pipe(Effect.provideService(FetchHttpClient.Fetch, unknown)),
      ),
    ).rejects.toThrow("No known object matched");
});

test("ignores a Sesame response that arrives after interruption", async () => {
  let success: Parameters<ResolveName>[1] = () => {
    throw new Error("Resolver did not start.");
  };
  const resolver = mock<ResolveName>((_name, onSuccess) => {
    success = onSuccess;
  });
  const fiber = Effect.runFork(resolveObject(apiWithResolver(resolver), "Sirius"));
  await Promise.resolve();
  await Effect.runPromise(Fiber.interrupt(fiber));
  success({ ra: 101.287, dec: -16.716 });
  const exit = await Effect.runPromise(Fiber.await(fiber));
  expect(Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)).toBe(true);
});

test("identifies the nearest SIMBAD object in the requested cone", async () => {
  let requestedUrl = "";
  const fetch = mockFetch(async (url, options) => {
    requestedUrl = String(url);
    const headers = new Headers(options?.headers);
    expect(headers.has("traceparent")).toBe(false);
    expect(headers.has("b3")).toBe(false);
    return Response.json({
      metadata: [],
      data: [["* alf CMa", 101.287, -16.716, "Spectroscopic Binary", "SB*", 0.0001]],
    });
  });
  const result = await Effect.runPromise(
    identifyObject(101.287, -16.716, 0.01).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)),
  );
  const params = new URL(requestedUrl).searchParams;
  expect(result).toEqual({ name: "* alf CMa", ra: 101.287, dec: -16.716, type: "Spectroscopic Binary" });
  expect(params.get("request")).toBe("doQuery");
  expect(params.get("format")).toBe("json");
  expect(params.get("query")).toContain("SELECT TOP 1");
  expect(params.get("query")).toContain("CIRCLE('ICRS', 101.287, -16.716, 0.01)");
});

test("returns null when SIMBAD has no object in the cone", async () => {
  const fetch = mockFetch(async () => Response.json({ metadata: [], data: [] }));
  await expect(
    Effect.runPromise(identifyObject(0, 0, 0.01).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch))),
  ).resolves.toBeNull();
});

test("rejects invalid coordinates and malformed SIMBAD rows", async () => {
  const fetch = mockFetch(async () => Response.json({ metadata: [], data: [["Sirius", 361, 0, null, null, 0]] }));
  const identify = (ra: number, dec: number, radius: number) =>
    Effect.runPromise(identifyObject(ra, dec, radius).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)));
  const inputError = await identify(Number.NaN, 0, 0.01).catch((error) => error);
  const radiusError = await identify(0, 0, 1.01).catch((error) => error);
  expect(inputError).toBeInstanceOf(DataError);
  expect(inputError.status).toBe(400);
  expect(radiusError).toBeInstanceOf(DataError);
  expect(radiusError.status).toBe(400);
  await expect(identify(0, 0, 0.01)).rejects.toThrow("SIMBAD could not identify");
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("reports SIMBAD request failures and aborts interrupted requests", async () => {
  const failedFetch = mockFetch(async () => {
    throw new Error("private network details");
  });
  await expect(
    Effect.runPromise(identifyObject(0, 0, 0.01).pipe(Effect.provideService(FetchHttpClient.Fetch, failedFetch))),
  ).rejects.toThrow("SIMBAD could not identify");

  let signal: AbortSignal | null | undefined;
  const pendingFetch = mockFetch((_url, options) => {
    signal = options?.signal;
    return new Promise<Response>(() => {});
  });
  const fiber = Effect.runFork(
    identifyObject(0, 0, 0.01).pipe(Effect.provideService(FetchHttpClient.Fetch, pendingFetch)),
  );
  await Promise.resolve();
  await Effect.runPromise(Fiber.interrupt(fiber));
  expect(signal?.aborted).toBe(true);
});

test("resolves the abbreviated WISE 0855 target through its catalog identifier", async () => {
  const resolver = mock<ResolveName>((name, success) => {
    expect(name).toBe("WISE J085510.83-071442.5");
    success({ ra: 133.81890825, dec: -7.247048 });
  });
  await expect(Effect.runPromise(resolveObject(apiWithResolver(resolver), "WISE 0855"))).resolves.toEqual({
    name: "WISE 0855",
    ra: 133.81890825,
    dec: -7.247048,
  });
});
