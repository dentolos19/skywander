import type A from "aladin-lite";
import type { Aladin, Overlay, Survey } from "aladin-lite";
import { Grid2X2Icon, InfoIcon, MinusIcon, PauseIcon, PlayIcon, PlusIcon, RotateCcwIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { SkyMenu } from "#/components/sky-menu";
import { Button } from "#/components/ui/button";
import { ButtonGroup } from "#/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu";
import { ScrollArea } from "#/components/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "#/components/ui/tooltip";
import {
  BOOKMARKS,
  WAVELENGTHS,
  INITIAL_CAMERA,
  chooseComparison,
  coverageAt,
  worldAt,
  parseMapSearch,
  type Camera,
  type MapCatalog,
  type MapComparison,
  type MapSearch,
} from "#/lib/sky/map";

function weekLabel(start: string) {
  return new Date(start).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

async function getJson<T>(url: string, signal: AbortSignal): Promise<T> {
  try {
    const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) });
    if (!response.ok) throw new Error();
    return await response.json();
  } catch {
    throw new Error("Weekly imagery is temporarily unavailable. The reference background is still usable.");
  }
}

async function preload(url: string, signal: AbortSignal) {
  try {
    const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) });
    if (!response.ok) throw new Error();
    const bitmap = await createImageBitmap(await response.blob());
    bitmap.close();
  } catch {
    throw new Error("A comparison image could not be loaded. Please try again.");
  }
}

export function SkyMap({ initial }: { initial: MapSearch }) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<Aladin | null>(null);
  const library = useRef<typeof A | null>(null);
  const layers = useRef<Survey[]>([]);
  const layerNames = useRef<string[]>([]);
  const outline = useRef<Overlay | null>(null);
  const camera = useRef<Camera>(initial);
  const pair = useRef<MapComparison | null>(null);
  const coverageVisible = useRef(false);
  const coveragePixels = useRef(new Uint8Array());
  const initialFrequency = useRef(initial.freq);
  const choices = useRef({ freq: initial.freq || WAVELENGTHS[0], comparison: initial.comparison, mode: initial.mode });
  const [mode, setMode] = useState(initial.mode);
  const [catalog, setCatalog] = useState<MapCatalog>({
    bookmarks: BOOKMARKS,
    wavelengths: WAVELENGTHS,
    comparisons: [],
  });
  const [freq, setFreq] = useState(initial.freq || WAVELENGTHS[0]);
  const [comparisonId, setComparisonId] = useState(initial.comparison);
  const [comparison, setComparison] = useState<MapComparison | null>(null);
  const [bookmark, setBookmark] = useState(BOOKMARKS[0].id);
  const [selected, setSelected] = useState(0);
  const [blinking, setBlinking] = useState(false);
  const [details, setDetails] = useState(false);
  const [grid, setGrid] = useState(false);
  const [ready, setReady] = useState(false);
  const [initialized, setInitialized] = useState(false);
  const [message, setMessage] = useState("Loading Sky Map…");
  const [viewportCoverage, setViewportCoverage] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const reduced = useRef(false);

  const updateUrl = () => {
    const url = new URL(window.location.href);
    url.search = "";
    for (const [key, value] of Object.entries({ ...camera.current, ...choices.current })) {
      if (value !== undefined)
        url.searchParams.set(key, typeof value === "number" ? String(Number(value.toFixed(6))) : value);
    }
    window.history.replaceState(window.history.state, "", url);
  };
  const updateCoverage = () => {
    const view = map.current,
      coverage = pair.current?.coverage;
    if (!view || !coverage || !coverageVisible.current) return;
    const mask = coveragePixels.current;
    const [width, height] = view.getSize();
    let covered = 0,
      total = 0;
    for (let y = 0; y < 32; y++)
      for (let x = 0; x < 32; x++) {
        const world = worldAt(view, ((x + 0.5) * width) / 32, ((y + 0.5) * height) / 32);
        if (world) {
          covered += coverageAt(coverage, ...world, mask);
        }
        total++;
      }
    setViewportCoverage(total ? covered / total : 0);
  };

  useEffect(() => {
    choices.current.mode = mode;
    updateUrl();
  }, [mode]);

  useEffect(() => {
    let cancelled = false;
    let movementTimer: ReturnType<typeof setTimeout>;
    const element = container.current;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    reduced.current = preference.matches;
    const change = () => {
      reduced.current = preference.matches;
      if (preference.matches) {
        map.current?.stopAnimation();
        setBlinking(false);
      }
    };
    preference.addEventListener("change", change);
    void import("aladin-lite")
      .then(async ({ default: api }) => {
        await api.init;
        if (cancelled || !element) return;
        library.current = api;
        const view = api.aladin(element, {
          target: `${camera.current.ra} ${camera.current.dec}`,
          fov: camera.current.fov,
          survey: "P/DSS2/color",
          cooFrame: "ICRSd",
          projection: "SIN",
          showZoomControl: false,
          showFullscreenControl: false,
          showLayersControl: false,
          showGotoControl: false,
          showSimbadPointerControl: false,
          showCooGridControl: false,
          showFrame: false,
          showFov: false,
          showProjectionControl: false,
          showReticle: true,
          showContextMenu: false,
        });
        map.current = view;
        view.setFoVRange(0.01, 180);
        const moved = () => {
          const [ra, dec] = view.getRaDec();
          camera.current = { ra, dec, fov: view.getFov()[0] };
          clearTimeout(movementTimer);
          movementTimer = setTimeout(() => {
            updateUrl();
            updateCoverage();
          }, 100);
        };
        view.on("positionChanged", moved);
        view.on("zoomChanged", moved);
        outline.current = api.graphicOverlay({ color: "#a5d7ff", lineWidth: 1 });
        view.addOverlay(outline.current);
        setInitialized(true);
      })
      .catch(() => setMessage("The sky map could not start. WebGL2 is required. Please try again."));
    return () => {
      cancelled = true;
      clearTimeout(movementTimer);
      preference.removeEventListener("change", change);
      map.current = null;
      element?.replaceChildren();
    };
    // Aladin owns one persistent camera for the lifetime of this component.
  }, []);

  useEffect(() => {
    if (mode === "explore") return;
    const controller = new AbortController();
    void getJson<MapCatalog>("/api/sky/map/catalog", controller.signal)
      .then((data) => {
        setCatalog(data);
        const requested = choices.current.comparison;
        const chosen = chooseComparison(data, requested ? choices.current.freq : initialFrequency.current, requested);
        if (chosen) {
          setComparisonId(chosen.id);
          setFreq(chosen.freq);
          choices.current = { ...choices.current, freq: chosen.freq, comparison: chosen.id };
        } else if (!requested)
          setMessage(
            "No ready weekly comparison yet. Explore the reference background while coverage is being prepared.",
          );
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setMessage(error.message);
      });
    return () => controller.abort();
  }, [attempt, mode]);

  useEffect(() => {
    if (!initialized || !comparisonId || mode === "explore") return;
    if (pair.current?.id === comparisonId && layers.current.length === 2) return;
    const controller = new AbortController();
    let disposed = false;
    // oxlint-disable-next-line react/set-state-in-effect -- Synchronize readiness with asynchronously replaced external image layers.
    setReady(false);
    setBlinking(false);
    setComparison(null);
    pair.current = null;
    layers.current.forEach((layer) => layer.setOpacity(0));
    outline.current?.removeAll();
    setMessage("Loading Both Weekly Layers…");
    void getJson<MapComparison>(`/api/sky/map/${comparisonId}`, controller.signal)
      .then(async (data) => {
        const api = library.current,
          view = map.current;
        if (!api || !view) return;
        // The bounded northern atlas is preloaded once; camera changes reuse immutable browser-cached tiles.
        const resources = [
          "Norder3/Allsky.png",
          ...Object.entries(data.tiles).flatMap(([order, pixels]) =>
            pixels.map((pixel) => `Norder${order}/Dir${Math.floor(pixel / 10000) * 10000}/Npix${pixel}.png`),
          ),
        ];
        const queue = data.layers.flatMap((root) => resources.map((path) => `${root}/${path}`));
        let next = 0;
        await Promise.all(
          Array.from({ length: 6 }, async () => {
            while (next < queue.length) {
              const url = queue[next++];
              await preload(url, controller.signal);
            }
          }),
        );
        if (disposed) return;
        for (const name of layerNames.current) view.removeImageLayer(name);
        layerNames.current = [];
        const layerId = crypto.randomUUID();
        const names = data.layers.map((_, index) => `week-${data.id}-${index}-${layerId}`);
        const images = await Promise.all(
          data.layers.map(
            (url, index) =>
              new Promise<Survey>((resolve, reject) => {
                const image = api.imageHiPS(new URL(url, window.location.origin).href, {
                  name: `SPHEREx Week ${index === 0 ? "A" : "B"}`,
                  imgFormat: "png",
                  opacity: 0,
                  successCallback: (survey: Survey) => {
                    survey.setOpacity(0);
                    if (disposed) window.setTimeout(() => view.removeImageLayer(names[index]), 0);
                    resolve(survey);
                  },
                  errorCallback: () => reject(new Error("A weekly layer could not be loaded. Please try again.")),
                });
                view.setOverlayImageLayer(image, names[index]);
              }),
          ),
        );
        if (disposed) {
          for (const name of names) view.removeImageLayer(name);
          return;
        }
        layers.current = images;
        layerNames.current = names;
        pair.current = data;
        coveragePixels.current = Uint8Array.from(atob(data.coverage.mask), (char) => char.charCodeAt(0));
        choices.current = { ...choices.current, freq: data.freq, comparison: data.id };
        setFreq(data.freq);
        setComparison(data);
        setSelected(0);
        images[0].setOpacity(1);
        images[1].setOpacity(0);
        outline.current?.addFootprints(
          data.coverage.polygons.map((polygon) => {
            const shape = api.polygon(polygon);
            // shortcut: Aladin 3.8.2 has no read-only overlay option; remove when upstream adds one.
            shape.isInStroke = () => false;
            shape.select = () => {};
            return shape;
          }),
        );
        setReady(true);
        updateUrl();
      })
      .catch((error: Error) => {
        if (!disposed && !controller.signal.aborted) {
          setMessage(error.message);
          setReady(false);
        }
      });
    return () => {
      disposed = true;
      controller.abort();
    };
  }, [comparisonId, initialized, attempt, mode]);

  useEffect(() => {
    coverageVisible.current = details && mode === "spherex" && ready;
    updateCoverage();
  }, [details, mode, ready]);

  useEffect(() => {
    layers.current.forEach((layer, index) =>
      layer.setOpacity(mode === "spherex" && ready && selected === index ? 1 : 0),
    );
    if (mode === "spherex" && ready) outline.current?.show();
    else outline.current?.hide();
  }, [selected, ready, mode]);
  useEffect(() => {
    if (!blinking || !ready || mode === "explore") return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setSelected((value) => 1 - value);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [blinking, ready, mode]);
  useEffect(() => {
    const restore = () => {
      const search = parseMapSearch(Object.fromEntries(new URL(window.location.href).searchParams));
      choices.current = { freq: search.freq || WAVELENGTHS[0], comparison: search.comparison, mode: search.mode };
      setMode(search.mode);
      setBlinking(false);
      setDetails(false);
      camera.current = search;
      map.current?.gotoRaDec(search.ra, search.dec);
      map.current?.setFoV(search.fov);
      setFreq(search.freq || WAVELENGTHS[0]);
      setComparisonId(search.comparison);
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);

  const switchMode = (value: MapSearch["mode"]) => {
    setMode(value);
    setBlinking(false);
    setDetails(false);
  };
  const zoom = (factor: number) => map.current?.setFoV(Math.max(0.01, Math.min(180, camera.current.fov * factor)));
  const fly = (position: Camera) => {
    const view = map.current;
    if (!view) return;
    view.stopAnimation();
    if (reduced.current) {
      view.gotoRaDec(position.ra, position.dec);
      view.setFoV(position.fov);
    } else {
      view.animateToRaDec(position.ra, position.dec, 1);
      view.zoomToFoV(position.fov, 1);
    }
  };
  const keys = (event: KeyboardEvent) => {
    const view = map.current;
    if (!view) return;
    const offsets: Record<string, [number, number]> = {
      ArrowLeft: [-0.2, 0],
      ArrowRight: [0.2, 0],
      ArrowUp: [0, -0.2],
      ArrowDown: [0, 0.2],
    };
    const offset = offsets[event.key];
    if (offset) {
      event.preventDefault();
      const [width, height] = view.getSize();
      const world = worldAt(view, width * (0.5 + offset[0]), height * (0.5 + offset[1]));
      if (world) view.gotoRaDec(...world);
    } else if (["+", "=", "-"].includes(event.key)) {
      event.preventDefault();
      zoom(event.key === "-" ? 1.25 : 0.8);
    }
  };
  const pickWavelength = (value: string) => {
    setBlinking(false);
    setFreq(value);
    const next = chooseComparison(catalog, value);
    setComparisonId(next?.id);
    choices.current = { ...choices.current, freq: value, comparison: next?.id };
    if (!next) {
      setReady(false);
      setComparison(null);
      pair.current = null;
      layers.current.forEach((layer) => layer.setOpacity(0));
      outline.current?.removeAll();
      setViewportCoverage(0);
      setMessage("No ready weekly comparison for this wavelength. The reference background remains available.");
    }
    updateUrl();
  };
  const menu = (
    heading: string,
    label: string,
    items: { id: string; name: string; action: () => void }[],
    disabled = false,
  ) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" disabled={disabled}>
          {label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="dark max-h-80 overflow-auto">
        <DropdownMenuLabel>{heading}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          {items.map((item) => (
            <DropdownMenuItem key={item.id} onClick={item.action}>
              {item.name}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return (
    <main className="dark sky-map text-foreground relative h-svh overflow-hidden bg-[#030816]">
      <h1 className="sr-only">Space Tekong Sky Map</h1>
      <div
        ref={container}
        className="absolute inset-0"
        role="region"
        aria-label="Navigable sky map"
        aria-describedby="map-instructions"
        tabIndex={0}
        onKeyDown={keys}
      />
      <header className="absolute top-4 left-4 z-10 flex max-w-[calc(100%-12rem)] flex-wrap gap-2">
        <SkyMenu mode={mode} onModeChange={switchMode} />
        <TooltipProvider>
          <ButtonGroup className="max-w-full overflow-x-auto" aria-label="Sky Selection">
            {menu(
              "Region",
              catalog.bookmarks.find((place) => place.id === bookmark)?.name || "Places",
              catalog.bookmarks.map((place) => ({
                id: place.id,
                name: place.name,
                action: () => {
                  setBookmark(place.id);
                  fly(place.position);
                },
              })),
            )}
            {mode === "spherex" && (
              <>
                {menu(
                  "Wavelength",
                  freq,
                  catalog.wavelengths.map((value) => ({ id: value, name: value, action: () => pickWavelength(value) })),
                )}
                {menu(
                  "Period",
                  comparison
                    ? `${weekLabel(comparison.weeks[0].start)} → ${weekLabel(comparison.weeks[1].start)}`
                    : "Weekly Comparisons",
                  catalog.comparisons
                    .filter((row) => row.freq === freq)
                    .map((row) => ({
                      id: row.id,
                      name: `${weekLabel(row.weeks[0].start)} → ${weekLabel(row.weeks[1].start)}`,
                      action: () => setComparisonId(row.id),
                    })),
                  !catalog.comparisons.some((row) => row.freq === freq),
                )}
              </>
            )}
          </ButtonGroup>
        </TooltipProvider>
      </header>
      <TooltipProvider>
        <div className="absolute top-4 right-4 z-10 flex gap-2">
          <ButtonGroup aria-label="Zoom Controls">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="outline" size="icon" aria-label="Reset view" onClick={() => fly(INITIAL_CAMERA)}>
                  <RotateCcwIcon />
                </Button>
              </TooltipTrigger>
              <TooltipContent className="dark" side="bottom" sideOffset={8}>
                Reset view
              </TooltipContent>
            </Tooltip>
            <Button variant="outline" size="icon" aria-label="Zoom in" onClick={() => zoom(0.8)}>
              <PlusIcon />
            </Button>
            <Button variant="outline" size="icon" aria-label="Zoom out" onClick={() => zoom(1.25)}>
              <MinusIcon />
            </Button>
          </ButtonGroup>
          <ButtonGroup aria-label="Display Controls">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label={grid ? "Hide grid" : "Show grid"}
                  aria-pressed={grid}
                  onClick={() => {
                    setGrid(!grid);
                    if (grid) map.current?.hideCooGrid();
                    else map.current?.showCooGrid();
                  }}
                >
                  <Grid2X2Icon />
                </Button>
              </TooltipTrigger>
              <TooltipContent className="dark" side="bottom" sideOffset={8}>
                {grid ? "Hide grid" : "Show grid"}
              </TooltipContent>
            </Tooltip>
            {mode === "spherex" && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label="Comparison details"
                    aria-expanded={details}
                    onClick={() => setDetails((value) => !value)}
                  >
                    <InfoIcon />
                  </Button>
                </TooltipTrigger>
                <TooltipContent className="dark" side="bottom" sideOffset={8}>
                  {details ? "Hide comparison details" : "Show comparison details"}
                </TooltipContent>
              </Tooltip>
            )}
          </ButtonGroup>
        </div>
      </TooltipProvider>
      {(!initialized || (mode === "spherex" && !ready)) && (
        <div className="map-status" role="status">
          <p>{message}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => (map.current ? setAttempt((value) => value + 1) : window.location.reload())}
          >
            Try Again
          </Button>
        </div>
      )}
      {mode === "spherex" && details && (
        <aside className="sky-details" aria-label="Comparison Evidence">
          <ScrollArea className="h-full" type="always">
            <div className="sky-details-content p-5">
              <div className="sky-details-heading">
                <h2>Weekly Comparison Details</h2>
                <Button variant="ghost" size="icon-sm" aria-label="Close details" onClick={() => setDetails(false)}>
                  <XIcon />
                </Button>
              </div>
              {comparison ? (
                <>
                  <dl>
                    <div>
                      <dt>Shared Viewport Coverage</dt>
                      <dd>≈{(viewportCoverage * 100).toFixed(1)}%</dd>
                    </div>
                    <div>
                      <dt>Wavelength Bounds</dt>
                      <dd>{comparison.wavelength_limits_um.join("–")} µm</dd>
                    </div>
                    <div>
                      <dt>Shared Brightness Scale</dt>
                      <dd>{comparison.brightness_scale.map((value) => value.toPrecision(5)).join("–")} MJy/sr</dd>
                    </div>
                    <div>
                      <dt>Accepted Patches</dt>
                      <dd>{comparison.registration.accepted.length}</dd>
                    </div>
                    <div>
                      <dt>Excluded Patches</dt>
                      <dd>{comparison.registration.rejected.length}</dd>
                    </div>
                    <div>
                      <dt>Maximum Residual</dt>
                      <dd>
                        {Math.max(...comparison.registration.accepted.map((patch) => patch.pixels)).toFixed(2)} native
                        pixels
                      </dd>
                    </div>
                  </dl>
                  {comparison.weeks.map((week, index) => (
                    <section key={week.start}>
                      <h3>
                        Week {index ? "B" : "A"}: {weekLabel(week.start)}
                      </h3>
                      <p>
                        {week.start} through {week.end} (exclusive).
                      </p>
                      <p>{week.input_count} contributing source revisions.</p>
                      <p>
                        Measured Wavelength: {week.wavelength_range_um.map((value) => value.toFixed(6)).join("–")} µm.
                      </p>
                      <p>Bandwidth: {week.bandwidth_range_um.map((value) => value.toFixed(6)).join("–")} µm.</p>
                      <details>
                        <summary>Exact Observation Times</summary>
                        <ul>
                          {week.observations.map((source) => (
                            <li key={`${source.source_id}/${source.processing_version}`}>
                              {source.observed_at}
                              <br />
                              {source.processing_version}
                              <br />
                              {source.source_id}
                            </li>
                          ))}
                        </ul>
                      </details>
                    </section>
                  ))}
                  <ul>
                    {comparison.warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="mt-4">Weekly imagery is being prepared. Bookmarks navigate the same full-sky map.</p>
              )}
              <p>Reference Background: DSS2 Color (DSS, STScI, CDS). It stays unchanged during comparisons.</p>
              <p className="mt-3">
                <a href="https://aladin.cds.unistra.fr/AladinLite/" target="_blank" rel="noreferrer">
                  Aladin Lite 3.8.2, CDS
                </a>{" "}
                · <a href="/licenses/aladin-LGPL-3.0.txt">LGPL 3.0</a> ·{" "}
                <a href="/licenses/aladin-GPL-3.0.txt">GPL Notice</a> ·{" "}
                <a href="https://github.com/cds-astro/aladin-lite/tree/v3.8.2" target="_blank" rel="noreferrer">
                  Library Source
                </a>
                .
              </p>
            </div>
          </ScrollArea>
        </aside>
      )}
      {mode === "spherex" && (
        <ButtonGroup className="map-timeline" aria-label="Weekly Timeline">
          {[0, 1].map((index) => (
            <Button
              key={index}
              variant="outline"
              className="aria-pressed:bg-muted"
              disabled={!ready}
              aria-pressed={selected === index}
              onClick={() => {
                setBlinking(false);
                setSelected(index);
              }}
            >
              {index ? "B" : "A"}: {comparison ? weekLabel(comparison.weeks[index].start) : "No Week"}
            </Button>
          ))}
          <Button
            variant="outline"
            size="icon"
            disabled={!ready}
            aria-label={blinking ? "Pause blink" : "Start blink"}
            aria-pressed={blinking}
            onClick={() => setBlinking(!blinking)}
          >
            {blinking ? <PauseIcon /> : <PlayIcon />}
          </Button>
        </ButtonGroup>
      )}

      <p id="map-instructions" className="sr-only">
        Drag or touch to pan across the sky. Scroll or pinch to zoom. Arrow keys pan and plus or minus zoom. Places move
        the camera without changing the weekly comparison. Only shared coverage blinks.
      </p>
    </main>
  );
}
