import {
  CalendarDaysIcon,
  CompassIcon,
  CrosshairIcon,
  Globe2Icon,
  InfoIcon,
  LayersIcon,
  MapIcon,
  MenuIcon,
  OrbitIcon,
  Share2Icon,
  XIcon,
} from "lucide-react";
import { Dialog } from "radix-ui";
import { useRef, useState } from "react";

import { Button } from "#/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu";

export function SkyMenu({
  mode,
  onModeChange,
  onWalkthrough,
  walkthroughActive = false,
  projection,
  onProjectionChange,
  onShare,
}: {
  mode?: "explore" | "spherex";
  onModeChange?: (mode: "explore" | "spherex") => void;
  onWalkthrough?: (mode: "explore" | "spherex") => void;
  walkthroughActive?: boolean;
  onShare?: () => void;
  projection?: "AIT" | "SIN";
  onProjectionChange?: (projection: "AIT" | "SIN") => void;
}) {
  const [about, setAbout] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <DropdownMenu modal={!walkthroughActive}>
        <DropdownMenuTrigger asChild>
          <Button ref={trigger} variant="outline" size="icon" aria-label="Menu" data-walkthrough="menu">
            <MenuIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          className="dark w-60 p-1.5"
          align="start"
          onInteractOutside={(event) => {
            if (event.target instanceof Element && event.target.closest(".sky-tour")) event.preventDefault();
          }}
        >
          {onModeChange && (
            <>
              <DropdownMenuLabel>Mode</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={mode}>
                <DropdownMenuRadioItem
                  className="min-h-9 gap-2 px-2"
                  value="explore"
                  onSelect={() => onModeChange("explore")}
                >
                  <CompassIcon className="text-muted-foreground" /> Free Exploration
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem
                  className="min-h-9 gap-2 px-2"
                  value="spherex"
                  onSelect={() => onModeChange("spherex")}
                >
                  <OrbitIcon className="text-muted-foreground" /> SPHEREx Analysis
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
            </>
          )}
          {onProjectionChange && (
            <>
              <DropdownMenuLabel>Projection</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={projection}>
                <DropdownMenuRadioItem
                  className="min-h-9 gap-2 px-2"
                  value="AIT"
                  onSelect={() => onProjectionChange("AIT")}
                >
                  <OrbitIcon className="text-muted-foreground" /> All-Sky (Oval)
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem
                  className="min-h-9 gap-2 px-2"
                  value="SIN"
                  onSelect={() => onProjectionChange("SIN")}
                >
                  <Globe2Icon className="text-muted-foreground" /> Spherical (Circle)
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
            </>
          )}
          {onShare && (
            <DropdownMenuItem className="min-h-10 gap-2 px-2" data-walkthrough="share" onSelect={onShare}>
              <Share2Icon /> Copy View Link
            </DropdownMenuItem>
          )}
          {onWalkthrough && (
            <>
              <DropdownMenuLabel>Guided Walkthroughs</DropdownMenuLabel>
              <DropdownMenuItem className="min-h-10 gap-2 px-2" onSelect={() => onWalkthrough("explore")}>
                <MapIcon /> Tour Free Exploration
              </DropdownMenuItem>
              <DropdownMenuItem className="min-h-10 gap-2 px-2" onSelect={() => onWalkthrough("spherex")}>
                <OrbitIcon /> Tour SPHEREx Analysis
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuGroup>
            <DropdownMenuItem className="min-h-9 gap-2 px-2" onSelect={() => setAbout(true)}>
              <InfoIcon /> About Space Tekong
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog.Root open={about} onOpenChange={setAbout}>
        <Dialog.Portal>
          <Dialog.Overlay className="sky-about-overlay" />
          <Dialog.Content
            className="dark sky-about-dialog bg-card text-card-foreground [color-scheme:dark]"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              trigger.current?.focus();
            }}
          >
            <div className="flex shrink-0 items-start justify-between gap-4">
              <div className="min-w-0">
                <Dialog.Title className="text-lg leading-6 font-semibold tracking-tight">
                  About Space Tekong
                </Dialog.Title>
                <Dialog.Description className="mt-2 text-sm leading-5 text-muted-foreground">
                  Explore the sky in the Sky Viewer and compare SPHEREx infrared observations across time.
                </Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <Button variant="ghost" size="icon" className="shrink-0" aria-label="Close about">
                  <XIcon />
                </Button>
              </Dialog.Close>
            </div>
            <div className="sky-about-body mt-5 text-sm leading-relaxed">
              <p>
                Space Tekong is built by{" "}
                <a
                  className="underline underline-offset-4"
                  href="https://www.spaceappschallenge.org/2026/find-a-team/tekong/"
                >
                  Team Tekong
                </a>{" "}
                in Singapore for the{" "}
                <a className="underline underline-offset-4" href="https://www.spaceappschallenge.org/2026/">
                  2026 NASA International Space Apps Challenge
                </a>
                .
              </p>
              <div className="sky-about-columns mt-4">
                <div className="flex min-w-0 flex-col gap-4">
                  <p>
                    Our challenge,{" "}
                    <a
                      className="underline underline-offset-4"
                      href="https://www.spaceappschallenge.org/2026/challenges/planet-x-and-spherex/"
                    >
                      Planet X and SPHEREx
                    </a>
                    , asks teams to make SPHEREx atlas images easy for anyone to compare over time. Objects that move
                    between observations may be comets, asteroids, or undiscovered planets. Space Tekong helps people
                    explore these images and look for changes.
                  </p>
                  <section className="border-t pt-4" aria-labelledby="about-exploration">
                    <h3 id="about-exploration" className="font-semibold">
                      Explore The Sky
                    </h3>
                    <ol className="mt-3 grid grid-cols-3 gap-3 rounded-lg bg-muted/40 p-3 text-xs leading-4">
                      <li className="flex min-w-0 flex-col gap-2">
                        <CrosshairIcon aria-hidden="true" className="size-4 text-sky-300" />
                        Choose a region.
                      </li>
                      <li className="flex min-w-0 flex-col gap-2">
                        <LayersIcon aria-hidden="true" className="size-4 text-sky-300" />
                        Load observations.
                      </li>
                      <li className="flex min-w-0 flex-col gap-2">
                        <CalendarDaysIcon aria-hidden="true" className="size-4 text-sky-300" />
                        Select a date.
                      </li>
                    </ol>
                    <p className="mt-3">
                      Use Free Exploration to browse the reference sky. Switch to SPHEREx Analysis to view the SPHEREx
                      Atlas. Load or open a field in Regions, then compare it in Analysis. The timeline has playback,
                      Escape, and Share. Layers highlights cached footprints.
                    </p>
                  </section>
                </div>
                <div className="flex min-w-0 flex-col gap-4">
                  <section aria-labelledby="about-imagery">
                    <h3 id="about-imagery" className="font-semibold">
                      Understanding The Images
                    </h3>
                    <p className="mt-2">
                      DSS2 Color provides the static reference background wherever SPHEREx imagery is unavailable.
                      SPHEREx coverage depends on the usable observations in the selected region and wavelength.
                    </p>
                    <p className="mt-3 text-muted-foreground">
                      These temporal composites are visualizations. They do not automatically detect motion or confirm
                      new astronomical objects. Each pixel shows its newest valid observation available through the
                      selected date; different pixels can come from different observation times.
                    </p>
                  </section>
                  <section className="sky-about-credits min-w-0 border-t pt-4" aria-labelledby="about-credits">
                    <h3 id="about-credits" className="font-semibold">
                      Data And Credits
                    </h3>
                    <p className="mt-2 text-muted-foreground">
                      Sky navigation uses Aladin Lite by CDS. Imagery comes from SPHEREx through NASA/IPAC IRSA and DSS2
                      through DSS, STScI, and CDS. Library previews show monochrome DSS2 red-band images from NASA
                      SkyView.
                    </p>
                    <p className="mt-4 text-muted-foreground">
                      <a
                        className="underline underline-offset-4"
                        href="https://aladin.cds.unistra.fr/AladinLite/"
                        target="_blank"
                        rel="noreferrer"
                      >
                        Aladin Lite 3.8.2
                      </a>{" "}
                      ·{" "}
                      <a className="underline underline-offset-4" href="/licenses/aladin-GPL-3.0.txt">
                        GPL 3.0 Notice
                      </a>{" "}
                      ·{" "}
                      <a className="underline underline-offset-4" href="/licenses/aladin-LGPL-3.0.txt">
                        LGPL 3.0 Notice
                      </a>{" "}
                      ·{" "}
                      <a
                        className="underline underline-offset-4"
                        href="https://github.com/cds-astro/aladin-lite/tree/v3.8.2"
                        target="_blank"
                        rel="noreferrer"
                      >
                        Library Source
                      </a>
                      .
                    </p>
                    <p className="mt-4 text-muted-foreground">
                      Star, deep-sky object, and constellation labels use{" "}
                      <a className="underline underline-offset-4" href="https://github.com/ofrohn/d3-celestial">
                        d3-celestial data by Olaf Frohn
                      </a>{" "}
                      ·{" "}
                      <a className="underline underline-offset-4" href="/licenses/celestial-BSD-3-Clause.txt">
                        BSD License
                      </a>
                      .
                    </p>
                    <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2">
                      <a className="underline underline-offset-4" href="https://dennise.me/privacy">
                        Privacy Policy
                      </a>
                      <a className="underline underline-offset-4" href="https://dennise.me/terms">
                        Terms Of Service
                      </a>
                    </div>
                    <p className="mt-4 text-muted-foreground">© {new Date().getUTCFullYear()} Dennise Catolos.</p>
                  </section>
                </div>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
