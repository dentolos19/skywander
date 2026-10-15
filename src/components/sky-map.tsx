import type A from "aladin-lite";
import type { Aladin, Catalog, Overlay, Survey } from "aladin-lite";
import { Cause, Effect, Exit } from "effect";
import {
  ChevronDownIcon,
  CrosshairIcon,
  Grid2X2Icon,
  InfoIcon,
  LayersIcon,
  MinusIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  RotateCcwIcon,
  SlidersHorizontalIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { SkyMenu } from "#/components/sky-menu";
import { SkyObjectDetails } from "#/components/sky-object-details";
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
import { Field, FieldGroup, FieldLabel } from "#/components/ui/field";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "#/components/ui/popover";
import { ScrollArea } from "#/components/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "#/components/ui/tooltip";
import { getJson, preload } from "#/lib/sky/client";
import { CONSTELLATION_LINES } from "#/lib/sky/constellations";
import { SkyDataError } from "#/lib/sky/errors";
import { labelAt, labelLayout } from "#/lib/sky/label-layout";
import { labelObject, LABEL_LAYERS, SKY_LABELS } from "#/lib/sky/labels";
import {
  BOOKMARKS,
  WAVELENGTHS,
  INITIAL_CAMERA,
  LABEL_KINDS,
  chooseComparison,
  coverageAt,
  worldAt,
  parseMapSearch,
  type Camera,
  MapCatalog,
  MapComparison,
  type MapSearch,
} from "#/lib/sky/map";
import { identifyObject, resolveObject, type SkyObject } from "#/lib/sky/objects";
import { skySuggestions } from "#/lib/sky/suggestions";

function weekLabel(start: string) {
  return new Date(start).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function SkyMap({ initial }: { initial: MapSearch }) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<Aladin | null>(null);
  const library = useRef<typeof A | null>(null);
  const layers = useRef<Survey[]>([]);
  const layerNames = useRef<string[]>([]);
  const outline = useRef<Overlay | null>(null);
  const constellationLines = useRef<Overlay | null>(null);
  const camera = useRef<Camera>(initial);
  const pair = useRef<MapComparison | null>(null);
  const coverageVisible = useRef(false);
  const coveragePixels = useRef(new Uint8Array());
  const initialFrequency = useRef(initial.freq);
  const choices = useRef({
    freq: initial.freq || WAVELENGTHS[0],
    comparison: initial.comparison,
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
  const identifying = useRef(false);
  const objectCancel = useRef<(() => void) | null>(null);
  const objectMarker = useRef<Catalog | null>(null);
  const [pointer, setPointer] = useState(false);
  const [query, setQuery] = useState("");
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  const suggestionList = useRef<HTMLUListElement>(null);
  const suggestions = skySuggestions(query);
  const showSuggestions = suggestionsOpen && Boolean(query.trim());
  const [object, setObject] = useState<SkyObject | null>(null);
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
  const lookupObject = (lookup: Effect.Effect<SkyObject | null, SkyDataError>, move = false) => {
    objectCancel.current?.();
    objectMarker.current?.removeAll();
    identifying.current = false;
    setPointer(false);
    setObject(null);
    setObjectBusy(true);
    setObjectMessage(move ? "Searching the sky…" : "Identifying the object…");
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
                  error instanceof SkyDataError ? error.message : "Object lookup failed. Please try again.",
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
  const selectSuggestion = (found: SkyObject) => {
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
        setBlinking(false);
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
          catalog.addSources(SKY_LABELS[id].map(([name, ra, dec], index) => api.source(ra, dec, { id: index, name })));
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
        outline.current = api.graphicOverlay({ color: "#a5d7ff", lineWidth: 1 });
        view.addOverlay(outline.current);
        setInitialized(true);
      }).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.sync(() => setMessage("The sky map could not start. WebGL2 is required. Please try again.")),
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
          "Weekly imagery is temporarily unavailable. The reference background is still usable.",
        );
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
      }).pipe(Effect.catch((error) => Effect.sync(() => setMessage(error.message)))),
    );
    return () => cancel();
  }, [attempt, mode]);

  useEffect(() => {
    if (!initialized || !comparisonId || mode === "explore") return;
    if (pair.current?.id === comparisonId && layers.current.length === 2) return;
    let disposed = false;
    // oxlint-disable-next-line react/set-state-in-effect -- Synchronize readiness with asynchronously replaced external image layers.
    setReady(false);
    setBlinking(false);
    setComparison(null);
    pair.current = null;
    layers.current.forEach((layer) => layer.setOpacity(0));
    outline.current?.removeAll();
    setMessage("Loading Both Weekly Layers…");
    const cancel = Effect.runCallback(
      Effect.gen(function* () {
        const data = yield* getJson(
          MapComparison,
          `/api/sky/map/${comparisonId}`,
          "Weekly imagery is temporarily unavailable. The reference background is still usable.",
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
        const queue = data.layers.flatMap((root) => resources.map((path) => `${root}/${path}`));
        yield* Effect.forEach(queue, preload, { concurrency: 6, discard: true });
        if (disposed) return;
        for (const name of layerNames.current) view.removeImageLayer(name);
        layerNames.current = [];
        const layerId = crypto.randomUUID();
        const names = data.layers.map((_, index) => `week-${data.id}-${index}-${layerId}`);
        const images = yield* Effect.forEach(
          data.layers,
          (url, index) =>
            Effect.callback<Survey, SkyDataError>((resume, signal) => {
              const image = api.imageHiPS(new URL(url, window.location.origin).href, {
                name: `SPHEREx Week ${index === 0 ? "A" : "B"}`,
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
                      new SkyDataError({
                        message: "A weekly layer could not be loaded. Please try again.",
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
      }).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.sync(() => {
                if (disposed) return;
                const error = Cause.squash(cause);
                setMessage(
                  error instanceof SkyDataError
                    ? error.message
                    : "A weekly layer could not be loaded. Please try again.",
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
    const cancel = Effect.runCallback(
      Effect.sync(() => {
        if (!document.hidden) setSelected((value) => 1 - value);
      }).pipe(Effect.delay("1 second"), Effect.forever),
    );
    return () => cancel();
  }, [blinking, ready, mode]);
  useEffect(() => {
    const restore = () => {
      const search = parseMapSearch(Object.fromEntries(new URL(window.location.href).searchParams));
      choices.current = {
        freq: search.freq || WAVELENGTHS[0],
        comparison: search.comparison,
        mode: search.mode,
        labels: search.labels,
      };
      setLabels(search.labels);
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
    <main className="dark sky-map text-foreground relative h-svh overflow-hidden bg-[#030816]">
      <h1 className="sr-only">Space Tekong Sky Map</h1>
      <div
        ref={container}
        className="absolute inset-0"
        data-identifying={pointer || undefined}
        role="region"
        aria-label="Navigable sky map"
        aria-describedby="map-instructions"
        tabIndex={0}
        onKeyDown={keys}
      />
      <header className="sky-toolbar absolute inset-x-4 top-4 z-30 grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2">
        <SkyMenu mode={mode} onModeChange={switchMode} />
        <form
          role="search"
          aria-label="Object Search"
          aria-busy={objectBusy}
          className="sky-search relative w-full max-w-80 min-w-0"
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
            aria-controls={showSuggestions ? "sky-suggestions" : undefined}
            aria-activedescendant={
              showSuggestions && suggestions[activeSuggestion] ? `sky-suggestion-${activeSuggestion}` : undefined
            }
            placeholder="Search the Sky…"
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
                id="sky-suggestions"
                ref={suggestionList}
                role="listbox"
                aria-label="Sky Search Suggestions"
                className="max-h-[min(50svh,20rem)] overflow-y-auto overscroll-contain p-1"
              >
                {suggestions.map((found, index) => (
                  <li
                    key={`${found.name}-${found.ra}`}
                    id={`sky-suggestion-${index}`}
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
          <div className="sky-actions flex gap-2">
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
                  Choose a region, wavelength, and comparison period.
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
            <SkyObjectDetails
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
        the camera without changing the weekly comparison. Search by object name or constellation name or abbreviation.
        Identify Object looks up a clicked position through SIMBAD. Escape cancels identification and closes object
        details. Click or tap a visible label to open its details without moving the camera. Layers controls star,
        galaxy, celestial object, and constellation names. The Constellations option also shows lines connecting the
        stars. Only shared coverage blinks.
      </p>
    </main>
  );
}
