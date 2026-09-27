import { createFileRoute } from "@tanstack/react-router";
import { EarthIcon, GemIcon, Grid2X2Icon, InfoIcon, LogInIcon, MenuIcon, OrbitIcon, RotateCcwIcon } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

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

export const Route = createFileRoute("/")({ component: App });

const stars = [
  "radial-gradient(circle at 8% 14%, #f5f8ff 0 1px, transparent 2px)",
  "radial-gradient(circle at 16% 72%, #98b7ff 0 1px, transparent 2px)",
  "radial-gradient(circle at 24% 39%, #ffffff 0 2px, transparent 3px)",
  "radial-gradient(circle at 33% 88%, #c5d5ff 0 1px, transparent 2px)",
  "radial-gradient(circle at 41% 21%, #ffffff 0 1px, transparent 2px)",
  "radial-gradient(circle at 49% 56%, #a7c4ff 0 1.5px, transparent 2.5px)",
  "radial-gradient(circle at 57% 9%, #ffffff 0 1px, transparent 2px)",
  "radial-gradient(circle at 64% 79%, #ffffff 0 2px, transparent 3px)",
  "radial-gradient(circle at 73% 32%, #a7c4ff 0 1px, transparent 2px)",
  "radial-gradient(circle at 81% 63%, #ffffff 0 1px, transparent 2px)",
  "radial-gradient(circle at 89% 16%, #d6e3ff 0 1.5px, transparent 2.5px)",
  "radial-gradient(circle at 96% 91%, #ffffff 0 1px, transparent 2px)",
].join(", ");

function App() {
  const [view, setView] = useState({ x: 0, y: 0 });
  const [showGrid, setShowGrid] = useState(true);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const position = `calc(50% + ${view.x}px) calc(50% + ${view.y}px)`;

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    drag.current = { x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const x = event.clientX - drag.current.x;
    const y = event.clientY - drag.current.y;
    drag.current = { x: event.clientX, y: event.clientY };
    setView((current) => ({ ...current, x: current.x + x, y: current.y + y }));
  };

  const moveKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    let x = 0;
    let y = 0;
    if (event.key === "ArrowLeft") x = 40;
    if (event.key === "ArrowRight") x = -40;
    if (event.key === "ArrowUp") y = 40;
    if (event.key === "ArrowDown") y = -40;
    if (!x && !y) return;
    event.preventDefault();
    setView((current) => ({ ...current, x: current.x + x, y: current.y + y }));
  };

  return (
    <main
      className="dark text-foreground relative h-svh overflow-hidden"
      style={{ background: "radial-gradient(ellipse at 55% 42%, #14224a, #030816 72%)" }}
    >
      <div
        aria-label="Preview sky map"
        className="focus-visible:outline-ring absolute inset-0 cursor-grab touch-none focus-visible:outline-2 focus-visible:outline-offset-[-4px] active:cursor-grabbing"
        onKeyDown={moveKeys}
        onLostPointerCapture={() => (drag.current = null)}
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        role="region"
        style={{
          backgroundImage: stars,
          backgroundPosition: position,
          backgroundSize: "420px 340px",
        }}
        tabIndex={0}
      >
        {showGrid && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              backgroundImage:
                "linear-gradient(to right, #a9c3ff1c 1px, transparent 1px), linear-gradient(to bottom, #a9c3ff1c 1px, transparent 1px)",
              backgroundPosition: position,
              backgroundSize: "80px 80px",
            }}
          />
        )}
      </div>

      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-1/2 size-5 -translate-1/2 rounded-full border border-white/65"
      >
        <span className="absolute top-1/2 left-1/2 size-1 -translate-1/2 rounded-full bg-white" />
      </div>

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
        <ButtonGroup className="absolute top-4 right-4">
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
              <Button aria-label="Reset view" onClick={() => setView({ x: 0, y: 0 })} size="icon-lg" variant="outline">
                <RotateCcwIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent className="dark" side="bottom">
              Reset view
            </TooltipContent>
          </Tooltip>
        </ButtonGroup>
      </TooltipProvider>
    </main>
  );
}
