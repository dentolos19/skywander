import type A from "aladin-lite";
import type { Aladin, Catalog, Overlay, Survey } from "aladin-lite";
import { Cause, DateTime, Effect, Exit } from "effect";
import {
  ChevronDownIcon,
  CrosshairIcon,
  Grid2X2Icon,
  InfoIcon,
  LayersIcon,
  LocateFixedIcon,
  MinusIcon,
  OrbitIcon,
  PlusIcon,
  RotateCcwIcon,
  SlidersHorizontalIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { AtlasMenu } from "#/components/atlas-menu";
import { AtlasObjectDetails } from "#/components/atlas-object-details";
import { Button } from "#/components/ui/button";
import { ButtonGroup } from "#/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldTitle } from "#/components/ui/field";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "#/components/ui/popover";
import { ScrollArea } from "#/components/ui/scroll-area";
import { Slider } from "#/components/ui/slider";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "#/components/ui/tooltip";
import { getJson, preload } from "#/lib/atlas/client";
import { CONSTELLATION_LINES } from "#/lib/atlas/constellations";
import { AtlasDataError } from "#/lib/atlas/errors";
import { labelAt, labelLayout } from "#/lib/atlas/label-layout";
import { labelObject, LABEL_LAYERS, ATLAS_LABELS } from "#/lib/atlas/labels";
import {
  BOOKMARKS,
  WAVELENGTHS,
  INITIAL_CAMERA,
  LABEL_KINDS,
  chooseSnapshot,
  coverageAt,
  worldAt,
  parseMapSearch,
  type Camera,
  MapCatalog,
  MapSnapshot,
  type MapSearch,
} from "#/lib/atlas/map";
import { identifyObject, resolveObject, type AtlasObject } from "#/lib/atlas/objects";
import { atlasSuggestions } from "#/lib/atlas/suggestions";
import { pixelToWorld, Track, trackPaths, trackQuery } from "#/lib/atlas/track";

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
  const trackLines = useRef<Overlay | null>(null);
  const trackMarkers = useRef<Catalog | null>(null);
  const camera = useRef<Camera>(initial);
  const frame = useRef<MapSnapshot | null>(null);
  const coverageVisible = useRef(false);
  const coveragePixels = useRef(new Uint8Array());
  const initialFrequency = useRef(initial.freq);
  const choices = useRef({
    freq: initial.freq || WAVELENGTHS[0],
    snapshot: initial.snapshot,
    mode: initial.mode,
    labels: initial.labels,
  });
  const labelCatalogs = useRef<{ id: MapSearch["labels"][number]; catalog: Catalog }[]>([]);
  const layoutLabels = useRef<(() => void) | null>(null);
  const [labels, setLabels] = useState(initial.labels);
  const [mode, setMode] = useState(initial.mode);
  const [catalog, setCatalog] = useState<MapCatalog>({
    bookmarks: BOOKMARKS,
    wavelengths: WAVELENGTHS,
    comparisons: [],
    snapshots: [],
    tracks: [],
  });
  const [freq, setFreq] = useState(initial.freq || WAVELENGTHS[0]);
  const [snapshotId, setSnapshotId] = useState(initial.snapshot);
  const [snapshot, setSnapshot] = useState<MapSnapshot | null>(null);
  const [bookmark, setBookmark] = useState(BOOKMARKS[0].id);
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

  function fly(position: Camera) {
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
  }

  const clearObject = () => {
    objectCancel.current?.();
    objectMarker.current?.removeAll();
    identifying.current = false;
    setPointer(false);
    setObject(null);
    setObjectBusy(false);
    setObjectMessage("");
  };
  const lookupObject = (lookup: Effect.Effect<AtlasObject | null, AtlasDataError>, move = false) => {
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
                  : Math.min(camera.current.fov, INITIAL_CAMERA.fov),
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
  };
  const lookupPosition = (ra: number, dec: number) => {
    const view = map.current;
    if (view) lookupObject(identifyObject(ra, dec, Math.min(1, (15 * view.getFov()[0]) / Math.max(...view.getSize()))));
  };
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
          survey: "P/DSS2/color",
          cooFrame: "ICRSd",
          projection: "SIN",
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
          if (!identifying.current || isDragging) return;
          lookupPosition(ra, dec);
        });
        let pressed: { id: number; x: number; y: number } | null = null;
        const point = (event: PointerEvent) => {
          const bounds = element.getBoundingClientRect();
          return [event.clientX - bounds.left, event.clientY - bounds.top] as const;
        };
        element.addEventListener(
          "pointerdown",
          (event) => {
            const [x, y] = point(event);
            pressed = event.isPrimary && event.button === 0 ? { id: event.pointerId, x, y } : null;
          },
          { signal: interactions.signal },
        );
        element.addEventListener(
          "pointermove",
          (event) => {
            const [x, y] = point(event);
            if (pressed && Math.hypot(x - pressed.x, y - pressed.y) > 5) pressed = null;
            element.toggleAttribute("data-label-hover", !identifying.current && Boolean(labelAt(layout.targets, x, y)));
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
            pressed = null;
            if (!tap || identifying.current) return;
            const target = labelAt(layout.targets, x, y);
            if (!target) return;
            setSuggestionsOpen(false);
            setDetails(false);
            lookupObject(Effect.succeed(labelObject(target.kind, target.index)));
          },
          { signal: interactions.signal },
        );
        view.setFoVRange(0.01, 180);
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
      labelCatalogs.current = [];
      layoutLabels.current = null;
      element?.replaceChildren();
    };
    // Aladin owns one persistent camera for the lifetime of this component.
  }, []);

  useEffect(() => {
    if (mode === "explore") return;
    const cancel = Effect.runCallback(
      Effect.gen(function* () {
        const data = yield* getJson(
          MapCatalog,
          "/api/sky/map/catalog",
          "SPHEREx imagery is temporarily unavailable. The reference background is still usable.",
        );
        setCatalog(data);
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
  }, [attempt, mode]);

  useEffect(() => {
    if (!initialized || !snapshotId || mode === "explore") return;
    if (frame.current?.id === snapshotId && layers.current.length === 1) return;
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
        // The bounded northern atlas is preloaded once; camera changes reuse immutable browser-cached tiles.
        const resources = [
          "Norder3/Allsky.png",
          ...Object.entries(data.tiles).flatMap(([order, pixels]) =>
            pixels.map((pixel) => `Norder${order}/Dir${Math.floor(pixel / 10000) * 10000}/Npix${pixel}.png`),
          ),
        ];
        const queue = [data.layer].flatMap((root) => resources.map((path) => `${root}/${path}`));
        yield* Effect.forEach(queue, preload, { concurrency: 6, discard: true });
        if (disposed) return;
        for (const name of layerNames.current) view.removeImageLayer(name);
        layerNames.current = [];
        const layerId = crypto.randomUUID();
        const names = [data.layer].map((_, index) => `snapshot-${data.id}-${index}-${layerId}`);
        const images = yield* Effect.forEach(
          [data.layer],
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
  }, [snapshotId, initialized, attempt, mode]);

  useEffect(() => {
    coverageVisible.current = details && mode === "spherex" && ready;
    updateCoverage();
  }, [details, mode, ready]);

  useEffect(() => {
    layers.current.forEach((layer) => layer.setOpacity(mode === "spherex" && ready ? 1 : 0));
  }, [ready, mode]);

  // Moving-object regions and their predicted paths are places on the map in SPHEREx Analysis.
  useEffect(() => {
    const view = map.current,
      api = library.current;
    if (!initialized || !view || !api) return;
    if (mode !== "spherex" || !catalog.tracks.length) {
      trackLines.current?.hide();
      trackMarkers.current?.hide();
      return;
    }
    const cancel = Effect.runCallback(
      Effect.forEach(
        catalog.tracks,
        (entry) => getJson(Track, `/api/sky/track?${trackQuery(entry)}`, "Moving-object tracks are unavailable."),
        { concurrency: 2 },
      ).pipe(
        Effect.tap((tracks) =>
          Effect.sync(() => {
            if (!trackLines.current) {
              trackLines.current = api.graphicOverlay({ name: "Moving Objects", color: "#fbbf24", lineWidth: 2 });
              view.addOverlay(trackLines.current);
            }
            if (!trackMarkers.current) {
              trackMarkers.current = api.catalog({
                name: "Moving-Object Tracks",
                color: "#fbbf24",
                displayLabel: true,
                labelColumn: "name",
                labelColor: "#fde68a",
                labelFont: "13px sans-serif",
                shape: "circle",
                sourceSize: 14,
                onClick: (source: { data: { href: string } }) => {
                  if (!identifying.current) window.location.assign(source.data.href);
                },
              });
              view.addCatalog(trackMarkers.current);
            }
            const readOnly = <T extends { isInStroke(): boolean; select(): void }>(shape: T) => {
              // shortcut: Aladin 3.8.2 has no read-only overlay option; remove when upstream adds one.
              shape.isInStroke = () => false;
              shape.select = () => {};
              return shape;
            };
            trackLines.current.removeAll();
            trackMarkers.current.removeAll();
            for (const track of tracks) {
              const { width, height } = track.image;
              const corners = [
                [-0.5, -0.5],
                [width - 0.5, -0.5],
                [width - 0.5, height - 0.5],
                [-0.5, height - 0.5],
              ].map(([x, y]) => {
                const corner = pixelToWorld(track.image, x, y);
                return [corner.ra, corner.dec] as [number, number];
              });
              const paths = trackPaths(track.frames).filter((path) => path.points.length > 1);
              trackLines.current.addFootprints([
                readOnly(api.polygon(corners, { color: "#7dd3fc", lineWidth: 1, opacity: 0.6 })),
                ...paths.map((path, index) =>
                  readOnly(
                    api.polyline(
                      path.points.map((point) => [point.ra, point.dec]),
                      { color: index ? "#7dd3fc" : "#fbbf24", lineWidth: index ? 1 : 2, opacity: 0.9 },
                    ),
                  ),
                ),
              ]);
              const end = paths[0]?.points.at(-1) ?? track.region;
              trackMarkers.current.addSources([
                api.source(end.ra, end.dec, {
                  name: `${track.region.name} · ${track.frames.length} exposures`,
                  href: `/track?${trackQuery({ region: track.region.id ?? "", freq: track.freq, grid: track.grid })}`,
                }),
              ]);
            }
            trackLines.current.show();
            trackMarkers.current.show();
          }),
        ),
        // The reference map stays usable without track overlays.
        Effect.catch(() => Effect.void),
      ),
    );
    return () => cancel();
  }, [mode, initialized, catalog.tracks]);
  useEffect(() => {
    const restore = () => {
      const search = parseMapSearch(Object.fromEntries(new URL(window.location.href).searchParams));
      choices.current = {
        freq: search.freq || WAVELENGTHS[0],
        snapshot: search.snapshot,
        mode: search.mode,
        labels: search.labels,
      };
      setLabels(search.labels);
      setMode(search.mode);
      setDetails(false);
      camera.current = search;
      map.current?.gotoRaDec(search.ra, search.dec);
      map.current?.setFoV(search.fov);
      setFreq(search.freq || WAVELENGTHS[0]);
      setSnapshotId(search.snapshot);
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);

  const switchMode = (value: MapSearch["mode"]) => {
    setMode(value);
    setDetails(false);
  };
  const zoom = (factor: number) => map.current?.setFoV(Math.max(0.01, Math.min(180, camera.current.fov * factor)));
  const keys = (event: KeyboardEvent) => {
    const view = map.current;
    if (!view) return;
    if (event.key === "Escape") {
      clearObject();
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
  const pickWavelength = (value: string) => {
    setPendingSnapshot(undefined);
    setFreq(value);
    const next = chooseSnapshot(catalog, value, undefined, snapshot?.cutoff_at);
    setSnapshotId(next?.id);
    choices.current = { ...choices.current, freq: value, snapshot: next?.id };
    if (!next) {
      setReady(false);
      setSnapshot(null);
      frame.current = null;
      layers.current.forEach((layer) => layer.setOpacity(0));
      setViewportCoverage(0);
      setMessage("No atlas snapshot for this wavelength. The reference background remains available.");
    }
    updateUrl();
  };
  const timeline = catalog.snapshots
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
  const menu = (
    heading: string,
    label: string,
    items: { id: string; name: string; action: () => void }[],
    disabled = false,
  ) => (
    <Field data-disabled={disabled}>
      <FieldLabel htmlFor={`analysis-${heading}`}>{heading}</FieldLabel>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button id={`analysis-${heading}`} variant="outline" className="w-full justify-between" disabled={disabled}>
            <span className="truncate">{label}</span>
            <ChevronDownIcon data-icon="inline-end" />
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
    </Field>
  );
  return (
    <main className="dark atlas-map text-foreground relative h-svh overflow-hidden bg-[#030816]">
      <h1 className="sr-only">Space Tekong Atlas Map</h1>
      <div
        ref={container}
        className="absolute inset-0"
        data-identifying={pointer || undefined}
        role="region"
        aria-label="Navigable atlas map"
        aria-describedby="map-instructions"
        tabIndex={0}
        onKeyDown={keys}
      />
      <header className="atlas-toolbar absolute inset-x-4 top-4 z-30 grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2">
        <AtlasMenu mode={mode} onModeChange={switchMode} />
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
            className="bg-background border-input focus-visible:border-ring focus-visible:ring-ring/50 h-8 w-full min-w-0 rounded-lg border px-3 text-base outline-none focus-visible:ring-[3px] disabled:opacity-50 sm:text-sm"
          />
          {showSuggestions && (
            <div className="bg-background absolute inset-x-0 top-full z-20 mt-2 overflow-hidden rounded-lg border shadow-lg">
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
                    className="hover:bg-muted aria-selected:bg-muted cursor-pointer rounded-md px-3 py-2 text-sm"
                  >
                    <span className="block break-words">{found.name}</span>
                    <span className="text-muted-foreground block text-xs">{found.type}</span>
                  </li>
                ))}
              </ul>
              {!suggestions.length && (
                <p role="status" className="text-muted-foreground p-3 text-xs">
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
      <ButtonGroup className="absolute bottom-4 left-4 z-10" aria-label="Layer Controls">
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
          </DropdownMenuContent>
        </DropdownMenu>
        {mode === "spherex" && (
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline">
                <SlidersHorizontalIcon />
                Analysis
              </Button>
            </PopoverTrigger>
            <PopoverContent
              className="dark w-80 max-w-[calc(100vw-2rem)] p-4"
              align="start"
              side="top"
              sideOffset={8}
              collisionPadding={16}
              aria-labelledby="analysis-title"
              aria-describedby="analysis-description"
            >
              <PopoverHeader>
                <PopoverTitle id="analysis-title">SPHEREx Analysis</PopoverTitle>
                <PopoverDescription id="analysis-description">
                  Choose a region and wavelength. Move through observation dates with the timeline slider.
                </PopoverDescription>
              </PopoverHeader>
              <FieldGroup>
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
                {menu(
                  "Wavelength",
                  freq,
                  catalog.wavelengths.map((value) => ({
                    id: value,
                    name: value,
                    action: () => pickWavelength(value),
                  })),
                )}
                <Field>
                  <FieldTitle>Moving Objects</FieldTitle>
                  {catalog.tracks.map((entry) => (
                    <ButtonGroup key={entry.grid} className="w-full">
                      <Button variant="outline" className="min-w-0 flex-1 justify-start" asChild>
                        <a href={`/track?${trackQuery(entry)}`}>
                          <OrbitIcon />
                          <span className="truncate">{entry.name}</span>
                          <span className="text-muted-foreground ml-auto text-xs">{entry.count} frames</span>
                        </a>
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        aria-label={`Show ${entry.name} on the map`}
                        onClick={() => fly({ ra: entry.ra, dec: entry.dec, fov: Math.min(180, entry.size_deg * 2.5) })}
                      >
                        <LocateFixedIcon />
                      </Button>
                    </ButtonGroup>
                  ))}
                  <FieldDescription>
                    {catalog.tracks.length
                      ? "Open a track to step through individual SPHEREx exposures with JPL-predicted positions, or show its region and predicted path on the map."
                      : "No moving-object frames have been published yet."}
                  </FieldDescription>
                </Field>
              </FieldGroup>
            </PopoverContent>
          </Popover>
        )}
      </ButtonGroup>
      <TooltipProvider>
        <ButtonGroup className="absolute right-4 bottom-4 z-10" aria-label="Zoom Controls">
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
      {(!initialized || (mode === "spherex" && !ready)) && (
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
                </>
              ) : (
                <p className="mt-4">SPHEREx imagery is being prepared. Bookmarks navigate the same full-sky map.</p>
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
      {mode === "spherex" && (
        <section
          className="map-timeline bg-background border-input flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-3 rounded-xl border p-4"
          aria-label="SPHEREx Timeline"
        >
          <label id="timeline-label">
            {timeline[index] ? `As of ${dateLabel(timeline[index].cutoff_at)}` : "No SPHEREx Imagery Yet"}
          </label>
          <Slider
            aria-label="Observation date"
            aria-valuetext={timeline[index] ? dateLabel(timeline[index].cutoff_at) : "No imagery"}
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
          <p className="text-muted-foreground text-xs">Newest available image per pixel up to this date.</p>
        </section>
      )}

      <p id="map-instructions" className="sr-only">
        Drag or touch to pan across the atlas. Scroll or pinch to zoom. Arrow keys pan and plus or minus zoom. Places
        move the camera without changing the atlas snapshot. Search by object name or constellation name or
        abbreviation. Identify Object looks up a clicked position through SIMBAD. Escape cancels identification and
        closes object details. Click or tap a visible label to open its details without moving the camera. Layers
        controls star, galaxy, celestial object, and constellation names. The Constellations option also shows lines
        connecting the stars. Use the timeline slider to view the newest available imagery up to a date.
      </p>
    </main>
  );
}
