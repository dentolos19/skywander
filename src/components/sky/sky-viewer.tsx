import {
  EarthIcon,
  GemIcon,
  Grid2X2Icon,
  InfoIcon,
  LogInIcon,
  MenuIcon,
  MinusIcon,
  OrbitIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import { Button } from "#/components/ui/button";
import { ButtonGroup } from "#/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "#/components/ui/tooltip";
import type { Manifest } from "#/lib/manifest";

function observationDate(date: string) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(
    new Date(date),
  );
}

export function SkyViewer({ manifest }: { manifest: Manifest }) {
  const [selected, setSelected] = useState(0);
  const [blinking, setBlinking] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [showDetails, setShowDetails] = useState(false);
  const [view, setView] = useState({ x: 0, y: 0, scale: 1 });
  const [loaded, setLoaded] = useState<string[]>([]);
  const [failed, setFailed] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const frame = manifest.frames[selected];
  const ready = manifest.frames.every((entry) => loaded.includes(entry.id));
  const image = manifest.image;
  const fieldWidth = image ? Math.abs(image.cdelt[0]) * image.width : null;

  // SSR images can finish loading before React attaches its load handlers.
  const registerImage = useCallback((element: HTMLImageElement | null) => {
    const id = element?.dataset.frameId;
    if (!element?.complete || !id) return;
    if (element.naturalWidth > 0) {
      setLoaded((current) => (current.includes(id) ? current : [...current, id]));
    } else {
      setFailed((current) => (current.includes(id) ? current : [...current, id]));
    }
  }, []);

  useEffect(() => {
    if (!blinking || !ready) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setSelected((current) => (current + 1) % manifest.frames.length);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [blinking, ready, manifest.frames.length]);

  const zoom = (factor: number) =>
    setView((current) => ({ ...current, scale: Math.max(1, Math.min(8, current.scale * factor)) }));
  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    drag.current = { x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const dx = event.clientX - drag.current.x;
    const dy = event.clientY - drag.current.y;
    drag.current = { x: event.clientX, y: event.clientY };
    setView((current) => ({ ...current, x: current.x + dx, y: current.y + dy }));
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
      setView((current) => ({ ...current, x: current.x + shift[0], y: current.y + shift[1] }));
    } else if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      zoom(1.25);
    } else if (event.key === "-") {
      event.preventDefault();
      zoom(0.8);
    }
  };
  const retryImages = () => {
    setLoaded([]);
    setFailed([]);
    setAttempt((current) => current + 1);
  };

  return (
    <main
      className="dark text-foreground relative h-svh overflow-hidden"
      style={{ background: "radial-gradient(ellipse at 55% 42%, #14224a, #030816 72%)" }}
    >
      <h1 className="sr-only">{manifest.region.name}</h1>
      <header className="absolute top-4 left-4 z-10">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button aria-label="Menu" size="icon-lg" variant="outline">
              <MenuIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="dark w-48">
            <DropdownMenuGroup>
              <DropdownMenuItem>
                <EarthIcon /> Planets
              </DropdownMenuItem>
              <DropdownMenuItem>
                <OrbitIcon /> Galaxies
              </DropdownMenuItem>
              <DropdownMenuItem>
                <GemIcon /> Asteroids
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem>
                <LogInIcon /> Login
              </DropdownMenuItem>
              <DropdownMenuItem>
                <InfoIcon /> About
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <TooltipProvider>
        <ButtonGroup className="absolute top-4 right-4 z-10">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label="Observation details"
                className="aria-pressed:bg-muted"
                aria-pressed={showDetails}
                aria-expanded={showDetails}
                aria-controls="observation-details"
                onClick={() => setShowDetails((current) => !current)}
                size="icon-lg"
                variant="outline"
              >
                <InfoIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent className="dark" side="bottom">
              {showDetails ? "Hide observation details" : "Show observation details"}
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label={showGrid ? "Hide grid" : "Show grid"}
                aria-pressed={showGrid}
                onClick={() => setShowGrid((current) => !current)}
                size="icon-lg"
                variant="outline"
              >
                <Grid2X2Icon />
              </Button>
            </TooltipTrigger>
            <TooltipContent className="dark" side="bottom">
              {showGrid ? "Hide grid" : "Show grid"}
            </TooltipContent>
          </Tooltip>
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
        </ButtonGroup>
      </TooltipProvider>

      <div
        className="sky-stage"
        role="region"
        aria-label="SPHEREx sky viewer"
        aria-describedby="sky-instructions"
        tabIndex={0}
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={() => {
          drag.current = null;
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onKeyDown={moveKeys}
        onWheel={(event) => zoom(event.deltaY < 0 ? 1.1 : 1 / 1.1)}
      >
        <div
          className="sky-field"
          style={{ transform: `translate(-50%, -50%) translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
        >
          {manifest.frames.map((entry, index) => (
            <img
              ref={registerImage}
              data-frame-id={entry.id}
              key={`${entry.id}-${attempt}`}
              className="sky-image"
              src={`${entry.preview_url}?attempt=${attempt}`}
              draggable={false}
              alt={`SPHEREx observation of ${manifest.region.name} on ${observationDate(entry.obs_date)}`}
              aria-hidden={selected !== index}
              style={{ opacity: selected === index ? 1 : 0 }}
              onLoad={() => setLoaded((current) => (current.includes(entry.id) ? current : [...current, entry.id]))}
              onError={() => {
                setBlinking(false);
                setFailed((current) => (current.includes(entry.id) ? current : [...current, entry.id]));
              }}
            />
          ))}
          {showGrid && <div className="sky-image-grid" aria-label="Image pixel grid" />}
        </div>
      </div>

      {!ready && (
        <div className="sky-image-status" role="status">
          {failed.length ? (
            <>
              <p>An observation could not be loaded.</p>
              <Button onClick={retryImages}>Try Again</Button>
            </>
          ) : (
            <p>Loading Sky Images…</p>
          )}
        </div>
      )}

      {showDetails && (
        <aside id="observation-details" className="sky-details" aria-label="Observation Evidence">
          <div className="sky-details-heading">
            <h2>Observation Details</h2>
            <Button aria-label="Close details" size="icon-sm" variant="ghost" onClick={() => setShowDetails(false)}>
              <XIcon />
            </Button>
          </div>
          <p className="mt-3">{manifest.region.name}</p>
          <dl>
            <div>
              <dt>Position</dt>
              <dd>
                RA {manifest.region.ra.toFixed(4)}°<br />
                Dec {manifest.region.dec.toFixed(4)}°
              </dd>
            </div>
            <div>
              <dt>Observed</dt>
              <dd>{observationDate(frame.obs_date)}</dd>
            </div>
            <div>
              <dt>Wavelength</dt>
              <dd>
                {frame.wavelength_um?.toFixed(4) ?? "Unavailable"}
                {frame.wavelength_um !== null && " µm"}
              </dd>
            </div>
            <div>
              <dt>Bandwidth</dt>
              <dd>
                {frame.bandwidth_um?.toFixed(4) ?? "Unavailable"}
                {frame.bandwidth_um !== null && " µm"}
              </dd>
            </div>
            {fieldWidth !== null && (
              <div>
                <dt>Field Width</dt>
                <dd>{fieldWidth.toFixed(2)}°</dd>
              </div>
            )}
            {image && (
              <div>
                <dt>Sky Pixels</dt>
                <dd>
                  {image.width} × {image.height}
                </dd>
              </div>
            )}
            <div>
              <dt>Registration Offset</dt>
              <dd>
                {manifest.comparison.registration_offset_arcsec?.toFixed(2) ?? "Unavailable"}
                {manifest.comparison.registration_offset_arcsec !== null && " arcsec"}
              </dd>
            </div>
          </dl>
          <a href={frame.source_url} target="_blank" rel="noreferrer">
            Open Original FITS Observation
          </a>
          <h3>Quality And Comparison Notes</h3>
          <ul>
            {[...frame.quality_flags, ...manifest.comparison.warnings].map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
          <p>Visual comparison only. Automated motion detection has not been performed.</p>
        </aside>
      )}

      <TooltipProvider>
        <ButtonGroup
          className="absolute bottom-4 left-1/2 z-10 max-w-[calc(100%-2rem)] -translate-x-1/2 max-sm:left-4 max-sm:translate-x-0"
          aria-label="Observation Timeline"
        >
          {manifest.frames.map((entry, index) => (
            <Button
              key={entry.id}
              size="lg"
              variant="outline"
              className="aria-pressed:bg-muted text-xs"
              aria-pressed={selected === index}
              onClick={() => {
                setBlinking(false);
                setSelected(index);
              }}
            >
              {observationDate(entry.obs_date)}
            </Button>
          ))}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon-lg"
                variant="outline"
                disabled={!ready}
                aria-label={blinking ? "Pause blink" : "Start blink"}
                aria-pressed={blinking}
                onClick={() => setBlinking((current) => !current)}
              >
                {blinking ? <PauseIcon /> : <PlayIcon />}
              </Button>
            </TooltipTrigger>
            <TooltipContent className="dark" side="top">
              {blinking ? "Pause blink" : "Blink between observations"}
            </TooltipContent>
          </Tooltip>
        </ButtonGroup>
      </TooltipProvider>

      <TooltipProvider>
        <ButtonGroup className="absolute right-4 bottom-4 z-10" orientation="vertical" aria-label="Zoom Controls">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label="Zoom in"
                size="icon-lg"
                variant="outline"
                disabled={view.scale >= 8}
                onClick={() => zoom(1.25)}
              >
                <PlusIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent className="dark" side="left">
              Zoom In
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label="Zoom out"
                size="icon-lg"
                variant="outline"
                disabled={view.scale <= 1}
                onClick={() => zoom(0.8)}
              >
                <MinusIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent className="dark" side="left">
              Zoom Out
            </TooltipContent>
          </Tooltip>
        </ButtonGroup>
      </TooltipProvider>

      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-1/2 size-5 -translate-1/2 rounded-full border border-white/65"
      >
        <span className="absolute top-1/2 left-1/2 size-1 -translate-1/2 rounded-full bg-white" />
      </div>
      <p id="sky-instructions" className="sr-only">
        Drag to pan. Scroll to zoom. Use arrow keys and + / − when the viewer is focused. Use the timeline to switch
        observations or start blink playback.
      </p>
    </main>
  );
}
