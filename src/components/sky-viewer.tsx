import type A from "aladin-lite";
import type { Aladin, Catalog, Overlay, Survey } from "aladin-lite";
import { Cause, Effect, Exit } from "effect";
import {
  ChartSplineIcon,
  CompassIcon,
  CopyIcon,
  CrosshairIcon,
  Grid2X2Icon,
  ImagesIcon,
  InfoIcon,
  LoaderCircleIcon,
  LogOutIcon,
  MinusIcon,
  OrbitIcon,
  PlusIcon,
  RotateCcwIcon,
  SearchIcon,
  Share2Icon,
  TelescopeIcon,
  XIcon,
  ZoomInIcon,
} from "lucide-react";
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";

import { AnalysisEmpty, type AnalysisTab, AtlasAnalysis } from "#/components/atlas-analysis";
import { AtlasCandidateInvestigation } from "#/components/atlas-candidate-investigation";
import { AtlasCandidatePopup } from "#/components/atlas-candidate-popup";
import { AtlasCandidates } from "#/components/atlas-candidates";
import { AtlasDisplay } from "#/components/atlas-display";
import { AtlasExposures } from "#/components/atlas-exposures";
import { AtlasProducts } from "#/components/atlas-products";
import { AtlasRegions, useAtlasRegionDirectory } from "#/components/atlas-regions";
import { AtlasSpectrum } from "#/components/atlas-spectrum";
import { AtlasTimeline } from "#/components/atlas-timeline";
import { SkyGuide } from "#/components/sky-guide";
import { SkyLayers } from "#/components/sky-layers";
import { ObjectPreview, SkyLibrary } from "#/components/sky-library";
import { SkyMenu } from "#/components/sky-menu";
import { SkyObjectDetails } from "#/components/sky-object-details";
import { SkyWalkthrough } from "#/components/sky-walkthrough";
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
import { Skeleton } from "#/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "#/components/ui/tooltip";
import { useSkyOverlays } from "#/components/use-sky-overlays";
import { REGION_DEFAULTS, targetName } from "#/lib/atlas/benchmarks";
import { candidateAnchor, candidateAt, candidateTrack } from "#/lib/atlas/candidate-layout";
import {
  type Candidate,
  CANDIDATE_NOTICE,
  CANDIDATE_STATUSES,
  type CandidateStatus,
  RegionCandidates,
  STATUS_COLORS,
} from "#/lib/atlas/candidates";
import { type ComparisonCatalog, ComparisonCatalogSchema, comparisonDates } from "#/lib/atlas/comparison";
import {
  BLINK_MS,
  COMPARE_COLORMAPS,
  type CompareSettings,
  DEFAULT_COMPARE,
  DEFAULT_DISPLAY,
  displayCuts,
  layerStyles,
} from "#/lib/atlas/display";
import { chooseSnapshot, MapCatalog, MapSnapshot, timelineIndex, WAVELENGTHS } from "#/lib/atlas/map";
import { productImage, ProductRequest } from "#/lib/atlas/products";
import { type CachedRegion, regionFootprint, type RegionRequest } from "#/lib/atlas/regions";
import { getJson, preload } from "#/lib/client";
import { DataError } from "#/lib/errors";
import { CONSTELLATION_LINES, CONSTELLATIONS } from "#/lib/sky/constellations";
import { labelAt, labelLayout, labelOffset, nearbyObject, skyScale } from "#/lib/sky/label-layout";
import { CONSTELLATION_REACH, isLandmark, LABEL_LAYERS, labelObject, SKY_LABELS, typeColor } from "#/lib/sky/labels";
import { SKY_HIGHLIGHTS } from "#/lib/sky/library";
import {
  type Camera,
  constrainRegion,
  inView,
  isComparisonAllowed,
  isOpeningView,
  type MapSearch,
  maxFov,
  observeSkyZoom,
  parseMapSearch,
  PROJECTION_FOV,
  startingCamera,
  WHOLE_SKY,
  worldAt,
} from "#/lib/sky/map";
import { identifyObject, resolveObject, type SkyObject } from "#/lib/sky/objects";
import { OVERLAY_CATALOGS, overlayNotice } from "#/lib/sky/overlays";
import { skySuggestions } from "#/lib/sky/suggestions";
import { guideStorage, rememberWalkthrough, sawWalkthrough, walkthroughAction } from "#/lib/sky/walkthrough";

const MAP_BACKGROUND = "#030816";
const MAP_CLEAR = [3 / 255, 8 / 255, 22 / 255] as const;
const LABEL_FONT = '"Geist Variable", sans-serif';
const LABEL_FONTS = { constellations: `500 15px ${LABEL_FONT}`, other: `500 13px ${LABEL_FONT}` };
const PHONE = "(max-width: 640px)";

export function SkyViewer({ initial }: { initial: MapSearch }) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<Aladin | null>(null);
  const library = useRef<typeof A | null>(null);
  const layers = useRef<Survey[]>([]);
  const layerNames = useRef<string[]>([]);
  const constellationLines = useRef<{ landmark: boolean; shown?: boolean; overlay: Overlay }[]>([]);
  const regionOutline = useRef<Overlay | null>(null);
  const imageOutline = useRef<Overlay | null>(null);
  const cachedOutlines = useRef<Overlay | null>(null);
  const cachedMarkers = useRef<Catalog | null>(null);
  const candidateTracks = useRef<Overlay | null>(null);
  const candidateMarkers = useRef<Partial<Record<CandidateStatus | "selected", Catalog>>>({});
  const shownCandidates = useRef<Candidate[]>([]);
  const placeCandidate = useRef<(() => void) | null>(null);
  const camera = useRef<Camera>(startingCamera(initial));
  const frame = useRef<MapSnapshot | null>(null);
  const initialFrequency = useRef(initial.freq);
  const choices = useRef({
    freq: initial.freq || WAVELENGTHS[0],
    region: initial.region,
    request: initial.request,
    product: initial.product,
    product_channel: initial.product_channel,
    snapshot: initial.snapshot,
    candidate: initial.candidate,
    mode: initial.mode,
    labels: initial.labels,
    projection: initial.projection,
    compare: initial.compare === "off" ? undefined : initial.compare,
    compare_snapshot: initial.compare_snapshot,
    compare_fade: initial.compare === "fade" ? initial.compare_fade : undefined,
    overlays: initial.overlays,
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
  const [product, setProduct] = useState(
    initial.product ? { id: initial.product, channel: initial.product_channel } : null,
  );
  const [productInfo, setProductInfo] = useState<ReturnType<typeof productImage> | null>(null);
  const [productMessage, setProductMessage] = useState("");
  const [productAttempt, setProductAttempt] = useState(0);
  const lastProduct = useRef("");
  const viewing = useRef<{ ra: number; dec: number; size_deg: number } | null>(null);
  const [viewingRegion, setViewingRegion] = useState<RegionRequest["parameters"] | null>(null);
  const [regionCenter, setRegionCenter] = useState<[number, number] | null>(null);
  const [regionSize, setRegionSize] = useState<number>(REGION_DEFAULTS.size_deg);
  const regionSizeRef = useRef(regionSize);
  regionSizeRef.current = regionSize;
  const [selectingRegion, setSelectingRegion] = useState(false);
  const [selectionVersion, setSelectionVersion] = useState(0);
  const selecting = useRef(false);
  const [regionsOpen, setRegionsOpen] = useState(false);
  const [regionsTab, setRegionsTab] = useState<"new" | "regions">(initial.request ? "regions" : "new");
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const [measuring, setMeasuring] = useState(false);
  const [candidateRunning, setCandidateRunning] = useState(false);
  const [spectralRunning, setSpectralRunning] = useState(false);
  const [share, setShare] = useState<{ url: string; copied: boolean } | null>(null);
  const [analysisTab, setAnalysisTab] = useState<AnalysisTab>("view");
  const regionDirectory = useAtlasRegionDirectory(mode === "spherex");
  const cachedRegions = regionDirectory.regions;
  const [showCached, setShowCached] = useState(false);
  const [showCandidates, setShowCandidates] = useState(Boolean(initial.candidate));
  const candidatesVisible = showCandidates || (analysisOpen && analysisTab === "candidates");
  const [overlays, setOverlays] = useState({
    gaia: initial.overlays.includes("gaia"),
    wise: initial.overlays.includes("wise"),
  });
  const [showInsufficient, setShowInsufficient] = useState(false);
  const [candidateAttempt, setCandidateAttempt] = useState(0);
  const [candidates, setCandidates] = useState<{ key: string; data: RegionCandidates } | null>(null);
  const [candidateError, setCandidateError] = useState("");
  const [candidateId, setCandidateId] = useState(initial.candidate);
  const [investigating, setInvestigating] = useState(false);
  const [showExposures, setShowExposures] = useState(false);
  const [candidatePoint, setCandidatePoint] = useState<{ x: number; y: number } | null>(null);
  const regionGeneration = useRef<{ request?: string; generation?: string | null }>({ request: initial.request });
  const [snapshotId, setSnapshotId] = useState(initial.snapshot);
  const [snapshot, setSnapshot] = useState<MapSnapshot | null>(null);
  const [pendingSnapshot, setPendingSnapshot] = useState<string>();
  const [grid, setGrid] = useState(false);
  const [ready, setReady] = useState(false);
  const [initialized, setInitialized] = useState(false);
  const overlayViewChanged = useRef<(() => void) | null>(null);
  const overlayStatus = useSkyOverlays({
    enabled: overlays,
    initialized,
    library,
    view: map,
    viewChanged: overlayViewChanged,
  });
  const notice = overlayNotice(overlayStatus);
  // Dismissing hides this kind of notice until it changes; a new kind (zoom vs truncated) shows again.
  const [dismissedNotice, setDismissedNotice] = useState<string | null>(null);
  const [message, setMessage] = useState("Loading Sky Viewer…");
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
  const searching = Boolean(query.trim());
  const suggestions = searching ? skySuggestions(query) : SKY_HIGHLIGHTS;
  const showSuggestions = suggestionsOpen;
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [object, setObject] = useState<SkyObject | null>(null);
  const [objectBusy, setObjectBusy] = useState(false);
  const [objectMessage, setObjectMessage] = useState("");
  const [lookupName, setLookupName] = useState("");
  const [retryLookup, setRetryLookup] = useState<{ run: () => void } | null>(null);
  // Shown once the browser says this visitor has not closed it before.
  const [guide, setGuide] = useState({ explore: false, spherex: false });
  const [atOpening, setAtOpening] = useState(false);
  const [tour, setTour] = useState<{ mode: MapSearch["mode"]; id: number } | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; position: [number, number] } | null>(null);
  const [copyMessage, setCopyMessage] = useState("");
  const compareLayers = useRef<Survey[]>([]);
  const [display, setDisplay] = useState(DEFAULT_DISPLAY);
  const [compare, setCompare] = useState<CompareSettings>({
    mode: initial.compare,
    snapshot: initial.compare_snapshot,
    fade: initial.compare_fade,
  });
  const [compareReady, setCompareReady] = useState(false);
  const [compareMessage, setCompareMessage] = useState("");
  const [comparisons, setComparisons] = useState<{ key: string; data?: ComparisonCatalog; error?: string } | null>(
    null,
  );
  const [comparisonLookup, setComparisonLookup] = useState<{
    key: string;
    data?: ComparisonCatalog;
    error?: string;
  } | null>(null);
  const [comparisonAttempt, setComparisonAttempt] = useState(0);
  const [blinkOn, setBlinkOn] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(false);

  const fly = useCallback((position: Camera) => {
    const view = map.current;
    if (!view) return;
    const [ra, dec] = constrainRegion([position.ra, position.dec], viewing.current);
    view.stopAnimation();
    if (reduced.current) {
      view.gotoRaDec(ra, dec);
      view.setFoV(Math.min(position.fov, maxFov(choices.current.projection, viewing.current?.size_deg)));
    } else {
      view.animateToRaDec(ra, dec, 1);
      view.zoomToFoV(Math.min(position.fov, maxFov(choices.current.projection, viewing.current?.size_deg)), 1);
    }
  }, []);

  const getView = useCallback(() => {
    const view = map.current;
    return view ? { center: view.getRaDec(), fov: view.getFov()[0] } : null;
  }, []);

  const stopSelection = useCallback(() => {
    selecting.current = false;
    setSelectingRegion(false);
  }, []);

  const finishSelection = useCallback(
    (ra: number, dec: number) => {
      if (!Number.isFinite(ra) || !Number.isFinite(dec)) return;
      const center: [number, number] = [((ra % 360) + 360) % 360, dec];
      stopSelection();
      setRegionCenter(center);
      walkthroughAction("region-selected");
      const view = map.current;
      if (view && !inView(view, ...center, regionSizeRef.current))
        fly({ ra: center[0], dec: center[1], fov: Math.max(0.1, regionSizeRef.current * 2) });
      setSelectionVersion((value) => value + 1);
    },
    [fly, stopSelection],
  );

  const selectCandidate = useCallback((id?: string) => {
    setInvestigating(false);
    if (id) setShowExposures(false);
    choices.current.candidate = id;
    setCandidateId(id);
  }, []);

  const focusRegion = (parameters: RegionRequest["parameters"] | null) => {
    viewing.current = parameters;
    setViewingRegion(parameters);
    const view = map.current;
    if (!view) return;
    const maximum = maxFov(choices.current.projection, parameters?.size_deg);
    view.stopAnimation();
    view.setFoVRange(0.01, maximum);
    if (view.getFov()[0] > maximum) view.setFoV(maximum);
    const position = view.getRaDec();
    const bounded = constrainRegion(position, parameters);
    if (bounded !== position) view.gotoRaDec(...bounded);
  };

  const openProduct = (id: string, channel?: number) => {
    viewing.current = null;
    map.current?.setFoVRange(0.01, PROJECTION_FOV[choices.current.projection]);
    choices.current.product = id;
    choices.current.product_channel = channel;
    choices.current.mode = "spherex";
    setProduct({ id, channel });
    setMode("spherex");
    setRegionCenter(null);
    updateUrl();
  };
  const closeProduct = (restore = true) => {
    choices.current.product = undefined;
    choices.current.product_channel = undefined;
    setProduct(null);
    setProductInfo(null);
    setProductMessage("");
    lastProduct.current = "";
    if (restore && viewingRegion) {
      focusRegion(viewingRegion);
      fly({ ra: viewingRegion.ra, dec: viewingRegion.dec, fov: Math.max(0.1, viewingRegion.size_deg * 2) });
    } else if (restore) focusRegion(null);
    updateUrl();
  };

  const clearObject = () => {
    objectCancel.current?.();
    objectMarker.current?.removeAll();
    identifying.current = false;
    setPointer(false);
    setObject(null);
    setObjectBusy(false);
    setObjectMessage("");
    setRetryLookup(null);
  };
  const lookupObject = useCallback(
    function look(
      lookup: Effect.Effect<SkyObject | null, DataError>,
      move = false,
      position?: [number, number],
      searched = "",
    ) {
      objectCancel.current?.();
      objectMarker.current?.removeAll();
      if (position && library.current)
        objectMarker.current?.addSources([library.current.source(...position, { name: "Selected Sky Position" })]);
      identifying.current = false;
      setPointer(false);
      setObject(null);
      setObjectBusy(true);
      setObjectMessage("");
      setLookupName(searched);
      setRetryLookup(null);
      objectCancel.current = Effect.runCallback(
        lookup.pipe(
          Effect.tap((found) =>
            Effect.sync(() => {
              setObjectBusy(false);
              setObject(found);
              if (found && move) walkthroughAction("search");
              setObjectMessage(found ? "" : "No known SIMBAD object was found near this position. Try zooming in.");
              if (found && !position && found.type !== "Constellation" && library.current)
                objectMarker.current?.addSources([library.current.source(found.ra, found.dec, { name: found.name })]);
              // On phones the details cover the lower half of the screen, so the object moves into the open half.
              if (found && !move && window.matchMedia(PHONE).matches)
                fly({ ra: found.ra, dec: found.dec, fov: camera.current.fov });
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
                    error instanceof DataError ? error.message : "Object lookup failed. Please try again.",
                  );
                  if (!(error instanceof DataError) || error.status >= 500)
                    setRetryLookup({ run: () => look(lookup, move, position, searched) });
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
      if (view) {
        walkthroughAction("identify-position");
        const point = view.world2pix(ra, dec);
        const known = point ? nearbyObject(view, ...point) : undefined;
        lookupObject(
          known
            ? Effect.succeed(known)
            : identifyObject(ra, dec, Math.min(1, (15 * view.getFov()[0]) / Math.max(...view.getSize()))),
          false,
          [ra, dec],
        );
      }
    },
    [lookupObject],
  );
  const selectSuggestion = (found: SkyObject) => {
    setQuery(found.name);
    setSuggestionsOpen(false);
    setActiveSuggestion(-1);
    lookupObject(Effect.succeed(found), true);
  };
  useEffect(() => {
    if (showSuggestions && activeSuggestion >= 0)
      suggestionList.current?.children[activeSuggestion]?.scrollIntoView({ block: "nearest" });
  }, [showSuggestions, activeSuggestion]);

  const copyView = async () => {
    updateUrl();
    const url = window.location.href;
    try {
      await navigator.clipboard.writeText(url);
      setShare({ url, copied: true });
      walkthroughAction(mode === "spherex" ? "view-shared" : "share");
    } catch {
      setShare({ url, copied: false });
    }
  };
  const updateUrl = () => {
    const url = new URL(window.location.href);
    url.search = "";
    for (const [key, value] of Object.entries({ ...camera.current, ...choices.current })) {
      if (value !== undefined)
        url.searchParams.set(key, typeof value === "number" ? String(Number(value.toFixed(6))) : String(value));
    }
    window.history.replaceState(window.history.state, "", url);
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
    layoutLabels.current?.();
    updateUrl();
  }, [labels, initialized]);

  // Opening or closing a control over the map covers or uncovers names.
  const guideOpen = guide[mode] && !tour && !object;
  useEffect(() => {
    layoutLabels.current?.();
  }, [guideOpen, atOpening, mode]);

  useEffect(() => {
    choices.current.overlays = OVERLAY_CATALOGS.filter((catalog) => overlays[catalog]);
    updateUrl();
  }, [overlays]);

  useEffect(() => {
    choices.current.compare = compare.mode === "off" ? undefined : compare.mode;
    choices.current.compare_snapshot = compare.mode === "off" ? undefined : compare.snapshot;
    choices.current.compare_fade = compare.mode === "fade" ? compare.fade : undefined;
    updateUrl();
  }, [compare]);

  useEffect(() => {
    if (reducedMotion && compare.mode === "blink") setCompare((value) => ({ ...value, mode: "fade" }));
  }, [reducedMotion, compare.mode]);

  useEffect(() => {
    let cancelled = false;
    const interactions = new AbortController();
    let movementTimer: ReturnType<typeof setTimeout>;
    const element = container.current;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    reduced.current = preference.matches;
    setReducedMotion(preference.matches);
    const change = () => {
      reduced.current = preference.matches;
      setReducedMotion(preference.matches);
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
          survey: new URL("/api/sky/reference", window.location.origin).href,
          cooFrame: "ICRSd",
          log: false,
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
          backgroundColor: MAP_BACKGROUND,
          mode: "dark",
        });
        map.current = view;
        // shortcut: Aladin 3.8.2 opens this on mouseup/long-press despite showContextMenu; remove when upstream fixes it.
        view.contextMenu._show = () => {};
        // shortcut: Aladin 3.8.2 clears the area around the sky to a fixed grey; remove when `backgroundColor` covers it.
        container.current
          ?.querySelector("canvas")
          ?.getContext("webgl2")
          ?.clearColor(...MAP_CLEAR, 1);
        constellationLines.current = [true, false].map((landmark) => {
          const overlay = api.graphicOverlay({
            name: landmark ? "Major Constellation Lines" : "Constellation Lines",
            color: "#c4b5fd",
            lineWidth: 1,
          });
          view.addOverlay(overlay);
          return { landmark, overlay };
        });
        regionOutline.current = api.graphicOverlay({ name: "Requested Region", color: "#fcd34d", lineWidth: 2 });
        cachedOutlines.current = api.graphicOverlay({ name: "Cached Regions", color: "#6ee7b7", lineWidth: 3 });
        view.addOverlay(regionOutline.current);
        view.addOverlay(cachedOutlines.current);
        imageOutline.current = api.graphicOverlay({ name: "SPHEREx Image Borders", color: "#7dd3fc", lineWidth: 1 });
        view.addOverlay(imageOutline.current);
        cachedMarkers.current = api.catalog({
          name: "Cached Region Centers",
          color: "#6ee7b7",
          displayLabel: false,
          readOnly: true,
          shape: "circle",
          sourceSize: 8,
        });
        view.addCatalog(cachedMarkers.current);
        candidateTracks.current = api.graphicOverlay({
          name: "Candidate Trajectories",
          color: "#f472b6",
          lineWidth: 2,
        });
        view.addOverlay(candidateTracks.current);
        for (const status of [...CANDIDATE_STATUSES, "selected"] as const) {
          const catalog = api.catalog({
            name: status === "selected" ? "Selected Candidate" : `Candidate Detections (${status})`,
            color: status === "selected" ? "#ffffff" : STATUS_COLORS[status],
            displayLabel: false,
            readOnly: true,
            shape: "circle",
            sourceSize: status === "selected" ? 18 : 10,
          });
          view.addCatalog(catalog);
          candidateMarkers.current[status] = catalog;
        }
        for (const { landmark, overlay } of constellationLines.current)
          overlay.addFootprints(
            CONSTELLATIONS.filter(([name]) => isLandmark(name) === landmark)
              .flatMap(([, id]) => CONSTELLATION_LINES[id])
              .map((points) => {
                const line = api.polyline(points, { opacity: 0.5 });
                // shortcut: Aladin 3.8.2 has no read-only overlay option; remove when upstream adds one.
                line.isInStroke = () => false;
                line.select = () => {};
                return line;
              }),
          );
        objectMarker.current = api.catalog({
          name: "Selected Object",
          color: "#a5d7ff",
          displayLabel: false,
          labelColumn: "name",
          labelColor: "#a5d7ff",
          readOnly: true,
          shape: "circle",
          sourceSize: 16,
        });
        view.addCatalog(objectMarker.current);
        const glyph = document.createElement("canvas");
        glyph.width = glyph.height = 1;
        const context = glyph.getContext("2d")!;
        let layout = labelLayout(view, choices.current.labels, measure);
        function measure(name: string, kind: MapSearch["labels"][number]) {
          context.font = LABEL_FONTS[kind === "constellations" ? kind : "other"];
          return context.measureText(name).width;
        }
        labelCatalogs.current = LABEL_LAYERS.map(({ id, name, color }) => {
          const offset = labelOffset(id);
          const catalog = api.catalog({
            name,
            color,
            displayLabel: true,
            labelColumn: "name",
            labelColor: color,
            labelFont: LABEL_FONTS[id === "constellations" ? id : "other"],
            readOnly: true,
            shape: glyph,
            sourceSize: 6,
            filter: (source: { data: { id: number } }) => layout.visible[id].has(source.data.id),
          });
          // shortcut: Aladin 3.8.2 draws bare label text, which disappears over bright nebulae; outline it here.
          catalog.drawSourceLabel = ({ data, isShowing, x, y }, canvas) => {
            if (!isShowing || !x || !y || !data.name) return;
            canvas.save();
            canvas.lineJoin = "round";
            canvas.lineWidth = 4;
            canvas.strokeStyle = MAP_BACKGROUND;
            // The soft edge darkens a bright nebula just enough behind the name, without a hard sticker outline.
            canvas.shadowColor = MAP_BACKGROUND;
            canvas.shadowBlur = 8;
            canvas.strokeText(data.name, x + offset.x, y + offset.y);
            canvas.restore();
            canvas.fillText(data.name, x + offset.x, y + offset.y);
          };
          catalog.addSources(SKY_LABELS[id].map(([name, ra, dec], index) => api.source(ra, dec, { id: index, name })));
          view.addCatalog(catalog);
          if (!choices.current.labels.includes(id)) catalog.hide();
          return { id, catalog };
        });
        layoutLabels.current = () => {
          const { left, top } = element.getBoundingClientRect();
          const controls = [...document.querySelectorAll(".sky-toolbar > *, .sky-tools, .sky-zoom, .sky-guide")].map(
            (control) => {
              const bounds = control.getBoundingClientRect();
              return {
                bottom: bounds.bottom - top,
                left: bounds.left - left,
                right: bounds.right - left,
                top: bounds.top - top,
              };
            },
          );
          layout = labelLayout(view, choices.current.labels, measure, controls);
          element.removeAttribute("data-label-hover");
          // Wide views draw only the constellations they name, so the lines do not cover the sky.
          for (const lines of constellationLines.current) {
            const shown =
              choices.current.labels.includes("constellations") &&
              (lines.landmark || skyScale(view) <= CONSTELLATION_REACH);
            if (lines.shown === shown) continue;
            lines.shown = shown;
            if (shown) lines.overlay.show();
            else lines.overlay.hide();
          }
          // shortcut: Aladin 3.8.2 redraw needs a cache glyph at least 4px wide; remove after its canvas-marker fix.
          for (const layer of labelCatalogs.current) layer.catalog.updateShape({ sourceSize: 6 });
        };
        // Text drawn on a canvas does not wait for its web font.
        void Promise.all(Object.values(LABEL_FONTS).map((font) => document.fonts.load(font))).then(() => {
          if (!cancelled) layoutLabels.current?.();
        });
        observeSkyZoom(
          element,
          view,
          () => overlayViewChanged.current?.(),
          () => {
            layoutLabels.current?.();
            placeCandidate.current?.();
          },
          interactions.signal,
        );
        view.on("click", ({ ra, dec, isDragging }) => {
          if (selecting.current && !isDragging) {
            finishSelection(ra, dec);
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
              !identifying.current &&
                !selecting.current &&
                Boolean(
                  labelAt(layout.targets, x, y) ||
                  candidateAt(shownCandidates.current, (ra, dec) => view.world2pix(ra, dec), x, y),
                ),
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
            // A candidate marker or trajectory takes the tap before any label underneath it.
            const candidate = candidateAt(shownCandidates.current, (ra, dec) => view.world2pix(ra, dec), x, y);
            if (candidate) {
              setSuggestionsOpen(false);
              selectCandidate(candidate);
              return;
            }
            const target = labelAt(layout.targets, x, y);
            if (!target) return;
            setSuggestionsOpen(false);
            lookupObject(Effect.succeed(labelObject(target.kind, target.index)));
          },
          { signal: interactions.signal },
        );
        const maximum = maxFov(choices.current.projection, viewing.current?.size_deg);
        view.setFoVRange(0.01, maximum);
        if (view.getFov()[0] > maximum) view.setFoV(maximum);
        let correctingPosition = false;
        const moved = () => {
          if (correctingPosition) return;
          const position = view.getRaDec();
          const bounded = constrainRegion(position, viewing.current);
          if (bounded !== position) {
            correctingPosition = true;
            view.stopAnimation();
            view.gotoRaDec(...bounded);
            correctingPosition = false;
          }
          const [ra, dec] = view.getRaDec();
          camera.current = { ra, dec, fov: view.getFov()[0] };
          layoutLabels.current?.();
          placeCandidate.current?.();
          overlayViewChanged.current?.();
          clearTimeout(movementTimer);
          movementTimer = setTimeout(() => {
            updateUrl();
            setAtOpening(isOpeningView(camera.current));
          }, 100);
        };
        view.on("positionChanged", moved);
        view.on("zoomChanged", moved);
        setGuide({
          explore: !sawWalkthrough(guideStorage()),
          spherex: !sawWalkthrough(guideStorage(), "spherex"),
        });
        setAtOpening(isOpeningView(camera.current));
        setInitialized(true);
      }).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.sync(() => setMessage("The sky viewer could not start. WebGL2 is required. Please try again.")),
        ),
      ),
    );
    return () => {
      cancelled = true;
      interactions.abort();
      objectCancel.current?.();
      cancel();
      clearTimeout(movementTimer);
      preference.removeEventListener("change", change);
      map.current = null;
      constellationLines.current = [];
      regionOutline.current = null;
      imageOutline.current = null;
      cachedOutlines.current = null;
      cachedMarkers.current = null;
      candidateTracks.current = null;
      candidateMarkers.current = {};
      labelCatalogs.current = [];
      layoutLabels.current = null;
      element?.replaceChildren();
    };
    // Aladin owns one persistent camera for the lifetime of this component.
  }, [lookupObject, lookupPosition, selectCandidate, fly, finishSelection]);

  const candidateKey = mode === "spherex" && requestId && snapshotId ? `${requestId}/${snapshotId}` : "";
  const candidateData = candidates && candidates.key === candidateKey ? candidates.data : null;
  const candidateList = candidateData?.candidates ?? [];
  const selectedCandidate = candidateList.find((item) => item.id === candidateId);

  useEffect(() => {
    if (!candidateKey || !requestId || !snapshotId) return;
    // oxlint-disable-next-line react/set-state-in-effect -- Invalidate the prior generation before reloading.
    setCandidates((current) => (current?.key === candidateKey ? current : null));
    // oxlint-disable-next-line react/set-state-in-effect -- Clear the previous region's failure before reloading.
    setCandidateError("");
    const cancel = Effect.runCallback(
      getJson(
        RegionCandidates,
        `/api/sky/region-requests/${requestId}/candidates?snapshot=${snapshotId}`,
        "Candidates are temporarily unavailable for this region.",
      ).pipe(
        Effect.map((data) => setCandidates({ key: candidateKey, data })),
        Effect.catch((error) => Effect.sync(() => setCandidateError(error.message))),
      ),
    );
    return () => cancel();
  }, [candidateKey, requestId, snapshotId, attempt, candidateAttempt]);

  useEffect(() => {
    if (!candidateKey) return;
    const job = candidateData?.job;
    const running = job && !["ready", "empty", "failed", "limited", "canceled"].includes(job.state);
    if (!(analysisOpen && analysisTab === "candidates") && !running) return;
    const timer = setInterval(() => setCandidateAttempt((value) => value + 1), 4000);
    return () => clearInterval(timer);
  }, [candidateKey, candidateData?.job, analysisOpen, analysisTab]);

  // Candidates are drawn on the sky itself: one marker per detection and the fitted path between them.
  useEffect(() => {
    const api = library.current;
    const tracks = candidateTracks.current;
    if (!api || !tracks) return;
    tracks.removeAll();
    for (const catalog of Object.values(candidateMarkers.current)) catalog.removeAll();
    const shown =
      mode === "spherex" && candidatesVisible
        ? candidateList.filter(
            (item) => showInsufficient || item.status !== "insufficient_evidence" || item.id === candidateId,
          )
        : [];
    shownCandidates.current = shown;
    for (const item of shown) {
      const active = item.id === candidateId;
      const track = candidateTrack(item);
      if (track.length > 1) {
        const line = api.polyline(track, {
          color: STATUS_COLORS[item.status],
          lineWidth: active ? 4 : 2,
          opacity: active ? 1 : 0.8,
        });
        // shortcut: Aladin 3.8.2 has no read-only overlay option; the map does its own hit-testing.
        line.isInStroke = () => false;
        line.select = () => {};
        tracks.addFootprints([line]);
      }
      const sources = item.evidence.detections.map((detection) => api.source(detection.ra, detection.dec));
      candidateMarkers.current[item.status]?.addSources(sources);
      if (active)
        candidateMarkers.current.selected?.addSources(
          item.evidence.detections.map((detection) => api.source(detection.ra, detection.dec)),
        );
    }
    // candidateList is derived from candidateData on every render.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [initialized, candidateData, candidateId, candidatesVisible, showInsufficient, mode]);

  useEffect(() => {
    const place = () => {
      const view = map.current;
      const point = view && selectedCandidate ? view.world2pix(...candidateAnchor(selectedCandidate)) : null;
      const [width, height] = view?.getSize() ?? [0, 0];
      const visible = point && point[0] >= 0 && point[0] <= width && point[1] >= 0 && point[1] <= height;
      setCandidatePoint(visible ? { x: point[0], y: point[1] } : null);
    };
    placeCandidate.current = place;
    place();
    updateUrl();
    return () => {
      placeCandidate.current = null;
    };
    // selectedCandidate is derived from candidateData and candidateId.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [initialized, candidateData, candidateId, candidatesVisible, mode]);

  useEffect(() => {
    const api = library.current;
    if (!api || !regionOutline.current || !cachedOutlines.current || !imageOutline.current) return;
    const line = (points: [number, number][]) => {
      const shape = api.polyline([...points, points[0]], { opacity: 0.9 });
      // shortcut: Aladin 3.8.2 has no read-only overlay option; remove when upstream adds one.
      shape.isInStroke = () => false;
      shape.select = () => {};
      return shape;
    };
    regionOutline.current.removeAll();
    cachedOutlines.current.removeAll();
    imageOutline.current.removeAll();
    cachedMarkers.current?.removeAll();
    if (mode !== "spherex") return;
    if (!product && ready && snapshot && snapshot.id === snapshotId && requestId === catalogRequest) {
      imageOutline.current.addFootprints(snapshot.coverage.polygons.filter((points) => points.length >= 3).map(line));
    }
    if (regionCenter) regionOutline.current.addFootprints([line(regionFootprint(...regionCenter, regionSize))]);
    const outlined = product ? productInfo?.result.region : viewingRegion;
    if (outlined)
      regionOutline.current.addFootprints([line(regionFootprint(outlined.ra, outlined.dec, outlined.size_deg))]);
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
  }, [
    initialized,
    regionCenter,
    regionSize,
    viewingRegion,
    productInfo,
    cachedRegions,
    showCached,
    mode,
    ready,
    snapshot,
    snapshotId,
    requestId,
    catalogRequest,
    product,
  ]);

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
        const queue = resources.map((path) => `${data.layer}/${path}`);
        yield* Effect.forEach(queue, preload, { concurrency: 6, discard: true });
        if (disposed) return;
        for (const name of layerNames.current) view.removeImageLayer(name);
        layerNames.current = [];
        const name = `snapshot-${data.id}-${crypto.randomUUID()}`;
        const image = yield* Effect.callback<Survey, DataError>((resume, signal) => {
          const image = api.imageHiPS(new URL(data.layer, window.location.origin).href, {
            name: "SPHEREx Latest Available",
            imgFormat: "png",
            opacity: 0,
            successCallback: (survey: Survey) => {
              survey.setOpacity(0);
              if (disposed || signal.aborted) window.setTimeout(() => view.removeImageLayer(name), 0);
              resume(Effect.succeed(survey));
            },
            errorCallback: () => {
              view.removeImageLayer(name);
              resume(
                Effect.fail(
                  new DataError({
                    message: "A snapshot layer could not be loaded. Please try again.",
                    status: 503,
                  }),
                ),
              );
            },
          });
          view.setOverlayImageLayer(image, name);
          return Effect.sync(() => view.removeImageLayer(name));
        }).pipe(
          Effect.timeout("15 seconds"),
          Effect.onExit((exit) =>
            Exit.isFailure(exit)
              ? Effect.sync(() => {
                  view.removeImageLayer(name);
                })
              : Effect.void,
          ),
        );
        if (disposed) {
          view.removeImageLayer(name);
          return;
        }
        layers.current = [image];
        layerNames.current = [name];
        frame.current = data;
        choices.current = { ...choices.current, freq: data.freq, snapshot: data.id };
        setFreq(data.freq);
        setSnapshot(data);
        image.setOpacity(choices.current.product ? 0 : 1);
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
                  error instanceof DataError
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
    layers.current.forEach((layer) => layer.setOpacity(mode === "spherex" && requestId && ready && !product ? 1 : 0));
  }, [ready, mode, requestId, product]);

  const selectedProductId = product?.id;
  const selectedProductChannel = product?.channel;
  useEffect(() => {
    if (!initialized || mode !== "spherex" || !selectedProductId) return;
    const api = library.current;
    const view = map.current;
    if (!api || !view) return;
    let disposed = false;
    const name = `product-${selectedProductId}-${crypto.randomUUID()}`;
    // oxlint-disable-next-line react/set-state-in-effect -- The selected external image is being replaced.
    setProductInfo(null);
    setProductMessage("Loading spectral product…");
    const cancel = Effect.runCallback(
      Effect.gen(function* () {
        const job = yield* getJson(
          ProductRequest,
          `/api/sky/products/${selectedProductId}`,
          "This spectral product is unavailable.",
        );
        const image = productImage(job, selectedProductChannel);
        if (!image)
          return yield* Effect.fail(
            new DataError({ message: "This product or channel has no available image.", status: 404 }),
          );
        yield* preload(image.url);
        if (disposed) return;
        const survey = yield* Effect.callback<Survey, DataError>((resume, signal) => {
          const layer = api.image(new URL(image.url, window.location.origin).href, {
            name: "SPHEREx Spectral Product",
            imgFormat: "png",
            wcs: image.wcs,
            successCallback: (_ra: number, _dec: number, _fov: number, result?: Survey) => {
              if (disposed || signal.aborted) window.setTimeout(() => view.removeImageLayer(name), 0);
              resume(Effect.succeed(result ?? layer));
            },
            errorCallback: () =>
              resume(Effect.fail(new DataError({ message: "The product image could not be loaded.", status: 503 }))),
          });
          view.setOverlayImageLayer(layer, name);
          return Effect.sync(() => view.removeImageLayer(name));
        }).pipe(
          Effect.timeout("15 seconds"),
          Effect.onExit((exit) =>
            Exit.isFailure(exit) ? Effect.sync(() => view.removeImageLayer(name)) : Effect.void,
          ),
        );
        if (disposed) {
          view.removeImageLayer(name);
          return;
        }
        survey.setOpacity(1);
        viewing.current = image.result.region;
        view.setFoVRange(0.01, maxFov(choices.current.projection, image.result.region.size_deg));
        setProductInfo(image);
        setProductMessage("");
        if (image.selected && selectedProductChannel === undefined) {
          choices.current.product_channel = image.selected.index;
          updateUrl();
        }
        if (lastProduct.current !== selectedProductId) {
          lastProduct.current = selectedProductId;
          const { ra, dec, size_deg } = image.result.region;
          fly({ ra, dec, fov: Math.max(0.1, size_deg * 2) });
        }
      }).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.sync(() => {
                if (!disposed) {
                  const error = Cause.squash(cause);
                  setProductMessage(
                    error instanceof DataError ? error.message : "The product image could not be loaded.",
                  );
                }
              }),
        ),
      ),
    );
    return () => {
      disposed = true;
      cancel();
      view.removeImageLayer(name);
    };
  }, [initialized, mode, selectedProductId, selectedProductChannel, productAttempt, fly]);

  useEffect(() => {
    if (!initialized) return;
    for (const [name, colors] of Object.entries(COMPARE_COLORMAPS)) map.current?.addColormap(name, colors);
  }, [initialized]);

  const loadedSnapshot = ready && snapshot && snapshot.id === snapshotId ? snapshot.id : undefined;
  const comparisonKey =
    mode === "spherex" && requestId && loadedSnapshot
      ? `${requestId}/${loadedSnapshot}/${attempt}/${comparisonAttempt}`
      : "";
  const comparisonState = comparisons?.key === comparisonKey ? comparisons : null;
  const currentDates =
    comparisonState?.data?.snapshots.filter((item) => item.request_id !== requestId && item.freq === freq) ?? [];
  const localDates =
    requestId &&
    catalogRequest === requestId &&
    loadedSnapshot &&
    catalog.snapshots.some((item) => item.id === loadedSnapshot)
      ? catalog.snapshots.filter((item) => item.freq === freq)
      : [];
  const requestedComparison =
    comparisonState?.data &&
    compare.snapshot &&
    compare.snapshot.toLowerCase() !== loadedSnapshot?.toLowerCase() &&
    !isComparisonAllowed(loadedSnapshot, compare.snapshot, localDates, currentDates)
      ? compare.snapshot
      : undefined;
  const lookupKey = requestedComparison ? `${comparisonKey}/${requestedComparison.toLowerCase()}` : "";
  const lookupState = comparisonLookup?.key === lookupKey ? comparisonLookup : null;
  const lookupEnabled = compare.mode !== "off";
  const compatibleDates = comparisonDates(currentDates, requestedComparison, lookupState?.data?.requested).filter(
    (item) => item.request_id !== requestId && item.freq === freq,
  );

  useEffect(() => {
    if (!comparisonKey || !requestId || !loadedSnapshot) return;
    let disposed = false;
    const params = new URLSearchParams({ snapshot: loadedSnapshot });
    const cancel = Effect.runCallback(
      getJson(
        ComparisonCatalogSchema,
        `/api/sky/region-requests/${requestId}/comparisons?${params}`,
        "Other cached dates are temporarily unavailable.",
      ).pipe(
        Effect.tap((data) =>
          Effect.sync(() => {
            if (!disposed) setComparisons({ key: comparisonKey, data });
          }),
        ),
        Effect.catch((error) =>
          Effect.sync(() => {
            if (!disposed) setComparisons({ key: comparisonKey, error: error.message });
          }),
        ),
      ),
    );
    return () => {
      disposed = true;
      cancel();
    };
  }, [comparisonKey, requestId, loadedSnapshot]);

  useEffect(() => {
    if (!lookupEnabled || !lookupKey || !requestId || !loadedSnapshot || !requestedComparison || lookupState) return;
    let disposed = false;
    const params = new URLSearchParams({ snapshot: loadedSnapshot, compare_snapshot: requestedComparison });
    const cancel = Effect.runCallback(
      getJson(
        ComparisonCatalogSchema,
        `/api/sky/region-requests/${requestId}/comparisons?${params}`,
        "The shared comparison date is temporarily unavailable.",
      ).pipe(
        Effect.tap((data) =>
          Effect.sync(() => {
            if (!disposed) setComparisonLookup({ key: lookupKey, data });
          }),
        ),
        Effect.catch((error) =>
          Effect.sync(() => {
            if (!disposed) setComparisonLookup({ key: lookupKey, error: error.message });
          }),
        ),
      ),
    );
    return () => {
      disposed = true;
      cancel();
    };
  }, [lookupEnabled, lookupKey, requestId, loadedSnapshot, requestedComparison, lookupState]);

  const compareSnapshot =
    mode === "spherex" &&
    compare.mode !== "off" &&
    isComparisonAllowed(loadedSnapshot, compare.snapshot, localDates, compatibleDates)
      ? compare.snapshot
      : undefined;
  useEffect(() => {
    const api = library.current;
    const view = map.current;
    let disposed = false;
    let failed = false;
    let names: string[] = [];
    let images: Survey[] = [];
    const clear = () => {
      for (const name of names) view?.removeImageLayer(name);
      if (compareLayers.current === images) compareLayers.current = [];
    };
    // oxlint-disable-next-line react/set-state-in-effect -- Image layer callbacks update external readiness.
    setCompareReady(false);
    setCompareMessage("");
    if (!api || !view || !loadedSnapshot || !compareSnapshot || compareSnapshot === loadedSnapshot) return;
    const cancel = Effect.runCallback(
      getJson(MapSnapshot, `/api/sky/snapshots/${compareSnapshot}`, "The comparison date could not be loaded.").pipe(
        Effect.tap((data) =>
          Effect.sync(() => {
            if (disposed) return;
            const name = `compare-${data.id}-${crypto.randomUUID()}`;
            names = [name];
            const image = api.imageHiPS(new URL(data.layer, window.location.origin).href, {
              name: "SPHEREx Comparison Date",
              imgFormat: "png",
              opacity: 0,
              successCallback: (survey: Survey) => {
                survey.setOpacity(0);
                if (disposed || failed) {
                  window.setTimeout(() => view.removeImageLayer(name), 0);
                  return;
                }
                setCompareReady(true);
              },
              errorCallback: () => {
                if (disposed || failed) return;
                failed = true;
                setCompareReady(false);
                setCompareMessage("The comparison date could not be loaded. Select another date or mode to retry.");
                clear();
              },
            });
            images = [image];
            view.setOverlayImageLayer(image, name);
            compareLayers.current = images;
          }),
        ),
        Effect.catch((error) =>
          Effect.sync(() => {
            if (!disposed) setCompareMessage(error.message);
          }),
        ),
      ),
    );
    return () => {
      disposed = true;
      cancel();
      clear();
    };
  }, [compareSnapshot, loadedSnapshot]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Exposure images belong to the selected generation.
    setShowExposures(false);
  }, [requestId, snapshotId, mode]);

  useEffect(() => {
    if (compare.mode !== "blink" || !compareReady || !ready || mode !== "spherex" || reducedMotion) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setBlinkOn((value) => !value);
    }, BLINK_MS);
    return () => window.clearInterval(timer);
  }, [compare.mode, compareReady, ready, mode, reducedMotion]);

  useEffect(() => {
    const visible = mode === "spherex" && Boolean(requestId) && ready && !product;
    const comparing = visible && compareReady ? compare : DEFAULT_COMPARE;
    const styles = layerStyles(display, comparing, blinkOn);
    const [low, high] = displayCuts(display);
    for (const layer of layers.current) {
      layer.setColormap(styles.a.colormap, { stretch: display.stretch, reversed: styles.a.reversed });
      layer.setCuts(low, high);
      layer.setOpacity(visible ? styles.a.opacity : 0);
    }
    for (const layer of compareLayers.current) {
      layer.setColormap(styles.b.colormap, { stretch: display.stretch, reversed: styles.b.reversed });
      layer.setCuts(low, high);
      layer.setBlendingConfig(styles.b.additive);
      layer.setOpacity(visible ? styles.b.opacity : 0);
    }
  }, [display, compare, compareReady, blinkOn, ready, mode, requestId, snapshot, product]);

  const applyProjection = (value: MapSearch["projection"], fov: number) => {
    const maximum = maxFov(value, viewing.current?.size_deg);
    const bounded = Math.min(fov, maximum);
    choices.current.projection = value;
    setProjection(value);
    const view = map.current;
    if (view) {
      view.stopAnimation();
      view.setFoVRange(0.01, maximum);
      view.setProjection(value);
      view.setFoV(bounded);
    }
    camera.current = { ...camera.current, fov: bounded };
    layoutLabels.current?.();
    updateUrl();
  };

  useEffect(() => {
    const restore = () => {
      setTour(null);
      const search = parseMapSearch(Object.fromEntries(new URL(window.location.href).searchParams));
      const reloadCatalog = search.request === choices.current.request && search.snapshot !== choices.current.snapshot;
      if (search.request !== choices.current.request) {
        stopSelection();
        setAnalysisOpen(false);
      }
      if (search.mode === "explore" || search.request !== choices.current.request) focusRegion(null);
      else if (choices.current.product && !search.product && viewingRegion) focusRegion(viewingRegion);
      if (search.request !== choices.current.request || search.snapshot !== choices.current.snapshot) {
        setReady(false);
        setSnapshot(null);
        frame.current = null;
      }
      choices.current = {
        freq: search.freq || WAVELENGTHS[0],
        region: search.region,
        request: search.request,
        product: search.product,
        product_channel: search.product_channel,
        snapshot: search.snapshot,
        candidate: search.candidate,
        mode: search.mode,
        labels: search.labels,
        projection: search.projection,
        compare: search.compare === "off" ? undefined : search.compare,
        compare_snapshot: search.compare_snapshot,
        compare_fade: search.compare === "fade" ? search.compare_fade : undefined,
        overlays: search.overlays,
      };
      setLabels(search.labels);
      setOverlays({ gaia: search.overlays.includes("gaia"), wise: search.overlays.includes("wise") });
      setCompare({ mode: search.compare, snapshot: search.compare_snapshot, fade: search.compare_fade });
      if (search.mode === "explore") {
        stopSelection();
        setAnalysisOpen(false);
        setSelectionVersion(0);
        setRegionCenter(null);
        setShowCached(false);
      }
      setMode(search.mode);
      camera.current = startingCamera(search);
      map.current?.gotoRaDec(camera.current.ra, camera.current.dec);
      applyProjection(search.projection, camera.current.fov);
      setFreq(search.freq || WAVELENGTHS[0]);
      if (search.product) {
        viewing.current = null;
        map.current?.setFoVRange(0.01, PROJECTION_FOV[search.projection]);
      }
      setProduct(search.product ? { id: search.product, channel: search.product_channel } : null);
      setRequestId(search.request || undefined);
      setSnapshotId(search.snapshot);
      setCandidateId(search.candidate);
      if (reloadCatalog) setAttempt((value) => value + 1);
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  });

  const closeGuide = (value: MapSearch["mode"]) => {
    rememberWalkthrough(guideStorage(), value);
    setGuide((current) => ({ ...current, [value]: false }));
  };
  const switchMode = (value: MapSearch["mode"]) => {
    if (value === "spherex") walkthroughAction("switch-spherex");
    // An open walkthrough follows the mode so its guidance matches the visible controls.
    setTour((current) => (current ? { ...current, mode: value } : null));
    if (tour) closeGuide(value);
    if (value === "explore") {
      if (choices.current.product) closeProduct(false);
      focusRegion(null);
      stopSelection();
      setAnalysisOpen(false);
      setRegionsOpen(false);
      setSelectionVersion(0);
      setRegionCenter(null);
      setShowCached(false);
    }
    choices.current.mode = value;
    setMode(value);
  };
  const startTour = (value: MapSearch["mode"]) => {
    closeGuide(value);
    switchMode(value);
    setTour({ mode: value, id: Date.now() });
  };
  const switchProjection = (value: MapSearch["projection"]) => {
    if (value === choices.current.projection) return;
    const fov = camera.current.fov;
    applyProjection(value, fov >= PROJECTION_FOV[choices.current.projection] ? PROJECTION_FOV[value] : fov);
    walkthroughAction("projection-change");
  };
  const showWholeSky = () => fly({ ...WHOLE_SKY, fov: PROJECTION_FOV[choices.current.projection] });
  const zoomTo = (fov: number) =>
    map.current?.setFoV(Math.max(0.01, Math.min(maxFov(choices.current.projection, viewing.current?.size_deg), fov)));
  const zoom = (factor: number) => zoomTo(camera.current.fov * factor);
  const openRegion = (value: RegionRequest | CachedRegion, activate = true) => {
    if (choices.current.product && activate) closeProduct(false);
    const id = "request_id" in value ? value.request_id : value.id;
    const region = "region_id" in value ? value.region_id : value.id;
    const newest = [...value.snapshots].sort((a, b) => b.cutoff_at.localeCompare(a.cutoff_at))[0];
    const sameRequest = choices.current.request === id;
    if (activate && !sameRequest && (viewing.current || choices.current.request)) leaveRegion(false);
    if (!sameRequest) {
      selectCandidate(undefined);
      setCompare(DEFAULT_COMPARE);
      setAnalysisOpen(false);
    }
    choices.current = {
      ...choices.current,
      request: id,
      region,
      mode: activate ? "spherex" : choices.current.mode,
      freq: value.parameters.freq,
      snapshot: newest?.id,
      compare: sameRequest ? choices.current.compare : undefined,
      compare_snapshot: sameRequest ? choices.current.compare_snapshot : undefined,
      compare_fade: sameRequest ? choices.current.compare_fade : undefined,
    };
    regionGeneration.current = {
      request: id,
      generation: "published_generation_id" in value ? value.published_generation_id : undefined,
    };
    setRequestId(id);
    if (choices.current.mode === "spherex" && !choices.current.product) focusRegion(value.parameters);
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
      setRegionCenter(null);
      setRegionSize(size_deg);
      fly({ ra, dec, fov: Math.max(0.1, size_deg * 2) });
    }
    if (sameRequest) setAttempt((current) => current + 1);
    updateUrl();
  };
  const updateRegion = (value: RegionRequest) => {
    if (value.id !== choices.current.request) return;
    if (choices.current.mode === "spherex" && (choices.current.product || !viewing.current)) {
      if (choices.current.product) setViewingRegion(value.parameters);
      else focusRegion(value.parameters);
    }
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
  const leaveRegion = (recenter = true) => {
    walkthroughAction("region-exit");
    if (choices.current.product) closeProduct(false);
    focusRegion(null);
    clearObject();
    selectCandidate(undefined);
    stopSelection();
    setAnalysisOpen(false);
    choices.current = {
      ...choices.current,
      request: undefined,
      region: undefined,
      snapshot: undefined,
      compare: undefined,
      compare_snapshot: undefined,
      compare_fade: undefined,
    };
    setCompare(DEFAULT_COMPARE);
    regionGeneration.current = {};
    setRequestId(undefined);
    setSnapshotId(undefined);
    setPendingSnapshot(undefined);
    setRegionCenter(null);
    setReady(false);
    setSnapshot(null);
    frame.current = null;
    layers.current.forEach((layer) => layer.setOpacity(0));
    if (recenter) showWholeSky();
    updateUrl();
    if (recenter) container.current?.focus({ preventScroll: true });
  };
  const previewRegion = (center: [number, number], size: number) => {
    const current = viewing.current;
    const changed = Boolean(
      current && (current.ra % 360 !== center[0] % 360 || current.dec !== center[1] || current.size_deg !== size),
    );
    if (changed || choices.current.product) leaveRegion(false);
    setRegionCenter(center);
    setRegionSize(size);
    const view = map.current;
    if (view && !inView(view, ...center, size)) fly({ ra: center[0], dec: center[1], fov: Math.max(0.1, size * 2) });
  };
  const openContextMenu = (x?: number, y?: number) => {
    const view = map.current;
    const bounds = container.current?.getBoundingClientRect();
    if (!view || !bounds) return;
    const left = x ?? bounds.left + bounds.width / 2;
    const top = y ?? bounds.top + bounds.height / 2;
    const position = worldAt(view, left - bounds.left, top - bounds.top);
    setCopyMessage("");
    setContextMenu(position ? { x: left, y: top, position } : null);
  };
  const keys = (event: KeyboardEvent) => {
    const view = map.current;
    if (!view) return;
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      openContextMenu();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (candidateId) {
        selectCandidate(undefined);
        return;
      }
      if (product && !selecting.current && !identifying.current) {
        closeProduct();
        return;
      }
      if (!selecting.current && !identifying.current && !object && viewing.current) {
        leaveRegion();
        return;
      }
      stopSelection();
      clearObject();
      selectCandidate(undefined);
      return;
    }
    if (selecting.current && event.key === "Enter") {
      event.preventDefault();
      finishSelection(...view.getRaDec());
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
  const index = timelineIndex(
    timeline,
    pendingSnapshot || snapshotId,
    pendingSnapshot ? undefined : snapshot?.cutoff_at,
  );
  const dateIds = timeline.map((row) => row.id).join(",");
  const dateOptions = [
    ...timeline,
    ...compatibleDates.filter((item) => !timeline.some((local) => local.id === item.id)),
  ].sort((a, b) => a.cutoff_at.localeCompare(b.cutoff_at));
  const comparisonDateIds = dateOptions.map((row) => row.id).join(",");
  useEffect(() => {
    if (compare.mode === "off" || !loadedSnapshot) return;
    if (compare.snapshot && compare.snapshot.toLowerCase() !== loadedSnapshot.toLowerCase()) return;
    const ids = comparisonDateIds ? comparisonDateIds.split(",") : [];
    const position = ids.findIndex((id) => id.toLowerCase() === loadedSnapshot.toLowerCase());
    const nearest = ids[position - 1] ?? ids[position + 1];
    if (!nearest && (!comparisonState || comparisonState.error)) return;
    // oxlint-disable-next-line react/set-state-in-effect -- A comparison needs a distinct authorized snapshot.
    setCompare((value) => (nearest ? { ...value, snapshot: nearest } : { ...value, mode: "off" }));
  }, [compare.mode, compare.snapshot, loadedSnapshot, comparisonDateIds, comparisonState]);
  const loading = message === "Loading Sky Viewer…" || message === "Loading SPHEREx Snapshot…";
  const viewActions = (
    <div className="flex shrink-0 gap-2" role="group" aria-label="Region Actions">
      <Button
        variant="outline"
        size="sm"
        aria-label="Escape Region"
        aria-keyshortcuts="Escape"
        data-walkthrough="region-exit"
        onClick={() => {
          if (product) {
            walkthroughAction("region-exit");
            closeProduct();
          } else leaveRegion();
          container.current?.focus({ preventScroll: true });
        }}
      >
        <LogOutIcon /> Escape
      </Button>
      <Button
        variant="outline"
        size="sm"
        aria-label="Share View"
        title="Copy View Link"
        data-walkthrough="share"
        onClick={() => void copyView()}
      >
        <Share2Icon /> Share
      </Button>
    </div>
  );

  const openRegionsFromAnalysis = () => {
    setAnalysisOpen(false);
    setRegionsTab(viewingRegion ? "regions" : "new");
    setRegionsOpen(true);
  };
  return (
    <main
      className="dark sky-viewer relative h-svh overflow-hidden bg-[#030816] text-foreground"
      data-details={Boolean(object) || undefined}
      data-analysis={mode === "spherex" || undefined}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented && candidateId) {
          event.preventDefault();
          selectCandidate(undefined);
          return;
        }
        if (
          event.key === "Escape" &&
          !event.defaultPrevented &&
          viewing.current &&
          !selecting.current &&
          !identifying.current &&
          !object &&
          !(event.target as HTMLElement).closest("input, textarea, [contenteditable=true]")
        ) {
          event.preventDefault();
          if (choices.current.product) closeProduct();
          else leaveRegion();
        }
      }}
    >
      <h1 className="sr-only">Skywander Sky Viewer</h1>
      <div
        ref={container}
        className="sky-map absolute inset-0"
        data-identifying={pointer || selectingRegion || undefined}
        role="region"
        aria-label="Sky Viewer"
        data-walkthrough="sky"
        aria-describedby="map-instructions"
        tabIndex={0}
        onKeyDown={keys}
        onMouseDownCapture={(event) => {
          if (event.button === 2) event.stopPropagation();
        }}
        onContextMenuCapture={(event) => {
          event.preventDefault();
          // Aladin's canvas opens its default menu even with showContextMenu disabled.
          event.stopPropagation();
          openContextMenu(event.clientX, event.clientY);
        }}
      />
      {contextMenu && (
        <DropdownMenu open onOpenChange={(open) => !open && setContextMenu(null)}>
          <DropdownMenuTrigger
            aria-hidden="true"
            tabIndex={-1}
            className="pointer-events-none fixed size-0"
            style={{ left: contextMenu.x, top: contextMenu.y }}
          />
          <DropdownMenuContent
            aria-label="Sky Position Actions"
            className="dark w-64 p-1.5"
            sideOffset={0}
            finalFocus={() => {
              container.current?.focus({ preventScroll: true });
              return false;
            }}
          >
            <DropdownMenuGroup>
              <DropdownMenuLabel>
                RA {contextMenu.position[0].toFixed(6)}° · Dec {contextMenu.position[1].toFixed(6)}°
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="min-h-9 gap-2 px-2"
                onClick={() => {
                  stopSelection();
                  lookupPosition(...contextMenu.position);
                }}
              >
                <SearchIcon /> Identify Here
              </DropdownMenuItem>
              <DropdownMenuItem
                className="min-h-9 gap-2 px-2"
                onClick={() =>
                  fly({ ra: contextMenu.position[0], dec: contextMenu.position[1], fov: camera.current.fov })
                }
              >
                <CrosshairIcon /> Center Here
              </DropdownMenuItem>
              <DropdownMenuItem
                className="min-h-9 gap-2 px-2"
                closeOnClick={false}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(
                      contextMenu.position.map((value) => value.toFixed(6)).join(" "),
                    );
                    setCopyMessage("Coordinates Copied");
                  } catch {
                    setCopyMessage("Copy Failed. Try Again.");
                  }
                }}
              >
                <CopyIcon /> <span aria-live="polite">{copyMessage || "Copy Coordinates"}</span>
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <header className="sky-toolbar">
        <div className="sky-navigation">
          <SkyMenu
            mode={mode}
            onModeChange={switchMode}
            onWalkthrough={initialized ? startTour : undefined}
            walkthroughActive={Boolean(tour)}
            projection={projection}
            onProjectionChange={initialized ? switchProjection : undefined}
            onShare={initialized && !viewingRegion && !product ? () => void copyView() : undefined}
          />
        </div>
        <form
          role="search"
          aria-label="Object Search"
          data-walkthrough="object-search"
          aria-busy={objectBusy}
          className="sky-search relative w-full min-w-0"
          onSubmit={(event) => {
            event.preventDefault();
            if (showSuggestions && suggestions[activeSuggestion]) {
              selectSuggestion(suggestions[activeSuggestion]);
              return;
            }
            if (!query.trim() || !library.current) return;
            if (objectBusy) return;
            setSuggestionsOpen(false);
            lookupObject(resolveObject(library.current, query.trim()), true, undefined, query.trim());
          }}
        >
          <label htmlFor="object-search" className="sr-only">
            Search for a Star, Galaxy, Celestial Object, or Constellation
          </label>
          {objectBusy ? (
            <LoaderCircleIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3.5 -mt-2 size-4 animate-spin text-primary motion-reduce:animate-none"
            />
          ) : (
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3.5 -mt-2 size-4 text-muted-foreground"
            />
          )}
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
            className="h-10 w-full min-w-0 rounded-xl border border-input bg-background py-2 pr-3 pl-10 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50 sm:text-sm"
          />
          {showSuggestions && (
            <div className="absolute inset-x-0 top-full z-20 mt-2 overflow-hidden rounded-lg border bg-background shadow-lg">
              {!searching && (
                <p id="sky-suggestions-title" className="px-4 pt-3 pb-1 text-xs font-medium text-muted-foreground">
                  Good Places to Start
                </p>
              )}
              <ul
                id="sky-suggestions"
                ref={suggestionList}
                role="listbox"
                aria-label="Sky Search Suggestions"
                className="max-h-[min(50svh,21rem)] overflow-y-auto overscroll-contain p-1"
              >
                {suggestions.map((found, index) => (
                  <li
                    key={`${found.name}-${found.ra}`}
                    id={`sky-suggestion-${index}`}
                    role="option"
                    aria-selected={activeSuggestion === index}
                    data-picture={!searching || undefined}
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={() => selectSuggestion(found)}
                    className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-3 py-1.5 text-sm hover:bg-muted aria-selected:bg-muted data-picture:px-2"
                  >
                    {searching ? (
                      <span
                        aria-hidden="true"
                        className="size-2 shrink-0 rounded-full bg-muted-foreground"
                        style={{ backgroundColor: typeColor(found.type) }}
                      />
                    ) : (
                      <span aria-hidden="true" className="w-13 shrink-0 overflow-hidden rounded-md">
                        <ObjectPreview object={found} compact />
                      </span>
                    )}
                    <span className="min-w-0 flex-1 break-words">{found.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{found.type}</span>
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
          <div className="sky-actions flex items-center gap-3">
            <nav className="sky-mode" aria-label="Viewer Mode">
              <Button
                variant="ghost"
                aria-label="Free Exploration"
                aria-pressed={mode === "explore"}
                onClick={() => switchMode("explore")}
              >
                <CompassIcon aria-hidden="true" /> Explore
              </Button>
              <Button
                variant="ghost"
                aria-label="SPHEREx Analysis"
                aria-pressed={mode === "spherex"}
                data-walkthrough="spherex-mode"
                onClick={() => switchMode("spherex")}
              >
                <TelescopeIcon aria-hidden="true" /> SPHEREx
              </Button>
            </nav>
            <ButtonGroup aria-label="Display Controls">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-label="Identify Object"
                      data-walkthrough="identify"
                      aria-pressed={pointer}
                      className="aria-pressed:bg-primary/15 aria-pressed:text-primary"
                      disabled={!initialized || objectBusy}
                      onClick={() => {
                        stopSelection();
                        identifying.current = !pointer;
                        setPointer(!pointer);
                        setObjectMessage("");
                        if (!pointer) {
                          container.current?.focus({ preventScroll: true });
                          walkthroughAction("identify-open");
                        }
                      }}
                    />
                  }
                >
                  <CrosshairIcon />
                </TooltipTrigger>
                <TooltipContent className="dark" side="bottom">
                  Identify Object
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="outline"
                      size="icon"
                      aria-label="Grid"
                      aria-pressed={grid}
                      className="aria-pressed:bg-primary/15 aria-pressed:text-primary"
                      onClick={() => {
                        setGrid(!grid);
                        if (grid) map.current?.hideCooGrid();
                        else map.current?.showCooGrid();
                      }}
                    />
                  }
                >
                  <Grid2X2Icon />
                </TooltipTrigger>
                <TooltipContent className="dark" side="bottom" sideOffset={8}>
                  {grid ? "Hide Grid" : "Show Grid"}
                </TooltipContent>
              </Tooltip>
            </ButtonGroup>
          </div>
        </TooltipProvider>
      </header>
      {initialized &&
        guide[mode] &&
        !tour &&
        !viewingRegion &&
        !object &&
        !objectBusy &&
        !objectMessage &&
        !pointer &&
        !selectingRegion && (
          <SkyGuide
            atOpening={atOpening}
            mode={mode}
            onClose={() => closeGuide(mode)}
            onSelect={selectSuggestion}
            onWalkthrough={() => startTour(mode)}
            onWholeSky={() => {
              // The whole sky sits in the middle of a phone, where this card would cover half of it.
              if (window.matchMedia(PHONE).matches) setGuide((current) => ({ ...current, explore: false }));
              showWholeSky();
            }}
            onNewRegion={() => {
              setRegionsTab("new");
              setRegionsOpen(true);
            }}
            onOpenRegion={openRegion}
            regions={cachedRegions}
            regionsBusy={regionDirectory.busy}
          />
        )}
      {selectingRegion && (
        <div className="sky-selection" role="status">
          <CrosshairIcon aria-hidden="true" className="size-5 shrink-0 text-primary" />
          <p>
            <strong className="block text-sm">Choose a Region Center</strong>
            <span className="text-xs text-muted-foreground">
              Click the sky, or focus the map and press Enter. Escape cancels.
            </span>
          </p>
        </div>
      )}
      {mode === "spherex" && product && (
        <section aria-label="Viewing Spectral Product" className="sky-region-focus">
          <div className="text-xs leading-5" role="status">
            <p className="font-medium">
              {productInfo?.result.kind === "cube"
                ? `DR1 Channel ${productInfo.selected?.number ?? ""}`
                : productInfo?.result.kind === "rgb"
                  ? "False-Color Composite"
                  : productInfo?.result.kind === "difference"
                    ? "Calibrated Exposure Difference"
                    : "Spectral Product"}
            </p>
            <p className="text-muted-foreground tabular-nums">
              {productMessage ||
                (productInfo
                  ? `RA ${productInfo.result.region.ra.toFixed(3)}°, Dec ${productInfo.result.region.dec.toFixed(3)}° · ${productInfo.result.region.size_deg}°`
                  : "Loading…")}
            </p>
            {productMessage && !productMessage.startsWith("Loading") && (
              <Button variant="outline" size="sm" onClick={() => setProductAttempt((value) => value + 1)}>
                Retry Image
              </Button>
            )}
          </div>
          {viewActions}
        </section>
      )}
      {mode === "spherex" && viewingRegion && !product && (
        <section aria-label="Viewing SPHEREx Region" className="sky-region-focus">
          <div className="text-xs leading-5" role="status">
            <p className="text-sm font-medium">
              {targetName(viewingRegion) ? `Viewing ${targetName(viewingRegion)}` : "Viewing SPHEREx Region"}
            </p>
            <p className="text-muted-foreground tabular-nums">
              RA {viewingRegion.ra.toFixed(3)}°, Dec {viewingRegion.dec.toFixed(3)}° · {viewingRegion.size_deg}°
            </p>
          </div>
          {viewActions}
        </section>
      )}
      {notice && dismissedNotice !== notice.kind && (
        <section
          aria-label="Catalog overlay notice"
          className="sky-overlay-notice"
          data-below-region={mode === "spherex" && Boolean(viewingRegion)}
        >
          <p role="status" className="text-xs leading-5 font-medium">
            {notice.text}
          </p>
          <Button variant="outline" size="sm" className="shrink-0" onClick={() => zoomTo(notice.targetFov)}>
            <ZoomInIcon /> Zoom In
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-8 shrink-0"
            aria-label="Dismiss overlay notice"
            onClick={() => setDismissedNotice(notice.kind)}
          >
            <XIcon />
          </Button>
        </section>
      )}
      <ButtonGroup className="sky-tools absolute bottom-4 left-4 z-10" aria-label="Sky Panels">
        {mode === "explore" && (
          <SkyLibrary
            initialized={initialized}
            open={libraryOpen}
            onOpenChange={setLibraryOpen}
            onSelect={selectSuggestion}
          />
        )}
        <SkyLayers
          initialized={initialized}
          labels={labels}
          mode={mode}
          overlays={overlays}
          overlayStatus={overlayStatus}
          setLabels={setLabels}
          setOverlays={setOverlays}
          setShowCached={setShowCached}
          setShowCandidates={setShowCandidates}
          showCached={showCached}
          showCandidates={showCandidates}
        />
        {mode === "spherex" && (
          <AtlasRegions
            initialized={initialized}
            requestId={requestId}
            center={regionCenter}
            size={regionSize}
            open={regionsOpen}
            onOpenChange={setRegionsOpen}
            tab={regionsTab}
            onTabChange={setRegionsTab}
            selecting={selectingRegion}
            selectionVersion={selectionVersion}
            candidates={candidateData}
            candidateError={candidateError}
            directory={regionDirectory}
            onPreview={previewRegion}
            getView={getView}
            resolveName={(name) =>
              library.current
                ? resolveObject(library.current, name)
                : Effect.fail(new DataError({ message: "The map is still loading.", status: 503 }))
            }
            onSelectMap={() => {
              if (viewing.current || choices.current.product) leaveRegion(false);
              clearObject();
              stopSelection();
              selecting.current = true;
              setSelectingRegion(true);
              container.current?.focus({ preventScroll: true });
            }}
            onCancelSelect={() => {
              stopSelection();
              container.current?.focus({ preventScroll: true });
            }}
            onOpen={openRegion}
            onDetached={(value, previousRequest) => {
              if ((choices.current.request || undefined) === previousRequest) openRegion(value, false);
            }}
            onUpdate={updateRegion}
          />
        )}
        {mode === "spherex" && (
          <AtlasAnalysis
            initialized={initialized}
            open={analysisOpen}
            onOpenChange={(open) => {
              if (open && selecting.current) stopSelection();
              setAnalysisOpen(open);
            }}
            region={viewingRegion}
            selecting={selectingRegion}
            running={{
              spectrum: measuring,
              candidates: candidateRunning,
              products: spectralRunning,
              view: Boolean(
                (comparisonKey && !comparisonState) ||
                (compare.mode !== "off" && ((lookupKey && !lookupState) || (!compareReady && !compareMessage))),
              ),
            }}
            tab={analysisTab}
            onTabChange={setAnalysisTab}
            onRegions={openRegionsFromAnalysis}
          >
            {{
              view: product ? (
                <div className="space-y-3 pt-4 text-sm">
                  <p className="text-muted-foreground">A spectral product is on the map.</p>
                  <Button variant="outline" onClick={() => closeProduct()}>
                    Return To Region
                  </Button>
                </div>
              ) : requestId && timeline.length > 0 ? (
                <AtlasDisplay
                  compare={compare}
                  current={timeline[index]}
                  dates={dateOptions}
                  display={display}
                  message={compareMessage}
                  comparisonLoading={Boolean(
                    (comparisonKey && !comparisonState) || (compare.mode !== "off" && lookupKey && !lookupState),
                  )}
                  comparisonError={comparisonState?.error ?? (compare.mode !== "off" ? lookupState?.error : "") ?? ""}
                  comparisonTruncated={comparisonState?.data?.truncated ?? false}
                  onRetryComparisons={() => setComparisonAttempt((value) => value + 1)}
                  onExposures={() => {
                    setCompare(DEFAULT_COMPARE);
                    selectCandidate(undefined);
                    setAnalysisOpen(false);
                    setShowExposures(true);
                    walkthroughAction("exposures-open");
                  }}
                  reducedMotion={reducedMotion}
                  setCompare={setCompare}
                  setDisplay={setDisplay}
                />
              ) : (
                <AnalysisEmpty
                  icon={ImagesIcon}
                  title="No Region Loaded"
                  hint="Load a region to compare its observation dates and adjust images."
                  onRegions={openRegionsFromAnalysis}
                />
              ),
              spectrum:
                requestId && viewingRegion ? (
                  <AtlasSpectrum
                    key={requestId}
                    initialDates={{ start: viewingRegion.start_date, end: viewingRegion.end_date }}
                    position={[viewingRegion.ra, viewingRegion.dec]}
                    onRunningChange={setMeasuring}
                  />
                ) : (
                  <AnalysisEmpty
                    icon={ChartSplineIcon}
                    title="No Region Loaded"
                    hint="Load a region to measure brightness across wavelengths and time."
                    onRegions={openRegionsFromAnalysis}
                  />
                ),
              candidates: (
                <AtlasCandidates
                  key={`${requestId}/${candidateData?.generation ?? "pending"}`}
                  requestId={requestId}
                  onRunningChange={setCandidateRunning}
                  hasRegion={Boolean(candidateKey)}
                  onRegions={openRegionsFromAnalysis}
                  data={candidateData}
                  error={candidateError}
                  selected={candidateId}
                  showInsufficient={showInsufficient}
                  setShowInsufficient={setShowInsufficient}
                  onRetry={() => setCandidateAttempt((value) => value + 1)}
                  onSelect={(candidate) => {
                    if (choices.current.product) closeProduct();
                    setAnalysisOpen(false);
                    setShowCandidates(true);
                    selectCandidate(candidate.id);
                    const [ra, dec] = candidateAnchor(candidate);
                    fly({ ra, dec, fov: Math.min(camera.current.fov, 0.3) });
                  }}
                />
              ),
              products: (
                <AtlasProducts
                  key={`${requestId ?? "sky"}/${viewingRegion ? "region" : "pending"}`}
                  active={analysisOpen && analysisTab === "products"}
                  onRegions={openRegionsFromAnalysis}
                  currentProduct={product?.id}
                  currentChannel={product?.channel}
                  region={viewingRegion}
                  onRunningChange={setSpectralRunning}
                  onView={openProduct}
                />
              ),
            }}
          </AtlasAnalysis>
        )}
      </ButtonGroup>
      {mode === "spherex" && showExposures && requestId && snapshotId && (
        <AtlasExposures
          key={`${requestId}/${snapshotId}`}
          requestId={requestId}
          snapshot={snapshotId}
          onClose={() => {
            setShowExposures(false);
            setAnalysisTab("view");
            setAnalysisOpen(true);
            walkthroughAction("exposures-closed");
          }}
        />
      )}
      {mode === "spherex" && candidatesVisible && selectedCandidate && candidatePoint && !investigating && (
        <AtlasCandidatePopup
          candidate={selectedCandidate}
          onInvestigate={() => {
            setCompare(DEFAULT_COMPARE);
            setInvestigating(true);
          }}
          run={candidateData?.run ?? null}
          notice={candidateData?.notice ?? CANDIDATE_NOTICE}
          position={candidatePoint}
          bounds={{ width: container.current?.clientWidth ?? 0, height: container.current?.clientHeight ?? 0 }}
          onClose={() => {
            selectCandidate(undefined);
            container.current?.focus({ preventScroll: true });
          }}
        />
      )}
      {mode === "spherex" &&
        candidatesVisible &&
        investigating &&
        selectedCandidate &&
        requestId &&
        candidateData?.run && (
          <AtlasCandidateInvestigation
            key={`${candidateData.run.generation}/${selectedCandidate.id}`}
            candidate={selectedCandidate}
            requestId={requestId}
            generation={candidateData.run.generation}
            onClose={() => {
              setInvestigating(false);
              container.current?.focus({ preventScroll: true });
            }}
          />
        )}
      <p role="status" className="sr-only">
        {selectedCandidate ? "Candidate details opened. This is a potential candidate, not a confirmed discovery." : ""}
      </p>
      <TooltipProvider>
        <ButtonGroup className="sky-zoom absolute right-4 bottom-4 z-10" aria-label="Zoom Controls">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="outline"
                  className={viewingRegion ? undefined : "px-3"}
                  size={viewingRegion ? "icon" : "default"}
                  aria-label={viewingRegion ? "Reset View" : undefined}
                  data-walkthrough="reset"
                  onClick={() => {
                    walkthroughAction("reset");
                    if (viewing.current) {
                      const { ra, dec, size_deg } = viewing.current;
                      fly({ ra, dec, fov: maxFov(choices.current.projection, size_deg) });
                    } else showWholeSky();
                  }}
                />
              }
            >
              {viewingRegion ? (
                <RotateCcwIcon />
              ) : (
                <>
                  <OrbitIcon /> Whole Sky
                </>
              )}
            </TooltipTrigger>
            <TooltipContent className="dark" side="top" sideOffset={8}>
              {viewingRegion ? "Reset View" : "Zoom Out to the Whole Sky"}
            </TooltipContent>
          </Tooltip>
          <Button variant="outline" size="icon" aria-label="Zoom In" onClick={() => zoom(0.8)}>
            <PlusIcon />
          </Button>
          <Button variant="outline" size="icon" aria-label="Zoom Out" onClick={() => zoom(1.25)}>
            <MinusIcon />
          </Button>
        </ButtonGroup>
      </TooltipProvider>
      <section
        className="map-objects"
        data-walkthrough="object-details"
        data-analysis={mode === "spherex" || undefined}
        data-timeline={(mode === "spherex" && timeline.length > 0) || undefined}
        hidden={!pointer && !objectMessage && !object && !objectBusy}
        aria-label="Find Celestial Objects"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            clearObject();
            container.current?.focus({ preventScroll: true });
          }
        }}
      >
        <ScrollArea key={object ? `${object.name}-${object.ra}` : "lookup"} className="max-h-[inherit]">
          <p id="object-instructions" className={pointer ? "px-5 py-4 text-sm" : "sr-only"}>
            {pointer
              ? "Click or tap anything to find out what it is. Enter checks the center, and Escape cancels."
              : "Select a map label or search suggestion to see its details."}
          </p>
          {objectMessage && (
            <div className="p-4">
              <div className="flex items-start gap-3">
                <InfoIcon
                  aria-hidden="true"
                  className={`mt-0.5 size-5 shrink-0 ${retryLookup ? "text-amber-300" : "text-muted-foreground"}`}
                />
                <div role="status" aria-live="polite" className="min-w-0 flex-1 text-sm leading-6">
                  {lookupName && (
                    <p className="font-medium break-words">
                      {retryLookup ? "Could Not Look Up" : "Could Not Find"} “{lookupName}”
                    </p>
                  )}
                  <p className={lookupName ? "text-muted-foreground" : undefined}>{objectMessage}</p>
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Close Object Message"
                  onClick={() => {
                    clearObject();
                    container.current?.focus({ preventScroll: true });
                  }}
                >
                  <XIcon />
                </Button>
              </div>
              {(retryLookup || (lookupName && mode === "explore")) && (
                <div className="mt-3 flex flex-wrap gap-2 pl-8">
                  {retryLookup && (
                    <Button variant="outline" className="h-9" onClick={retryLookup.run}>
                      <RotateCcwIcon /> Try Again
                    </Button>
                  )}
                  {lookupName && mode === "explore" && (
                    <Button
                      variant={retryLookup ? "ghost" : "outline"}
                      className="h-9"
                      onClick={() => {
                        clearObject();
                        setLibraryOpen(true);
                      }}
                    >
                      Browse the Library
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
          {objectBusy && !object && (
            <div className="flex items-start gap-3 p-4" aria-busy="true">
              <LoaderCircleIcon
                aria-hidden="true"
                className="mt-0.5 size-5 shrink-0 animate-spin text-primary motion-reduce:animate-none"
              />
              <div role="status" className="min-w-0 flex-1 text-sm leading-6">
                <p className="font-medium break-words">
                  {lookupName ? `Looking Up “${lookupName}”` : "Identifying This Spot"}
                </p>
                <p className="text-muted-foreground">Checking an outside catalog. This can take up to 15 seconds.</p>
              </div>
              <Button
                variant="outline"
                className="h-9"
                aria-label="Cancel Lookup"
                onClick={() => {
                  clearObject();
                  container.current?.focus({ preventScroll: true });
                }}
              >
                Cancel
              </Button>
            </div>
          )}
          {object && (
            <SkyObjectDetails
              key={`${object.name}-${object.ra}-${object.dec}`}
              object={object}
              onClose={() => {
                clearObject();
                container.current?.focus({ preventScroll: true });
              }}
              onSelect={
                viewingRegion || product
                  ? undefined
                  : (neighbor) => {
                      selectSuggestion(neighbor);
                      container.current?.focus({ preventScroll: true });
                    }
              }
            />
          )}
        </ScrollArea>
      </section>
      <p role="status" className="sr-only">
        {object ? `${object.name} details opened.` : ""}
      </p>
      {(!initialized || (mode === "spherex" && requestId && !ready && Boolean(snapshotId))) && (
        <div className="map-status" role={loading ? "status" : "alert"} aria-busy={loading}>
          {loading ? (
            <OrbitIcon aria-hidden="true" className="size-6 text-primary" />
          ) : (
            <InfoIcon aria-hidden="true" className="size-5" />
          )}
          <div className="min-w-0">
            <p className="font-medium">{message}</p>
            {loading && (
              <p className="mt-1 text-xs text-muted-foreground">
                {initialized
                  ? "Preparing the selected observation date."
                  : "Preparing the reference sky and map controls."}
              </p>
            )}
          </div>
          {loading ? (
            <div className="col-span-2 flex flex-col gap-2" aria-hidden="true">
              <Skeleton className="h-2 w-full" />
              <Skeleton className="h-2 w-3/4" />
            </div>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() => (map.current ? setAttempt((value) => value + 1) : window.location.reload())}
            >
              Try Again
            </Button>
          )}
        </div>
      )}
      {mode === "spherex" && !product && timeline.length > 0 && (
        <AtlasTimeline
          key={`${requestId}/${dateIds}`}
          dates={timeline.map((row) => row.cutoff_at)}
          index={index}
          disabled={showExposures || investigating || (!ready && !loading)}
          onValueCommit={(value) => {
            setPendingSnapshot(undefined);
            if (timeline[value]) {
              choices.current.snapshot = timeline[value].id;
              setSnapshotId(timeline[value].id);
              updateUrl();
            }
          }}
        />
      )}

      {share?.copied && (
        <p className="sr-only" role="status">
          View link copied.
        </p>
      )}
      {share && !share.copied && (
        <section
          aria-label="Share View"
          className="absolute top-20 right-4 z-50 w-80 max-w-[calc(100vw-2rem)] rounded-xl border bg-card p-3 shadow-xl"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <label htmlFor="share-view-link" className="text-sm font-medium">
              Copy View Link
            </label>
            <Button variant="ghost" size="icon-sm" aria-label="Close Share Link" onClick={() => setShare(null)}>
              <XIcon />
            </Button>
          </div>
          <input
            id="share-view-link"
            className="h-10 w-full rounded-lg border bg-background px-2 text-sm"
            readOnly
            value={share.url}
            onFocus={(event) => event.currentTarget.select()}
          />
        </section>
      )}
      <SkyWalkthrough
        initialized={initialized}
        mode={mode}
        tour={tour?.mode ?? null}
        tourId={tour?.id ?? 0}
        onStart={startTour}
        onClose={() => {
          setTour(null);
          container.current?.focus({ preventScroll: true });
        }}
      />
      <p id="map-instructions" className="sr-only">
        Drag or touch to pan across the sky. Scroll or pinch to zoom. Arrow keys pan and plus or minus zoom. Right-click
        for sky position actions, or use Shift+F10 with the map focused.
        {mode === "spherex" &&
          " Regions loads observations and shared results. Analysis contains Compare Images, Brightness, Motion Candidates, and Spectral Imaging. Projection is in Menu; identification and grid are in the header. Escape and Share are on the viewing-region card; sharing is in Menu without a focused region. The Cached Regions layer highlights published fields. Panning stays within the outlined region. Use Escape on the viewing-region card to leave it and restore full-sky navigation."}{" "}
        Search by object name or constellation name or abbreviation. Identify Object checks nearby bundled objects
        first, then looks up other positions through SIMBAD. Escape cancels identification and closes object details.
        Click or tap a visible label to open its details. Layers controls star, galaxy, celestial object, and
        constellation names. The Constellations option also shows lines connecting the stars.
        {mode === "explore" && " Library browses known objects by category with image previews."}
        {mode === "spherex" &&
          timeline.length > 0 &&
          " Use the timeline day numbers to view the newest available imagery up to a date."}
      </p>
    </main>
  );
}
