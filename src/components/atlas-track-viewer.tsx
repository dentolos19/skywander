import { Cause, Effect } from "effect";
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ContrastIcon,
  CrosshairIcon,
  FilmIcon,
  GaugeIcon,
  Grid2X2Icon,
  InfoIcon,
  LocateFixedIcon,
  MapIcon,
  MinusIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  RotateCcwIcon,
  ScanSearchIcon,
  XIcon,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";

import { AtlasMenu } from "#/components/atlas-menu";
import { AtlasObjectDetails } from "#/components/atlas-object-details";
import { AtlasTrackComparison, AtlasTrackFilmstrip } from "#/components/atlas-track-closeups";
import { Button } from "#/components/ui/button";
import { ButtonGroup } from "#/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu";
import { ScrollArea } from "#/components/ui/scroll-area";
import { Slider } from "#/components/ui/slider";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "#/components/ui/tooltip";
import { AtlasDataError } from "#/lib/atlas/errors";
import { identifyObject, type AtlasObject } from "#/lib/atlas/objects";
import {
  PREDICTION_NOTE,
  differenceImage,
  elapsedLabel,
  medianBackground,
  pathMotion,
  pixelToWorld,
  previewPoint,
  sbdbUrl,
  trackPaths,
  trackQuery,
  type Track,
  type TrackSummary,
} from "#/lib/atlas/track";

const SPEEDS = [
  { delay: "1 second", label: "1 frame/s" },
  { delay: "500 millis", label: "2 frames/s" },
  { delay: "250 millis", label: "4 frames/s" },
] as const;
const DIFFERENCE_NOTE =
  "Changes view subtracts the median of all frames, so stationary sky cancels and anything brighter than usual remains. Stars can leave residuals because each exposure samples a different wavelength at a given position.";

function exposureTime(date: string) {
  return new Date(date).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZone: "UTC",
  });
}

export function AtlasTrackViewer({
  track,
  tracks,
  initialFrame,
}: {
  track: Track;
  tracks: TrackSummary[];
  initialFrame?: string;
}) {
  const frames = track.frames;
  const image = track.image;
  const paths = useMemo(() => trackPaths(frames), [frames]);
  const [selected, setSelected] = useState(() =>
    Math.max(
      0,
      frames.findIndex((frame) => frame.id === initialFrame),
    ),
  );
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [showGrid, setShowGrid] = useState(false);
  const [predictions, setPredictions] = useState(true);
  const [difference, setDifference] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [focus, setFocus] = useState(paths[0]?.name);
  const [view, setView] = useState({ x: 0, y: 0, scale: 1 });
  // Zero until measured after mount; overlay sizes depend on the rendered field width.
  const [fieldSize, setFieldSize] = useState(0);
  const [loaded, setLoaded] = useState<string[]>([]);
  const [failed, setFailed] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [closeups, setCloseups] = useState(true);
  const [identifying, setIdentifying] = useState(false);
  const [identified, setIdentified] = useState<{ object: AtlasObject | null; message: string; near?: string } | null>(
    null,
  );
  const lookup = useRef<(() => void) | null>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const press = useRef<{ x: number; y: number } | null>(null);
  const field = useRef<HTMLDivElement>(null);
  const images = useRef(new Map<string, HTMLImageElement>());
  const changes = useRef<HTMLCanvasElement>(null);
  const background = useRef<{ pixels: Uint8ClampedArray[]; median: Uint8ClampedArray } | null>(null);
  const frame = frames[selected];
  const ready = frames.every((entry) => loaded.includes(entry.id));
  const longest = Math.max(image.width, image.height);
  // Overlay sizes are in output pixels; this converts on-screen CSS pixels at the current zoom.
  const unit = longest / Math.max(1, fieldSize) / view.scale;
  const current = paths.flatMap((path) => {
    const point = path.points.find((entry) => entry.frame === selected);
    return point ? [{ path, point }] : [];
  });
  const focused = paths.find((path) => path.name === focus);

  const registerImage = useCallback((element: HTMLImageElement | null) => {
    const id = element?.dataset.frameId;
    if (!element || !id) return;
    images.current.set(id, element);
    // SSR images can finish loading before React attaches its load handlers.
    if (!element.complete) return;
    if (element.naturalWidth > 0) setLoaded((list) => (list.includes(id) ? list : [...list, id]));
    else setFailed((list) => (list.includes(id) ? list : [...list, id]));
  }, []);

  useEffect(() => {
    if (window.matchMedia("(min-width: 1024px)").matches) setShowDetails(true);
    // Close-ups would cover most of a phone-sized field; the film button still shows them.
    if (window.matchMedia("(max-width: 640px)").matches) setCloseups(false);
    const element = field.current;
    if (!element) return;
    const resize = new ResizeObserver(() => setFieldSize(Math.max(1, element.clientWidth)));
    resize.observe(element);
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const change = () => {
      if (preference.matches) setPlaying(false);
    };
    preference.addEventListener("change", change);
    return () => {
      resize.disconnect();
      preference.removeEventListener("change", change);
      lookup.current?.();
    };
  }, []);

  useEffect(() => {
    if (!playing || !ready || frames.length < 2) return;
    const cancel = Effect.runCallback(
      Effect.sync(() => {
        if (!document.hidden) setSelected((index) => (index + 1) % frames.length);
      }).pipe(Effect.delay(SPEEDS[speed].delay), Effect.forever),
    );
    return () => cancel();
  }, [playing, ready, speed, frames.length]);

  useEffect(() => {
    if (playing) return;
    const url = new URL(window.location.href);
    url.searchParams.set("region", track.region.id ?? url.searchParams.get("region") ?? "");
    url.searchParams.set("freq", track.freq);
    url.searchParams.set("grid", track.grid);
    url.searchParams.set("frame", frame.id);
    window.history.replaceState(window.history.state, "", url);
  }, [playing, frame.id, track]);

  useEffect(() => {
    const canvas = changes.current;
    if (!difference || !ready || !canvas) return;
    if (!background.current) {
      const reader = document.createElement("canvas");
      reader.width = image.width;
      reader.height = image.height;
      const context = reader.getContext("2d", { willReadFrequently: true });
      if (!context) return;
      const pixels = frames.map((entry) => {
        context.clearRect(0, 0, image.width, image.height);
        const element = images.current.get(entry.id);
        if (element) context.drawImage(element, 0, 0, image.width, image.height);
        return context.getImageData(0, 0, image.width, image.height).data;
      });
      background.current = { pixels, median: medianBackground(pixels) };
    }
    canvas.width = image.width;
    canvas.height = image.height;
    const output = differenceImage(background.current.pixels[selected], background.current.median);
    canvas.getContext("2d")?.putImageData(new ImageData(output, image.width, image.height), 0, 0);
  }, [difference, ready, selected, frames, image.width, image.height]);

  const step = (offset: number) => {
    setPlaying(false);
    setSelected((index) => (index + offset + frames.length) % frames.length);
  };
  const zoom = (factor: number) =>
    setView((value) => ({ ...value, scale: Math.max(1, Math.min(8, value.scale * factor)) }));
  const center = (point: { x: number; y: number }) => {
    const target = previewPoint(image, point);
    const scale = Math.max(view.scale, 3);
    const pixel = fieldSize / longest;
    setView({
      scale,
      x: -(target.x - image.width / 2) * pixel * scale,
      y: -(target.y - image.height / 2) * pixel * scale,
    });
  };
  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    drag.current = { x: event.clientX, y: event.clientY };
    press.current = { x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  // Converts a screen position to output pixels (lower-left origin) and output pixels per CSS pixel.
  const outputPixel = (clientX: number, clientY: number) => {
    const bounds = field.current?.getBoundingClientRect();
    if (!bounds) return null;
    const scale = Math.min(bounds.width / image.width, bounds.height / image.height);
    const x = (clientX - bounds.left - (bounds.width - image.width * scale) / 2) / scale;
    const y = (clientY - bounds.top - (bounds.height - image.height * scale) / 2) / scale;
    if (x < 0 || y < 0 || x > image.width || y > image.height) return null;
    return { x: x - 0.5, y: image.height - y - 0.5, perScreenPixel: 1 / scale };
  };
  const clearIdentified = () => {
    lookup.current?.();
    setIdentifying(false);
    setIdentified(null);
  };
  const tap = (clientX: number, clientY: number) => {
    const point = outputPixel(clientX, clientY);
    if (!point) return;
    // Taps within 15 screen pixels of a predicted ring select that object.
    const reach = Math.max(3, 15 * point.perScreenPixel);
    const near = current
      .map((entry) => ({
        name: entry.path.name,
        distance: Math.hypot(entry.point.x - point.x, entry.point.y - point.y),
      }))
      .filter((entry) => entry.distance <= reach)
      .sort((a, b) => a.distance - b.distance)[0]?.name;
    if (near) setFocus(near);
    if (!identifying) return;
    const world = pixelToWorld(image, point.x, point.y);
    lookup.current?.();
    setIdentifying(false);
    setIdentified({ object: null, message: "Identifying the object…", near });
    lookup.current = Effect.runCallback(
      identifyObject(world.ra, world.dec, Math.min(1, reach * Math.abs(image.cdelt[1]))).pipe(
        Effect.tap((object) =>
          Effect.sync(() =>
            setIdentified({
              object,
              near,
              message: object ? "" : "No SIMBAD catalog object lies near this position. Try zooming in.",
            }),
          ),
        ),
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.sync(() => {
                const error = Cause.squash(cause);
                setIdentified({
                  object: null,
                  near,
                  message: error instanceof AtlasDataError ? error.message : "Object lookup failed. Please try again.",
                });
              }),
        ),
      ),
    );
  };
  const moveDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const dx = event.clientX - drag.current.x;
    const dy = event.clientY - drag.current.y;
    drag.current = { x: event.clientX, y: event.clientY };
    setView((value) => ({ ...value, x: value.x + dx, y: value.y + dy }));
  };
  const moveKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    const shifts: Record<string, [number, number]> = {
      ArrowLeft: [40, 0],
      ArrowRight: [-40, 0],
      ArrowUp: [0, 40],
      ArrowDown: [0, -40],
    };
    const shift = shifts[event.key];
    if (shift) {
      event.preventDefault();
      setView((value) => ({ ...value, x: value.x + shift[0], y: value.y + shift[1] }));
    } else if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      zoom(1.25);
    } else if (event.key === "-") {
      event.preventDefault();
      zoom(0.8);
    } else if (event.key === "," || event.key === ".") {
      event.preventDefault();
      step(event.key === "," ? -1 : 1);
    } else if (event.key === " ") {
      event.preventDefault();
      if (ready && frames.length > 1) setPlaying((value) => !value);
    } else if (event.key === "Enter" && identifying) {
      event.preventDefault();
      const bounds = event.currentTarget.getBoundingClientRect();
      tap(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
    } else if (event.key === "Escape") {
      clearIdentified();
    }
  };
  const retryImages = () => {
    background.current = null;
    setLoaded([]);
    setFailed([]);
    setAttempt((value) => value + 1);
  };
  const toggle = (
    label: string,
    pressed: boolean,
    onClick: () => void,
    icon: ReactNode,
    disabled = false,
    controls?: string,
  ) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-label={label}
          aria-pressed={pressed}
          aria-controls={controls}
          className="aria-pressed:bg-muted"
          disabled={disabled}
          onClick={onClick}
          size="icon-lg"
          variant="outline"
        >
          {icon}
        </Button>
      </TooltipTrigger>
      <TooltipContent className="dark" side="bottom">
        {label}
      </TooltipContent>
    </Tooltip>
  );
  const status = (name: string) => {
    const point = current.find((entry) => entry.path.name === name)?.point;
    if (!point) return "Outside this frame at this time.";
    return point.covered
      ? "Predicted inside the sky this exposure observed."
      : "Predicted where this exposure has no valid pixels.";
  };
  const first = frames[0];
  const notes = [...new Set([...track.warnings, ...frame.quality_flags, PREDICTION_NOTE])];

  return (
    <main
      className="dark atlas-track text-foreground relative h-svh overflow-hidden"
      style={{ background: "radial-gradient(ellipse at 55% 42%, #14224a, #030816 72%)" }}
    >
      <h1 className="sr-only">{track.region.name} moving-object frames</h1>
      <header className="absolute top-4 left-4 z-10 flex max-w-[calc(100%-2rem)] items-start gap-2 sm:max-w-[calc(100%-22rem)]">
        <AtlasMenu />
        <div className="bg-background/90 border-input flex min-w-0 flex-col gap-1 rounded-xl border px-3 py-2">
          {tracks.length > 1 ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="-ml-2 justify-start"
                  aria-label="Select moving-object region"
                >
                  <span className="truncate">{track.region.name}</span>
                  <ChevronDownIcon data-icon="inline-end" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="dark max-h-80 w-72 overflow-auto" align="start">
                <DropdownMenuLabel>Moving Objects</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {tracks.map((entry) => (
                  <DropdownMenuItem key={entry.grid} asChild>
                    <a href={`/track?${trackQuery(entry)}`}>
                      {entry.name} · {entry.count} {entry.count === 1 ? "frame" : "frames"}
                    </a>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <p className="truncate text-sm font-medium">{track.region.name}</p>
          )}
          <p className="text-muted-foreground truncate text-xs">
            {frames.length} SPHEREx {frames.length === 1 ? "exposure" : "exposures"} · {track.freq.replace("um", " µm")}
          </p>
        </div>
        <Button variant="outline" size="icon" asChild>
          <a href="/?mode=spherex" aria-label="Atlas map">
            <MapIcon />
          </a>
        </Button>
      </header>
      <TooltipProvider>
        <div className="absolute top-4 right-4 z-10 flex gap-2 max-sm:top-24">
          <ButtonGroup aria-label="Zoom Controls">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label="Reset view"
                  onClick={() => setView({ x: 0, y: 0, scale: 1 })}
                  size="icon-lg"
                  variant="outline"
                >
                  <RotateCcwIcon />
                </Button>
              </TooltipTrigger>
              <TooltipContent className="dark" side="bottom">
                Reset view
              </TooltipContent>
            </Tooltip>
            <Button
              aria-label="Zoom in"
              size="icon-lg"
              variant="outline"
              disabled={view.scale >= 8}
              onClick={() => zoom(1.25)}
            >
              <PlusIcon />
            </Button>
            <Button
              aria-label="Zoom out"
              size="icon-lg"
              variant="outline"
              disabled={view.scale <= 1}
              onClick={() => zoom(0.8)}
            >
              <MinusIcon />
            </Button>
          </ButtonGroup>
          <ButtonGroup aria-label="Display Controls">
            {toggle(
              identifying ? "Cancel identification" : "Identify object",
              identifying,
              () => (identifying ? clearIdentified() : setIdentifying(true)),
              <ScanSearchIcon />,
            )}
            {toggle(
              predictions ? "Hide predicted positions" : "Show predicted positions",
              predictions,
              () => setPredictions((value) => !value),
              <CrosshairIcon />,
            )}
            {toggle(
              difference ? "Show exposures" : "Show changes from the median",
              difference,
              () => setDifference((value) => !value),
              <ContrastIcon />,
              !ready || frames.length < 3,
            )}
            {toggle(
              showGrid ? "Hide grid" : "Show grid",
              showGrid,
              () => setShowGrid((value) => !value),
              <Grid2X2Icon />,
            )}
            {toggle(
              showDetails ? "Hide frame details" : "Show frame details",
              showDetails,
              () => setShowDetails((value) => !value),
              <InfoIcon />,
              false,
              "track-details",
            )}
          </ButtonGroup>
        </div>
      </TooltipProvider>

      <div
        className="atlas-stage"
        role="region"
        aria-label="SPHEREx moving-object frames"
        aria-describedby="track-instructions"
        tabIndex={0}
        data-identifying={identifying || undefined}
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={(event) => {
          drag.current = null;
          const start = press.current;
          press.current = null;
          if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) <= 5)
            tap(event.clientX, event.clientY);
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onKeyDown={moveKeys}
        onWheel={(event) => zoom(event.deltaY < 0 ? 1.1 : 1 / 1.1)}
      >
        <div
          ref={field}
          className="atlas-field"
          style={{ transform: `translate(-50%, -50%) translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
        >
          {frames.map((entry, index) => (
            <img
              ref={registerImage}
              data-frame-id={entry.id}
              key={`${entry.id}-${attempt}`}
              className="atlas-image"
              src={`${entry.preview_url}?attempt=${attempt}`}
              draggable={false}
              alt={`SPHEREx exposure of ${track.region.name} at ${exposureTime(entry.obs_date)} UTC`}
              aria-hidden={selected !== index || difference}
              style={{ opacity: selected === index && !difference ? 1 : 0 }}
              onLoad={() => setLoaded((list) => (list.includes(entry.id) ? list : [...list, entry.id]))}
              onError={() => {
                setPlaying(false);
                setFailed((list) => (list.includes(entry.id) ? list : [...list, entry.id]));
              }}
            />
          ))}
          <canvas
            ref={changes}
            className="atlas-image"
            hidden={!difference}
            role="img"
            aria-label={`Changes from the median of all frames at ${exposureTime(frame.obs_date)} UTC`}
          />
          {showGrid && <div className="atlas-image-grid" aria-label="Image pixel grid" />}
          {predictions && fieldSize > 0 && (
            <svg className="atlas-track-overlay" viewBox={`0 0 ${image.width} ${image.height}`} aria-hidden="true">
              {paths.map((path) => {
                const points = path.points.map((point) => previewPoint(image, point));
                return (
                  <g key={path.name} data-focused={path.name === focus || undefined}>
                    {points.length > 1 && (
                      <polyline
                        className="atlas-track-path"
                        points={points.map((point) => `${point.x},${point.y}`).join(" ")}
                      />
                    )}
                    {/* The current frame's ring marks its position without covering the object's pixels. */}
                    {points.map(
                      (point, index) =>
                        path.points[index].frame !== selected && (
                          <circle
                            key={path.points[index].frame}
                            className="atlas-track-step"
                            cx={point.x}
                            cy={point.y}
                            r={2 * unit}
                          />
                        ),
                    )}
                  </g>
                );
              })}
              {current.map(({ path, point }) => {
                const position = previewPoint(image, point);
                const radius = Math.max(3, 10 * unit);
                const left = position.x > image.width * 0.6;
                return (
                  <g key={path.name} data-focused={path.name === focus || undefined}>
                    <circle
                      className="atlas-track-ring"
                      data-covered={point.covered || undefined}
                      cx={position.x}
                      cy={position.y}
                      r={radius}
                    />
                    {/* Labels on the right of the field open leftward so they stay on screen. */}
                    <text
                      className="atlas-track-label"
                      x={position.x + (left ? -1 : 1) * (radius + 4 * unit)}
                      y={position.y}
                      textAnchor={left ? "end" : "start"}
                      fontSize={12 * unit}
                      strokeWidth={3 * unit}
                    >
                      {path.name} (predicted)
                    </text>
                  </g>
                );
              })}
            </svg>
          )}
        </div>
      </div>

      {!ready && (
        <div className="atlas-image-status" role="status">
          {failed.length ? (
            <>
              <p>A SPHEREx exposure could not be loaded.</p>
              <Button onClick={retryImages}>Try Again</Button>
            </>
          ) : (
            <p>
              Loading SPHEREx Exposures… {loaded.length} of {frames.length}
            </p>
          )}
        </div>
      )}

      {(identifying || identified) && (
        <section className="map-objects atlas-track-identify" aria-label="Identify Object">
          <ScrollArea className="max-h-[inherit]" type="always">
            {identifying && (
              <p className="px-5 py-4 text-sm">
                Click a source in this exposure, or press Enter to identify the center. Escape cancels.
              </p>
            )}
            {identified?.near && (
              <p className="px-5 pt-4 text-sm">
                This is near the JPL-predicted position of {identified.near}. SIMBAD lists fixed catalog objects, so it
                may name a star behind the moving object instead.
              </p>
            )}
            {identified?.message && (
              <p role="status" aria-live="polite" className="px-5 py-4 text-sm">
                {identified.message}
              </p>
            )}
            {identified?.object && (
              <AtlasObjectDetails
                key={`${identified.object.name}-${identified.object.ra}-${identified.object.dec}`}
                object={identified.object}
                onClose={clearIdentified}
              />
            )}
          </ScrollArea>
        </section>
      )}

      {showDetails && (
        <aside id="track-details" className="atlas-details" aria-label="Moving-Object Evidence">
          <ScrollArea className="h-full" type="always">
            <div className="atlas-details-content p-5">
              <div className="atlas-details-heading">
                <h2>Moving-Object Frames</h2>
                <Button aria-label="Close details" size="icon-sm" variant="ghost" onClick={() => setShowDetails(false)}>
                  <XIcon />
                </Button>
              </div>
              <p className="mt-3">
                Each frame is one SPHEREx exposure on a shared sky grid. Step or play through them to watch objects move
                against the stationary stars.
              </p>
              <h3>Known Objects (JPL Predictions)</h3>
              {paths.length ? (
                <ul className="atlas-track-objects">
                  {paths.map((path) => {
                    const motion = pathMotion(path, frames);
                    const point = current.find((entry) => entry.path.name === path.name)?.point;
                    return (
                      <li key={path.name} data-focused={path.name === focus || undefined}>
                        <button type="button" aria-pressed={path.name === focus} onClick={() => setFocus(path.name)}>
                          <strong>{path.name}</strong>
                          <span>
                            V {path.vmag.toFixed(1)} · predicted in observed sky in {path.covered} of {frames.length}{" "}
                            frames
                          </span>
                        </button>
                        <p>{status(path.name)}</p>
                        {motion && (
                          <p>
                            Predicted to move {motion.arcmin.toFixed(1)}′ in {(motion.hours / 24).toFixed(1)} days
                            across these frames, including SPHEREx's own orbital motion.
                          </p>
                        )}
                        {ready && point && path.name === focus && (
                          <>
                            <h4>Then And Now</h4>
                            <AtlasTrackComparison
                              track={track}
                              path={path}
                              point={point}
                              images={images.current}
                              onSelect={(index) => {
                                setPlaying(false);
                                setSelected(index);
                              }}
                            />
                          </>
                        )}
                        <div className="flex flex-wrap gap-2">
                          {point && (
                            <Button size="sm" variant="outline" onClick={() => center(point)}>
                              <LocateFixedIcon />
                              Center
                            </Button>
                          )}
                          <a href={sbdbUrl(path.name)} target="_blank" rel="noreferrer">
                            JPL Small-Body Database
                          </a>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p>JPL predicts no known object brighter than V {track.vmag_limit} in these frames.</p>
              )}
              <h3>This Exposure</h3>
              <dl>
                <div>
                  <dt>Frame</dt>
                  <dd>
                    {selected + 1} of {frames.length}
                  </dd>
                </div>
                <div>
                  <dt>Observed</dt>
                  <dd>{exposureTime(frame.obs_date)} UTC</dd>
                </div>
                <div>
                  <dt>Since First Frame</dt>
                  <dd>{elapsedLabel(first.obs_date, frame.obs_date)}</dd>
                </div>
                <div>
                  <dt>Wavelength</dt>
                  <dd>{frame.wavelength_um.toFixed(4)} µm</dd>
                </div>
                <div>
                  <dt>Bandwidth</dt>
                  <dd>{frame.bandwidth_um.toFixed(4)} µm</dd>
                </div>
                <div>
                  <dt>Region Coverage</dt>
                  <dd>{(frame.valid_fraction * 100).toFixed(0)}%</dd>
                </div>
                <div>
                  <dt>Registration Residual</dt>
                  <dd>
                    {frame.registration_offset_pixels === null
                      ? "Unavailable"
                      : `${frame.registration_offset_pixels.toFixed(2)} px`}
                  </dd>
                </div>
                <div>
                  <dt>Processing Revision</dt>
                  <dd>{frame.release_version}</dd>
                </div>
                <div>
                  <dt>Prediction Observer</dt>
                  <dd>{frame.observer === "spacecraft" ? "SPHEREx position" : "Earth's center"}</dd>
                </div>
              </dl>
              <p className="wrap-anywhere">Source: {frame.source_id}</p>
              <a href={frame.source_url} target="_blank" rel="noreferrer">
                Open Original FITS Observation
              </a>
              <h3>Quality And Prediction Notes</h3>
              <ul>
                {(difference ? [DIFFERENCE_NOTE, ...notes] : notes).map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
              <p>
                Predictions come from the {track.source} for objects brighter than V {track.vmag_limit}. Visual
                comparison only; automated motion detection has not been performed.
              </p>
            </div>
          </ScrollArea>
        </aside>
      )}

      <section
        className="atlas-track-timeline bg-background border-input flex flex-col gap-3 rounded-xl border p-4"
        data-details={showDetails || undefined}
        aria-label="Exposure Timeline"
      >
        <div className="flex items-center gap-2">
          <ButtonGroup aria-label="Frame Playback">
            <Button aria-label="Previous frame" size="icon" variant="outline" onClick={() => step(-1)}>
              <ChevronLeftIcon />
            </Button>
            <Button
              aria-label={playing ? "Pause playback" : "Play frames"}
              aria-pressed={playing}
              size="icon"
              variant="outline"
              disabled={!ready || frames.length < 2}
              onClick={() => setPlaying((value) => !value)}
            >
              {playing ? <PauseIcon /> : <PlayIcon />}
            </Button>
            <Button aria-label="Next frame" size="icon" variant="outline" onClick={() => step(1)}>
              <ChevronRightIcon />
            </Button>
            <Button
              aria-label={closeups ? "Hide close-ups" : "Show close-ups"}
              aria-pressed={closeups}
              className="aria-pressed:bg-muted"
              size="icon"
              variant="outline"
              disabled={!focused}
              onClick={() => setCloseups((value) => !value)}
            >
              <FilmIcon />
            </Button>
            <Button
              aria-label={`Playback speed ${SPEEDS[speed].label}`}
              size="sm"
              variant="outline"
              className="text-xs"
              onClick={() => setSpeed((value) => (value + 1) % SPEEDS.length)}
            >
              <GaugeIcon />
              {SPEEDS[speed].label}
            </Button>
          </ButtonGroup>
        </div>
        <Slider
          aria-label="Exposure"
          aria-valuetext={`Frame ${selected + 1} of ${frames.length}, ${exposureTime(frame.obs_date)} UTC`}
          min={0}
          max={Math.max(1, frames.length - 1)}
          step={1}
          value={[selected]}
          disabled={frames.length < 2}
          onValueChange={([value]) => {
            setPlaying(false);
            setSelected(value);
          }}
        />
        {closeups && ready && focused && (
          <AtlasTrackFilmstrip
            track={track}
            path={focused}
            selected={selected}
            images={images.current}
            onSelect={(index) => {
              setPlaying(false);
              setSelected(index);
            }}
          />
        )}
        <p className="text-sm tabular-nums" aria-live={playing ? "off" : "polite"}>
          Frame {selected + 1} of {frames.length} · {exposureTime(frame.obs_date)} UTC
        </p>
        <p className="text-muted-foreground text-xs">
          {predictions && focused
            ? `○ JPL-predicted ${focused.name}; dashed when this exposure has no data there.`
            : "Exact exposure times. Gaps between frames are uneven."}
        </p>
      </section>

      <p id="track-instructions" className="sr-only">
        Drag to pan. Scroll to zoom. When the frames are focused, use arrow keys to pan, plus and minus to zoom, comma
        and period to step between exposures, and Space to play or pause. Click a predicted ring to select its object.
        Identify Object looks up a clicked position through SIMBAD; press Enter to identify the center and Escape to
        cancel. Predicted positions of known asteroids and comets come from JPL and are not SPHEREx detections.
      </p>
    </main>
  );
}
