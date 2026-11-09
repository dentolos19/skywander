import type A from "aladin-lite";
import type { Aladin, Catalog, Overlay, Survey } from "aladin-lite";
import { Cause, DateTime, Effect, Exit } from "effect";
import {
  CrosshairIcon,
  Grid2X2Icon,
  InfoIcon,
  LayersIcon,
  MinusIcon,
  PlusIcon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react";
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";

import { AtlasLibrary } from "#/components/atlas-library";
import { AtlasMenu } from "#/components/atlas-menu";
import { AtlasObjectDetails } from "#/components/atlas-object-details";
import { AtlasRegionEvidence } from "#/components/atlas-region-evidence";
import { AtlasRegionDirectory, AtlasRegions, useAtlasRegionDirectory } from "#/components/atlas-regions";
import { Button } from "#/components/ui/button";
import { ButtonGroup } from "#/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu";
import { ScrollArea } from "#/components/ui/scroll-area";
import { Slider } from "#/components/ui/slider";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "#/components/ui/tooltip";
import { getJson, preload } from "#/lib/atlas/client";
import { CONSTELLATION_LINES } from "#/lib/atlas/constellations";
import { AtlasDataError } from "#/lib/atlas/errors";
import { labelAt, labelLayout } from "#/lib/atlas/label-layout";
import { ATLAS_LABELS, LABEL_LAYERS, labelObject } from "#/lib/atlas/labels";
import {
  type Camera,
  chooseSnapshot,
  coverageAt,
  INITIAL_CAMERA,
  LABEL_KINDS,
  MapCatalog,
  type MapSearch,
  MapSnapshot,
  parseMapSearch,
  PROJECTION_FOV,
  WAVELENGTHS,
  worldAt,
} from "#/lib/atlas/map";
import { type AtlasObject, identifyObject, resolveObject } from "#/lib/atlas/objects";
import { type CachedRegion, regionFootprint, type RegionRequest } from "#/lib/atlas/regions";
import { atlasSuggestions } from "#/lib/atlas/suggestions";

function dateLabel(start: string) {
  return new Date(start).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function AtlasMap({ initial }: { initial: MapSearch }) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<Aladin | null>(null);
  const library = useRef<typeof A | null>(null);
  const layers = useRef<Survey[]>([]);
  const layerNames = useRef<string[]>([]);
  const constellationLines = useRef<Overlay | null>(null);
  const regionOutline = useRef<Overlay | null>(null);
  const cachedOutlines = useRef<Overlay | null>(null);
  const cachedMarkers = useRef<Catalog | null>(null);
  const camera = useRef<Camera>(initial);
  const frame = useRef<MapSnapshot | null>(null);
  const coverageVisible = useRef(false);
  const coveragePixels = useRef(new Uint8Array());
  const initialFrequency = useRef(initial.freq);
  const choices = useRef({
    freq: initial.freq || WAVELENGTHS[0],
    region: initial.region,
    request: initial.request,
    snapshot: initial.snapshot,
    mode: initial.mode,
    labels: initial.labels,
    projection: initial.projection,
  });
  const labelCatalogs = useRef<{ id: MapSearch["labels"][number]; catalog: Catalog }[]>([]);
  const layoutLabels = useRef<(() => void) | null>(null);
  const [labels, setLabels] = useState(initial.labels);
  const [mode, setMode] = useState(initial.mode);
  const [projection, setProjection] = useState(initial.projection);
  const [catalog, setCatalog] = useState<MapCatalog>({ snapshots: [] });
  const [catalogRequest, setCatalogRequest] = useState<string>();
  const [freq, setFreq] = useState(initial.freq || WAVELENGTHS[0]);
  const [requestId, setRequestId] = useState(initial.request || undefined);
  const [regionCenter, setRegionCenter] = useState<[number, number] | null>(null);
  const [regionSize, setRegionSize] = useState(0.3);
  const [selectingRegion, setSelectingRegion] = useState(false);
  const [selectionVersion, setSelectionVersion] = useState(0);
  const [watchVersion, setWatchVersion] = useState(0);
  const selecting = useRef(false);
  const regionDirectory = useAtlasRegionDirectory(mode === "spherex");
  const cachedRegions = regionDirectory.regions;
  const [showCached, setShowCached] = useState(false);
  const regionGeneration = useRef<{ request?: string; generation?: string | null }>({ request: initial.request });
  const [snapshotId, setSnapshotId] = useState(initial.snapshot);
  const [snapshot, setSnapshot] = useState<MapSnapshot | null>(null);
  const [pendingSnapshot, setPendingSnapshot] = useState<string>();
  const [details, setDetails] = useState(false);
  const [grid, setGrid] = useState(false);
  const [ready, setReady] = useState(false);
  const [initialized, setInitialized] = useState(false);
  const [message, setMessage] = useState("Loading Atlas Map…");
  const [viewportCoverage, setViewportCoverage] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const reduced = useRef(false);
  const identifying = useRef(false);
  const objectCancel = useRef<(() => void) | null>(null);
  const objectMarker = useRef<Catalog | null>(null);
  const [pointer, setPointer] = useState(false);
  const [query, setQuery] = useState("");
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  const suggestionList = useRef<HTMLUListElement>(null);
  const suggestions = atlasSuggestions(query);
  const showSuggestions = suggestionsOpen && Boolean(query.trim());
  const [object, setObject] = useState<AtlasObject | null>(null);
  const [objectBusy, setObjectBusy] = useState(false);
  const [objectMessage, setObjectMessage] = useState("");

  const fly = useCallback((position: Camera) => {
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
  }, []);

  const clearObject = () => {
    objectCancel.current?.();
    objectMarker.current?.removeAll();
    identifying.current = false;
    setPointer(false);
    setObject(null);
    setObjectBusy(false);
    setObjectMessage("");
  };
  const lookupObject = useCallback(
    (lookup: Effect.Effect<AtlasObject | null, AtlasDataError>, move = false) => {
      objectCancel.current?.();
      objectMarker.current?.removeAll();
      identifying.current = false;
      setPointer(false);
      setObject(null);
      setObjectBusy(true);
      setObjectMessage(move ? "Searching the atlas…" : "Identifying the object…");
      objectCancel.current = Effect.runCallback(
        lookup.pipe(
          Effect.tap((found) =>
            Effect.sync(() => {
              setObjectBusy(false);
              setObject(found);
              setObjectMessage(found ? "" : "No known SIMBAD object was found near this position. Try zooming in.");
              if (found && found.type !== "Constellation" && library.current)
                objectMarker.current?.addSources([library.current.source(found.ra, found.dec, { name: found.name })]);
              if (found && move) {
                const [width, height] = map.current?.getSize() ?? [1, 1];
                fly({
                  ...found,
                  fov: found.fov
                    ? Math.min(180, found.fov * Math.max(1, width / Math.max(1, height)))
                    : Math.min(camera.current.fov, 3.6),
                });
              }
            }),
          ),
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.void
              : Effect.sync(() => {
                  setObjectBusy(false);
                  const error = Cause.squash(cause);
                  setObjectMessage(
                    error instanceof AtlasDataError ? error.message : "Object lookup failed. Please try again.",
                  );
                }),
          ),
        ),
      );
    },
    [fly],
  );
  const lookupPosition = useCallback(
    (ra: number, dec: number) => {
      const view = map.current;
      if (view)
        lookupObject(identifyObject(ra, dec, Math.min(1, (15 * view.getFov()[0]) / Math.max(...view.getSize()))));
    },
    [lookupObject],
  );
  const selectSuggestion = (found: AtlasObject) => {
    setQuery(found.name);
    setSuggestionsOpen(false);
    setActiveSuggestion(-1);
    setDetails(false);
    lookupObject(Effect.succeed(found), true);
  };
  useEffect(() => {
    if (showSuggestions && activeSuggestion >= 0)
      suggestionList.current?.children[activeSuggestion]?.scrollIntoView({ block: "nearest" });
  }, [showSuggestions, activeSuggestion]);

  const updateUrl = () => {
    const url = new URL(window.location.href);
    url.search = "";
    for (const [key, value] of Object.entries({ ...camera.current, ...choices.current })) {
      if (value !== undefined)
        url.searchParams.set(key, typeof value === "number" ? String(Number(value.toFixed(6))) : String(value));
    }
    window.history.replaceState(window.history.state, "", url);
  };
  const updateCoverage = () => {
    const view = map.current,
      coverage = frame.current?.coverage;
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
    choices.current.labels = labels;
    for (const layer of labelCatalogs.current) {
      if (labels.includes(layer.id)) layer.catalog.show();
      else layer.catalog.hide();
    }
    if (labels.includes("constellations")) constellationLines.current?.show();
    else constellationLines.current?.hide();
    layoutLabels.current?.();
    updateUrl();
  }, [labels, initialized]);

  useEffect(() => {
    let cancelled = false;
    const interactions = new AbortController();
    let movementTimer: ReturnType<typeof setTimeout>;
    const element = container.current;
    const resize = new ResizeObserver(() => {
      requestAnimationFrame(() => layoutLabels.current?.());
    });
    if (element) resize.observe(element);
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    reduced.current = preference.matches;
    const change = () => {
      reduced.current = preference.matches;
      if (preference.matches) {
        map.current?.stopAnimation();
      }
    };
    preference.addEventListener("change", change);
    const cancel = Effect.runCallback(
      Effect.gen(function* () {
        const { default: api } = yield* Effect.tryPromise(() => import("aladin-lite"));
        yield* Effect.tryPromise(() => api.init);
        if (cancelled || !element) return;
        library.current = api;
        const view = api.aladin(element, {
          target: `${camera.current.ra} ${camera.current.dec}`,
          fov: camera.current.fov,
          survey: "https://stpubdata.s3.us-east-1.amazonaws.com/mast/skybackgrounds/DSSColor",
          cooFrame: "ICRSd",
          projection: choices.current.projection,
          showZoomControl: false,
          showFullscreenControl: false,
          showLayersControl: false,
          showCooLocation: false,
          showSimbadPointerControl: false,
          showCooGridControl: false,
          showFrame: false,
          showFov: false,
          showProjectionControl: false,
          showReticle: false,
          showContextMenu: false,
          showStatusBar: false,
          mode: "dark",
        });
        map.current = view;
        constellationLines.current = api.graphicOverlay({
          name: "Constellation Lines",
          color: "#c4b5fd",
          lineWidth: 1,
        });
        view.addOverlay(constellationLines.current);
        regionOutline.current = api.graphicOverlay({ name: "Requested Region", color: "#fcd34d", lineWidth: 2 });
        cachedOutlines.current = api.graphicOverlay({ name: "Cached Regions", color: "#6ee7b7", lineWidth: 3 });
        view.addOverlay(regionOutline.current);
        view.addOverlay(cachedOutlines.current);
        cachedMarkers.current = api.catalog({
          name: "Cached Region Centers",
          color: "#6ee7b7",
          displayLabel: false,
          readOnly: true,
          shape: "circle",
          sourceSize: 8,
        });
        view.addCatalog(cachedMarkers.current);
        constellationLines.current.addFootprints(
          Object.values(CONSTELLATION_LINES)
            .flat()
            .map((points) => {
              const line = api.polyline(points, { opacity: 0.5 });
              // shortcut: Aladin 3.8.2 has no read-only overlay option; remove when upstream adds one.
              line.isInStroke = () => false;
              line.select = () => {};
              return line;
            }),
        );
        if (!choices.current.labels.includes("constellations")) constellationLines.current.hide();
        objectMarker.current = api.catalog({
          name: "Selected Object",
          color: "#a5d7ff",
          displayLabel: false,
          labelColumn: "name",
          labelColor: "#a5d7ff",
          readOnly: true,
          shape: "circle",
          sourceSize: 12,
        });
        view.addCatalog(objectMarker.current);
        const glyph = document.createElement("canvas");
        glyph.width = glyph.height = 1;
        const context = glyph.getContext("2d")!;
        let layout = labelLayout(view, choices.current.labels, measure);
        function measure(name: string, kind: MapSearch["labels"][number]) {
          context.font = kind === "constellations" ? "500 15px sans-serif" : "13px sans-serif";
          return context.measureText(name).width;
        }
        labelCatalogs.current = LABEL_LAYERS.map(({ id, name, color }) => {
          const catalog = api.catalog({
            name,
            color,
            displayLabel: true,
            labelColumn: "name",
            labelColor: color,
            labelFont: id === "constellations" ? "500 15px sans-serif" : "13px sans-serif",
            readOnly: true,
            shape: glyph,
            sourceSize: 6,
            filter: (source: { data: { id: number } }) => layout.visible[id].has(source.data.id),
          });
          catalog.addSources(
            ATLAS_LABELS[id].map(([name, ra, dec], index) => api.source(ra, dec, { id: index, name })),
          );
          view.addCatalog(catalog);
          if (!choices.current.labels.includes(id)) catalog.hide();
          return { id, catalog };
        });
        layoutLabels.current = () => {
          layout = labelLayout(view, choices.current.labels, measure);
          element.removeAttribute("data-label-hover");
          // shortcut: Aladin 3.8.2 redraw needs a cache glyph at least 4px wide; remove after its canvas-marker fix.
          for (const layer of labelCatalogs.current) layer.catalog.updateShape({ sourceSize: 6 });
        };
        view.on("click", ({ ra, dec, isDragging }) => {
          if (selecting.current && !isDragging) {
            if (Number.isFinite(ra) && Number.isFinite(dec)) {
              selecting.current = false;
              setSelectingRegion(false);
              setRegionCenter([((ra % 360) + 360) % 360, dec]);
              setSelectionVersion((value) => value + 1);
            }
            return;
          }
          if (!identifying.current || isDragging) return;
          lookupPosition(ra, dec);
        });
        let pressed: { id: number; x: number; y: number; selecting: boolean } | null = null;
        const point = (event: PointerEvent) => {
          const bounds = element.getBoundingClientRect();
          return [event.clientX - bounds.left, event.clientY - bounds.top] as const;
        };
        element.addEventListener(
          "pointerdown",
          (event) => {
            const [x, y] = point(event);
            pressed =
              event.isPrimary && event.button === 0
                ? { id: event.pointerId, x, y, selecting: selecting.current }
                : null;
          },
          { signal: interactions.signal },
        );
        element.addEventListener(
          "pointermove",
          (event) => {
            const [x, y] = point(event);
            if (pressed && Math.hypot(x - pressed.x, y - pressed.y) > 5) pressed = null;
            element.toggleAttribute(
              "data-label-hover",
              !identifying.current && !selecting.current && Boolean(labelAt(layout.targets, x, y)),
            );
          },
          { signal: interactions.signal },
        );
        element.addEventListener(
          "pointercancel",
          () => {
            pressed = null;
          },
          { signal: interactions.signal },
        );
        element.addEventListener(
          "pointerleave",
          () => {
            pressed = null;
            element.removeAttribute("data-label-hover");
          },
          { signal: interactions.signal },
        );
        element.addEventListener(
          "pointerup",
          (event) => {
            const [x, y] = point(event);
            const tap = pressed?.id === event.pointerId && Math.hypot(x - pressed.x, y - pressed.y) <= 5;
            const wasSelecting = pressed?.selecting;
            pressed = null;
            if (!tap || identifying.current || selecting.current || wasSelecting) return;
            const target = labelAt(layout.targets, x, y);
            if (!target) return;
            setSuggestionsOpen(false);
            setDetails(false);
            lookupObject(Effect.succeed(labelObject(target.kind, target.index)));
          },
          { signal: interactions.signal },
        );
        view.setFoVRange(0.01, PROJECTION_FOV[choices.current.projection]);
        const moved = () => {
          const [ra, dec] = view.getRaDec();
          camera.current = { ra, dec, fov: view.getFov()[0] };
          layoutLabels.current?.();
          clearTimeout(movementTimer);
          movementTimer = setTimeout(() => {
            updateUrl();
            updateCoverage();
          }, 100);
        };
        view.on("positionChanged", moved);
        view.on("zoomChanged", moved);
        setInitialized(true);
      }).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.sync(() => setMessage("The atlas map could not start. WebGL2 is required. Please try again.")),
        ),
      ),
    );
    return () => {
      cancelled = true;
      interactions.abort();
      objectCancel.current?.();
      cancel();
      clearTimeout(movementTimer);
      resize.disconnect();
      preference.removeEventListener("change", change);
      map.current = null;
      constellationLines.current = null;
      regionOutline.current = null;
      cachedOutlines.current = null;
      cachedMarkers.current = null;
      labelCatalogs.current = [];
      layoutLabels.current = null;
      element?.replaceChildren();
    };
    // Aladin owns one persistent camera for the lifetime of this component.
  }, [lookupObject, lookupPosition]);

  useEffect(() => {
    const api = library.current;
    if (!api || !regionOutline.current || !cachedOutlines.current) return;
    const line = (points: [number, number][]) => {
      const shape = api.polyline([...points, points[0]], { opacity: 0.9 });
      // shortcut: Aladin 3.8.2 has no read-only overlay option; remove when upstream adds one.
      shape.isInStroke = () => false;
      shape.select = () => {};
      return shape;
    };
    regionOutline.current.removeAll();
    cachedOutlines.current.removeAll();
    cachedMarkers.current?.removeAll();
    if (mode !== "spherex") return;
    if (regionCenter) regionOutline.current.addFootprints([line(regionFootprint(...regionCenter, regionSize))]);
    if (showCached) {
      cachedOutlines.current.addFootprints(
        cachedRegions
          .filter((region) => region.geometry.footprint.length >= 3)
          .map((region) => line(region.geometry.footprint)),
      );
      cachedMarkers.current?.addSources(
        cachedRegions.map((region) => api.source(region.geometry.ra, region.geometry.dec)),
      );
    }
  }, [initialized, regionCenter, regionSize, cachedRegions, showCached, mode]);

  useEffect(() => {
    if (mode === "explore" || !requestId) return;
    const cancel = Effect.runCallback(
      Effect.gen(function* () {
        const params = new URLSearchParams({ request: requestId });
        if (choices.current.snapshot) params.set("snapshot", choices.current.snapshot);
        const data = yield* getJson(
          MapCatalog,
          `/api/sky/map/catalog${params.size ? `?${params}` : ""}`,
          "SPHEREx imagery is temporarily unavailable. The reference background is still usable.",
        );
        setCatalog(data);
        setCatalogRequest(requestId);
        const requested = choices.current.snapshot;
        const chosen = chooseSnapshot(data, requested ? choices.current.freq : initialFrequency.current, requested);
        if (chosen) {
          setSnapshotId(chosen.id);
          setFreq(chosen.freq);
          choices.current = { ...choices.current, freq: chosen.freq, snapshot: chosen.id };
        } else if (!requested)
          setMessage("No atlas snapshot yet. Explore the reference background while coverage is being prepared.");
      }).pipe(Effect.catch((error) => Effect.sync(() => setMessage(error.message)))),
    );
    return () => cancel();
  }, [attempt, mode, requestId]);

  useEffect(() => {
    if (!initialized || !requestId || !snapshotId || mode === "explore") return;
    if (catalogRequest !== requestId || !catalog.snapshots.some((item) => item.id === snapshotId)) return;
    if (frame.current?.id === snapshotId && layers.current.length > 0) return;
    let disposed = false;
    // oxlint-disable-next-line react/set-state-in-effect -- Synchronize readiness with asynchronously replaced external image layers.
    setReady(false);
    setSnapshot(null);
    frame.current = null;
    layers.current.forEach((layer) => layer.setOpacity(0));
    setMessage("Loading SPHEREx Snapshot…");
    const cancel = Effect.runCallback(
      Effect.gen(function* () {
        const data = yield* getJson(
          MapSnapshot,
          `/api/sky/snapshots/${snapshotId}`,
          "SPHEREx imagery is temporarily unavailable. The reference background is still usable.",
        );
        const api = library.current,
          view = map.current;
        if (!api || !view) return;
        // Region layers load higher-resolution tiles as Aladin needs them.
        const resources = [
          "Norder3/Allsky.png",
          ...Object.entries(data.tiles).flatMap(([order, pixels]) =>
            order === "3"
              ? pixels.map((pixel) => `Norder${order}/Dir${Math.floor(pixel / 10000) * 10000}/Npix${pixel}.png`)
              : [],
          ),
        ];
        const queue = (data.layers ?? [data.layer]).flatMap((root) => resources.map((path) => `${root}/${path}`));
        yield* Effect.forEach(queue, preload, { concurrency: 6, discard: true });
        if (disposed) return;
        for (const name of layerNames.current) view.removeImageLayer(name);
        layerNames.current = [];
        const layerId = crypto.randomUUID();
        const names = (data.layers ?? [data.layer]).map((_, index) => `snapshot-${data.id}-${index}-${layerId}`);
        const images = yield* Effect.forEach(
          data.layers ?? [data.layer],
          (url, index) =>
            Effect.callback<Survey, AtlasDataError>((resume, signal) => {
              const image = api.imageHiPS(new URL(url, window.location.origin).href, {
                name: "SPHEREx Latest Available",
                imgFormat: "png",
                opacity: 0,
                successCallback: (survey: Survey) => {
                  survey.setOpacity(0);
                  if (disposed || signal.aborted) window.setTimeout(() => view.removeImageLayer(names[index]), 0);
                  resume(Effect.succeed(survey));
                },
                errorCallback: () => {
                  view.removeImageLayer(names[index]);
                  resume(
                    Effect.fail(
                      new AtlasDataError({
                        message: "A snapshot layer could not be loaded. Please try again.",
                        status: 503,
                      }),
                    ),
                  );
                },
              });
              view.setOverlayImageLayer(image, names[index]);
              return Effect.sync(() => view.removeImageLayer(names[index]));
            }).pipe(Effect.timeout("15 seconds")),
          { concurrency: "unbounded" },
        ).pipe(
          Effect.onExit((exit) =>
            Exit.isFailure(exit)
              ? Effect.sync(() => {
                  for (const name of names) view.removeImageLayer(name);
                })
              : Effect.void,
          ),
        );
        if (disposed) {
          for (const name of names) view.removeImageLayer(name);
          return;
        }
        layers.current = images;
        layerNames.current = names;
        frame.current = data;
        coveragePixels.current = Uint8Array.from(atob(data.coverage.mask), (char) => char.charCodeAt(0));
        choices.current = { ...choices.current, freq: data.freq, snapshot: data.id };
        setFreq(data.freq);
        setSnapshot(data);
        images[0].setOpacity(1);
        setReady(true);
        updateUrl();
      }).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.sync(() => {
                if (disposed) return;
                const error = Cause.squash(cause);
                setMessage(
                  error instanceof AtlasDataError
                    ? error.message
                    : "A snapshot layer could not be loaded. Please try again.",
                );
                setReady(false);
              }),
        ),
      ),
    );
    return () => {
      disposed = true;
      cancel();
    };
  }, [snapshotId, initialized, attempt, mode, requestId, catalogRequest, catalog]);

  useEffect(() => {
    coverageVisible.current = details && mode === "spherex" && ready;
    updateCoverage();
  }, [details, mode, ready]);

  useEffect(() => {
    layers.current.forEach((layer) => layer.setOpacity(mode === "spherex" && requestId && ready ? 1 : 0));
  }, [ready, mode, requestId]);
  const applyProjection = (value: MapSearch["projection"], fov: number) => {
    const bounded = Math.min(fov, PROJECTION_FOV[value]);
    choices.current.projection = value;
    setProjection(value);
    const view = map.current;
    if (view) {
      view.stopAnimation();
      view.setFoVRange(0.01, PROJECTION_FOV[value]);
      view.setProjection(value);
      view.setFoV(bounded);
    }
    camera.current = { ...camera.current, fov: bounded };
    layoutLabels.current?.();
    updateUrl();
    updateCoverage();
  };

  useEffect(() => {
    const restore = () => {
      const search = parseMapSearch(Object.fromEntries(new URL(window.location.href).searchParams));
      if (search.request !== choices.current.request || search.snapshot !== choices.current.snapshot) {
        setReady(false);
        setSnapshot(null);
        frame.current = null;
      }
      choices.current = {
        freq: search.freq || WAVELENGTHS[0],
        region: search.region,
        request: search.request,
        snapshot: search.snapshot,
        mode: search.mode,
        labels: search.labels,
        projection: search.projection,
      };
      setLabels(search.labels);
      if (search.mode === "explore") {
        selecting.current = false;
        setSelectingRegion(false);
        setSelectionVersion(0);
        setWatchVersion(0);
        setRegionCenter(null);
        setShowCached(false);
      }
      setMode(search.mode);
      setDetails(false);
      camera.current = search;
      map.current?.gotoRaDec(search.ra, search.dec);
      applyProjection(search.projection, search.fov);
      setFreq(search.freq || WAVELENGTHS[0]);
      setRequestId(search.request || undefined);
      setSnapshotId(search.snapshot);
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  });

  const switchMode = (value: MapSearch["mode"]) => {
    if (value === "explore") {
      selecting.current = false;
      setSelectingRegion(false);
      setSelectionVersion(0);
      setWatchVersion(0);
      setRegionCenter(null);
      setShowCached(false);
    }
    choices.current.mode = value;
    setMode(value);
    setDetails(false);
  };
  const switchProjection = (value: MapSearch["projection"]) => {
    if (value === choices.current.projection) return;
    const fov = camera.current.fov;
    applyProjection(value, fov >= PROJECTION_FOV[choices.current.projection] ? PROJECTION_FOV[value] : fov);
  };
  const zoom = (factor: number) =>
    map.current?.setFoV(
      Math.max(0.01, Math.min(PROJECTION_FOV[choices.current.projection], camera.current.fov * factor)),
    );
  const previewRegion = useCallback((center: [number, number], size: number) => {
    setRegionCenter(center);
    setRegionSize(size);
  }, []);
  const openRegion = (value: RegionRequest | CachedRegion, activate = true) => {
    const id = "request_id" in value ? value.request_id : value.id;
    const region = "region_id" in value ? value.region_id : value.id;
    const newest = [...value.snapshots].sort((a, b) => b.cutoff_at.localeCompare(a.cutoff_at))[0];
    const sameRequest = choices.current.request === id;
    choices.current = {
      ...choices.current,
      request: id,
      region,
      mode: activate ? "spherex" : choices.current.mode,
      freq: value.parameters.freq,
      snapshot: newest?.id,
    };
    regionGeneration.current = {
      request: id,
      generation: "published_generation_id" in value ? value.published_generation_id : undefined,
    };
    setRequestId(id);
    if (activate) setMode("spherex");
    setFreq(value.parameters.freq);
    setSnapshotId(newest?.id);
    setPendingSnapshot(undefined);
    setReady(false);
    setSnapshot(null);
    frame.current = null;
    layers.current.forEach((layer) => layer.setOpacity(0));
    setMessage(newest ? "Loading SPHEREx Snapshot…" : "The selected region has no published imagery yet.");
    if (activate) {
      const { ra, dec, size_deg } = value.parameters;
      setRegionCenter("geometry" in value ? null : [ra, dec]);
      setRegionSize(size_deg);
      fly({ ra, dec, fov: Math.max(0.1, size_deg * 2) });
    }
    if (sameRequest) setAttempt((current) => current + 1);
    updateUrl();
  };
  const updateRegion = (value: RegionRequest) => {
    if (value.id !== choices.current.request) return;
    const previous = regionGeneration.current;
    const changed =
      previous.request === value.id &&
      previous.generation !== undefined &&
      previous.generation !== value.published_generation_id;
    regionGeneration.current = { request: value.id, generation: value.published_generation_id };
    if ((changed || !choices.current.snapshot) && value.snapshots.length) {
      const newest = [...value.snapshots].sort((a, b) => b.cutoff_at.localeCompare(a.cutoff_at))[0];
      choices.current.snapshot = newest.id;
      setSnapshotId(newest.id);
      setAttempt((current) => current + 1);
      updateUrl();
    }
  };
  const keys = (event: KeyboardEvent) => {
    const view = map.current;
    if (!view) return;
    if (event.key === "Escape") {
      selecting.current = false;
      setSelectingRegion(false);
      clearObject();
      return;
    }
    if (selecting.current && event.key === "Enter") {
      event.preventDefault();
      selecting.current = false;
      setSelectingRegion(false);
      setRegionCenter(view.getRaDec());
      setSelectionVersion((value) => value + 1);
      return;
    }
    if (identifying.current && event.key === "Enter") {
      event.preventDefault();
      lookupPosition(...view.getRaDec());
      return;
    }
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
  const timeline = (requestId && catalogRequest === requestId ? catalog.snapshots : [])
    .filter((row) => row.freq === freq)
    .sort((a, b) => a.cutoff_at.localeCompare(b.cutoff_at));
  const index = Math.max(
    0,
    timeline.findIndex(
      (row) =>
        row.id === (pendingSnapshot || snapshotId) ||
        (!pendingSnapshot &&
          snapshot &&
          DateTime.toEpochMillis(DateTime.makeUnsafe(row.cutoff_at)) ===
            DateTime.toEpochMillis(DateTime.makeUnsafe(snapshot.cutoff_at))),
    ),
  );
  return (
    <main
      className="dark atlas-map relative h-svh overflow-hidden bg-[#030816] text-foreground"
      data-analysis={mode === "spherex" || undefined}
    >
      <h1 className="sr-only">Space Tekong Atlas Map</h1>
      <div
        ref={container}
        className="absolute inset-0"
        data-identifying={pointer || selectingRegion || undefined}
        role="region"
        aria-label="Navigable atlas map"
        aria-describedby="map-instructions"
        tabIndex={0}
        onKeyDown={keys}
      />
      <header className="atlas-toolbar absolute inset-x-4 top-4 z-30 grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2">
        <AtlasMenu
          mode={mode}
          onModeChange={switchMode}
          projection={projection}
          onProjectionChange={initialized ? switchProjection : undefined}
        />
        <form
          role="search"
          aria-label="Object Search"
          aria-busy={objectBusy}
          className="atlas-search relative w-full max-w-80 min-w-0"
          onSubmit={(event) => {
            event.preventDefault();
            if (!query.trim() || !library.current) return;
            if (showSuggestions && suggestions[activeSuggestion]) {
              selectSuggestion(suggestions[activeSuggestion]);
              return;
            }
            if (objectBusy) return;
            setSuggestionsOpen(false);
            setDetails(false);
            lookupObject(resolveObject(library.current, query.trim()), true);
          }}
        >
          <label htmlFor="object-search" className="sr-only">
            Search for a Star, Galaxy, Celestial Object, or Constellation
          </label>
          <input
            id="object-search"
            type="search"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={showSuggestions}
            aria-controls={showSuggestions ? "atlas-suggestions" : undefined}
            aria-activedescendant={
              showSuggestions && suggestions[activeSuggestion] ? `atlas-suggestion-${activeSuggestion}` : undefined
            }
            placeholder="Search the Atlas…"
            autoComplete="off"
            enterKeyHint="search"
            maxLength={200}
            required
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSuggestionsOpen(true);
              setActiveSuggestion(-1);
            }}
            onFocus={() => setSuggestionsOpen(true)}
            onBlur={() => setSuggestionsOpen(false)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if ((event.key === "ArrowDown" || event.key === "ArrowUp") && suggestions.length) {
                event.preventDefault();
                setSuggestionsOpen(true);
                setActiveSuggestion((current) =>
                  !showSuggestions || current < 0
                    ? event.key === "ArrowDown"
                      ? 0
                      : suggestions.length - 1
                    : (current + (event.key === "ArrowDown" ? 1 : -1) + suggestions.length) % suggestions.length,
                );
              } else if (event.key === "Escape") {
                event.preventDefault();
                if (showSuggestions) {
                  setSuggestionsOpen(false);
                  setActiveSuggestion(-1);
                } else clearObject();
              }
            }}
            aria-describedby="object-instructions"
            disabled={!initialized}
            className="h-8 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50 sm:text-sm"
          />
          {showSuggestions && (
            <div className="absolute inset-x-0 top-full z-20 mt-2 overflow-hidden rounded-lg border bg-background shadow-lg">
              <ul
                id="atlas-suggestions"
                ref={suggestionList}
                role="listbox"
                aria-label="Atlas Search Suggestions"
                className="max-h-[min(50svh,20rem)] overflow-y-auto overscroll-contain p-1"
              >
                {suggestions.map((found, index) => (
                  <li
                    key={`${found.name}-${found.ra}`}
                    id={`atlas-suggestion-${index}`}
                    role="option"
                    aria-selected={activeSuggestion === index}
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={() => selectSuggestion(found)}
                    className="cursor-pointer rounded-md px-3 py-2 text-sm hover:bg-muted aria-selected:bg-muted"
                  >
                    <span className="block break-words">{found.name}</span>
                    <span className="block text-xs text-muted-foreground">{found.type}</span>
                  </li>
                ))}
              </ul>
              {!suggestions.length && (
                <p role="status" className="p-3 text-xs text-muted-foreground">
                  No catalog suggestions. Press Enter to search by name.
                </p>
              )}
            </div>
          )}
        </form>
        <TooltipProvider>
          <div className="atlas-actions flex gap-2">
            <ButtonGroup aria-label="Display Controls">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label="Identify Object"
                    aria-pressed={pointer}
                    className="aria-pressed:bg-muted"
                    disabled={!initialized || objectBusy}
                    onClick={() => {
                      selecting.current = false;
                      setSelectingRegion(false);
                      identifying.current = !pointer;
                      setPointer(!pointer);
                      setObjectMessage("");
                      if (!pointer) {
                        setDetails(false);
                        container.current?.focus({ preventScroll: true });
                      }
                    }}
                  >
                    <CrosshairIcon />
                  </Button>
                </TooltipTrigger>
                <TooltipContent className="dark" side="bottom">
                  Identify Object
                </TooltipContent>
              </Tooltip>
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
                      aria-label="Snapshot details"
                      aria-expanded={details}
                      onClick={() => setDetails((value) => !value)}
                    >
                      <InfoIcon />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent className="dark" side="bottom" sideOffset={8}>
                    {details ? "Hide snapshot details" : "Show snapshot details"}
                  </TooltipContent>
                </Tooltip>
              )}
            </ButtonGroup>
          </div>
        </TooltipProvider>
      </header>
      <ButtonGroup
        className="absolute bottom-4 left-4 z-10 max-[400px]:[&_svg]:hidden max-[400px]:[&>button]:px-1.5"
        aria-label="Layer Controls"
      >
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" disabled={!initialized}>
              <LayersIcon />
              Layers
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="dark w-56" align="start" side="top" sideOffset={8}>
            <DropdownMenuLabel>Map Labels</DropdownMenuLabel>
            <DropdownMenuCheckboxItem
              checked={labels.length === LABEL_KINDS.length ? true : labels.length ? "indeterminate" : false}
              onCheckedChange={(checked) => setLabels(checked ? [...LABEL_KINDS] : [])}
              onSelect={(event) => event.preventDefault()}
            >
              Show Labels
            </DropdownMenuCheckboxItem>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              {LABEL_LAYERS.map(({ id, name, color }) => (
                <DropdownMenuCheckboxItem
                  key={id}
                  checked={labels.includes(id)}
                  onCheckedChange={(checked) =>
                    setLabels((current) =>
                      LABEL_KINDS.filter((kind) => (kind === id ? checked : current.includes(kind))),
                    )
                  }
                  onSelect={(event) => event.preventDefault()}
                >
                  <span aria-hidden="true" className="size-2 rounded-full" style={{ backgroundColor: color }} />
                  {name}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuGroup>
            {mode === "spherex" && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>SPHEREx</DropdownMenuLabel>
                <DropdownMenuCheckboxItem
                  checked={showCached}
                  onCheckedChange={(checked) => setShowCached(checked === true)}
                  onSelect={(event) => event.preventDefault()}
                >
                  Cached Regions
                </DropdownMenuCheckboxItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {mode === "explore" && <AtlasLibrary initialized={initialized} onSelect={selectSuggestion} />}
        {mode === "spherex" && (
          <AtlasRegions
            initialized={initialized}
            requestId={requestId}
            center={regionCenter}
            size={regionSize}
            selecting={selectingRegion}
            selectionVersion={selectionVersion}
            watchVersion={watchVersion}
            directory={regionDirectory}
            onPreview={previewRegion}
            onSelectMap={() => {
              clearObject();
              selecting.current = true;
              setSelectingRegion(true);
              container.current?.focus({ preventScroll: true });
            }}
            onCancelSelect={() => {
              selecting.current = false;
              setSelectingRegion(false);
              container.current?.focus({ preventScroll: true });
            }}
            onOpen={openRegion}
            onDetached={(value, previousRequest) => {
              if ((choices.current.request || undefined) === previousRequest) openRegion(value, false);
            }}
            onUpdate={updateRegion}
          />
        )}
        {mode === "spherex" && !selectingRegion && (
          <AtlasRegionDirectory
            initialized={initialized}
            directory={regionDirectory}
            onOpen={(value) => {
              selecting.current = false;
              setSelectingRegion(false);
              openRegion(value);
              if ("region_id" in value) {
                setWatchVersion((current) => current + 1);
              }
            }}
          />
        )}
      </ButtonGroup>
      <TooltipProvider>
        <ButtonGroup className="absolute right-4 bottom-4 z-10" aria-label="Zoom Controls">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                aria-label="Reset view"
                onClick={() => fly({ ...INITIAL_CAMERA, fov: PROJECTION_FOV[choices.current.projection] })}
              >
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
      </TooltipProvider>
      <section
        className="map-objects"
        data-analysis={mode === "spherex" || undefined}
        hidden={!pointer && !objectMessage && (!object || (details && mode === "spherex"))}
        aria-label="Find Celestial Objects"
        data-details={(details && mode === "spherex") || undefined}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            clearObject();
            container.current?.focus({ preventScroll: true });
          }
        }}
      >
        <ScrollArea className="max-h-[inherit]" type="always">
          <p id="object-instructions" className={pointer ? "px-5 py-4 text-sm" : "sr-only"}>
            {pointer
              ? "Click an object, or press Enter to identify the center. Escape cancels."
              : "Select a map label or search suggestion to see its details."}
          </p>
          {objectMessage && (
            <p role="status" aria-live="polite" className="px-5 py-4 text-sm">
              {objectMessage}
            </p>
          )}
          {object && (!details || mode !== "spherex") && (
            <AtlasObjectDetails
              key={`${object.name}-${object.ra}-${object.dec}`}
              object={object}
              onClose={() => {
                clearObject();
                container.current?.focus({ preventScroll: true });
              }}
            />
          )}
        </ScrollArea>
      </section>
      <p role="status" className="sr-only">
        {object ? `${object.name} details opened.` : ""}
      </p>
      {(!initialized || (mode === "spherex" && requestId && !ready && Boolean(snapshotId))) && (
        <div className="map-status" role="status">
          <InfoIcon aria-hidden="true" className="size-4" />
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
        <aside className="atlas-details" aria-label="Snapshot Evidence">
          <ScrollArea className="h-full" type="always">
            <div className="atlas-details-content p-5">
              <div className="atlas-details-heading">
                <h2>Atlas Snapshot Details</h2>
                <Button variant="ghost" size="icon-sm" aria-label="Close details" onClick={() => setDetails(false)}>
                  <XIcon />
                </Button>
              </div>
              {snapshot ? (
                <>
                  <dl>
                    <div>
                      <dt>Viewport Coverage</dt>
                      <dd>≈{(viewportCoverage * 100).toFixed(1)}%</dd>
                    </div>
                    <div>
                      <dt>Wavelength Bounds</dt>
                      <dd>{snapshot.wavelength_limits_um.join("–")} µm</dd>
                    </div>
                    <div>
                      <dt>Brightness Scale</dt>
                      <dd>{snapshot.brightness_scale.map((value) => value.toPrecision(5)).join("–")} MJy/sr</dd>
                    </div>
                  </dl>
                  <section>
                    <h3>Latest Available Through {dateLabel(snapshot.cutoff_at)}</h3>
                    <p>
                      {snapshot.first_observed_at} through {snapshot.cutoff_at}.
                    </p>
                    <p>{snapshot.input_count} source revisions, newest valid image at each pixel.</p>
                    <p>
                      Measured Wavelength: {snapshot.wavelength_range_um.map((value) => value.toFixed(6)).join("–")} µm.
                    </p>
                    <p>Bandwidth: {snapshot.bandwidth_range_um.map((value) => value.toFixed(6)).join("–")} µm.</p>
                    <details>
                      <summary>Exact Observation Times</summary>
                      <ul>
                        {snapshot.observations.map((source) => (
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
                  <ul>
                    {snapshot.warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                  {requestId && (
                    <AtlasRegionEvidence
                      key={`${requestId}/${snapshot.id}`}
                      requestId={requestId}
                      snapshotId={snapshot.id}
                    />
                  )}
                </>
              ) : (
                <p className="mt-4">Load a SPHEREx region or select a cached region to see its evidence.</p>
              )}
              <p>Reference Background: DSS2 Color (DSS, STScI, CDS). It shows where SPHEREx has no valid coverage.</p>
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
      {mode === "spherex" && timeline.length > 0 && (
        <section
          className="map-timeline flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-3 rounded-xl border border-input bg-background p-4"
          aria-label="SPHEREx Timeline"
        >
          <label id="timeline-label">As of {dateLabel(timeline[index].cutoff_at)}</label>
          <Slider
            aria-label="Observation date"
            aria-valuetext={dateLabel(timeline[index].cutoff_at)}
            min={0}
            max={Math.max(1, timeline.length - 1)}
            step={1}
            value={[index]}
            disabled={timeline.length < 2}
            onValueChange={([value]) => setPendingSnapshot(timeline[value]?.id)}
            onValueCommit={([value]) => {
              setPendingSnapshot(undefined);
              if (timeline[value]) {
                choices.current.snapshot = timeline[value].id;
                setSnapshotId(timeline[value].id);
                updateUrl();
              }
            }}
          />
          <p className="text-xs text-muted-foreground">Newest available image per pixel up to this date.</p>
        </section>
      )}

      <p id="map-instructions" className="sr-only">
        Drag or touch to pan across the atlas. Scroll or pinch to zoom. Arrow keys pan and plus or minus zoom.
        {mode === "spherex" &&
          " Analysis loads a SPHEREx region. Regions shows active requests and cached results. The Cached Regions layer highlights published fields."}{" "}
        Search by object name or constellation name or abbreviation. Identify Object looks up a clicked position through
        SIMBAD. Escape cancels identification and closes object details. Click or tap a visible label to open its
        details without moving the camera. Layers controls star, galaxy, celestial object, and constellation names. The
        Constellations option also shows lines connecting the stars.
        {mode === "explore" && " Library browses known objects by category with image previews."}
        {mode === "spherex" &&
          timeline.length > 0 &&
          " Use the timeline slider to view the newest available imagery up to a date."}
      </p>
    </main>
  );
}
