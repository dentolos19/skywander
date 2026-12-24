import { Dialog } from "@base-ui/react/dialog";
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
  TelescopeIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { SkyProcessingQuota } from "#/components/sky-processing-quota";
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
      <DropdownMenu
        modal={!walkthroughActive}
        onOpenChange={(_open, details) => {
          const target = details.event.target;
          // Presses on the guided walkthrough never dismiss the menu.
          if (details.reason === "outside-press" && target instanceof Element && target.closest(".sky-tour"))
            details.cancel();
        }}
      >
        <DropdownMenuTrigger
          render={<Button ref={trigger} variant="outline" size="icon" aria-label="Menu" data-walkthrough="menu" />}
        >
          <MenuIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="dark w-72 max-w-[calc(100vw-2rem)] p-1.5" align="start">
          {onModeChange && (
            <>
              <DropdownMenuRadioGroup value={mode}>
                <DropdownMenuLabel>Mode</DropdownMenuLabel>
                <DropdownMenuRadioItem
                  className="min-h-10 gap-2 px-2"
                  value="explore"
                  onClick={() => onModeChange("explore")}
                >
                  <CompassIcon className="text-muted-foreground" /> Free Exploration
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem
                  className="min-h-10 gap-2 px-2"
                  value="spherex"
                  onClick={() => onModeChange("spherex")}
                >
                  <TelescopeIcon className="text-muted-foreground" /> SPHEREx Analysis
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
            </>
          )}
          {onProjectionChange && (
            <>
              <DropdownMenuRadioGroup value={projection}>
                <DropdownMenuLabel>Projection</DropdownMenuLabel>
                <DropdownMenuRadioItem
                  className="min-h-10 gap-2 px-2"
                  value="AIT"
                  onClick={() => onProjectionChange("AIT")}
                >
                  <OrbitIcon className="text-muted-foreground" /> All-Sky (Oval)
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem
                  className="min-h-10 gap-2 px-2"
                  value="SIN"
                  onClick={() => onProjectionChange("SIN")}
                >
                  <Globe2Icon className="text-muted-foreground" /> Spherical (Circle)
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
            </>
          )}
          {onWalkthrough && (
            <>
              <DropdownMenuGroup>
                <DropdownMenuLabel>Guided Walkthroughs</DropdownMenuLabel>
                <DropdownMenuItem className="min-h-10 gap-2 px-2" onClick={() => onWalkthrough("explore")}>
                  <MapIcon /> Free Exploration Walkthrough
                </DropdownMenuItem>
                <DropdownMenuItem className="min-h-10 gap-2 px-2" onClick={() => onWalkthrough("spherex")}>
                  <TelescopeIcon /> SPHEREx Analysis Walkthrough
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuGroup>
            {onShare && (
              <DropdownMenuItem className="min-h-10 gap-2 px-2" data-walkthrough="share" onClick={onShare}>
                <Share2Icon /> Copy View Link
              </DropdownMenuItem>
            )}
            <DropdownMenuItem className="min-h-10 gap-2 px-2" onClick={() => setAbout(true)}>
              <InfoIcon /> About Skywander
            </DropdownMenuItem>
          </DropdownMenuGroup>
          {/* Only SPHEREx work uses the quotas, so visitors who are just exploring do not have to read past them. */}
          {mode === "spherex" && (
            <>
              <DropdownMenuSeparator />
              <SkyProcessingQuota />
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog.Root open={about} onOpenChange={setAbout}>
        <Dialog.Portal>
          <Dialog.Backdrop className="sky-about-overlay" />
          <Dialog.Popup
            className="dark sky-about-dialog bg-card text-card-foreground [color-scheme:dark]"
            finalFocus={trigger}
          >
            <div className="flex shrink-0 items-start justify-between gap-4">
              <div className="min-w-0">
                <Dialog.Title className="text-lg leading-6 font-semibold tracking-tight">About Skywander</Dialog.Title>
                <Dialog.Description className="mt-2 text-sm leading-5 text-muted-foreground">
                  Explore the night sky, learn what you find, and see how it changes over time.
                </Dialog.Description>
              </div>
              <Dialog.Close
                render={<Button variant="ghost" size="icon" className="shrink-0" aria-label="Close about" />}
              >
                <XIcon />
              </Dialog.Close>
            </div>
            <div className="sky-about-body mt-5 text-sm leading-relaxed">
              <p>
                Skywander is a free sky viewer for everyone. Search for stars, galaxies, nebulae, and constellations, or
                pick a point and find out what is there.
              </p>
              <div className="sky-about-columns mt-4">
                <div className="flex min-w-0 flex-col gap-4">
                  <section aria-labelledby="about-team">
                    <h3 id="about-team" className="font-semibold">
                      Built By Team Tekong
                    </h3>
                    <p className="mt-2">
                      Skywander began as Space Tekong, made by{" "}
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
                      . The team took on{" "}
                      <a
                        className="underline underline-offset-4"
                        href="https://www.spaceappschallenge.org/2026/challenges/planet-x-and-spherex/"
                      >
                        Planet X and SPHEREx
                      </a>
                      , which asks for an easy way to compare SPHEREx images over time and look for changes.
                    </p>
                  </section>
                  <section className="border-t pt-4" aria-labelledby="about-exploration">
                    <h3 id="about-exploration" className="font-semibold">
                      See The Sky Change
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
                      Atlas. Load or open a field in Regions, then compare it in Analysis. Choose timeline dates using
                      the day numbers; hover or focus for the full dates. Escape and Share are on the viewing-region
                      card. Layers highlights cached footprints.
                    </p>
                  </section>
                </div>
                <div className="flex min-w-0 flex-col gap-4">
                  <section className="sky-about-credits min-w-0" aria-labelledby="about-credits">
                    <h3 id="about-credits" className="font-semibold">
                      Data And Credits
                    </h3>
                    <p className="mt-2 text-muted-foreground">
                      Sky navigation uses Aladin Lite by CDS. Imagery comes from SPHEREx through NASA/IPAC IRSA and DSS2
                      through DSS, STScI, and CDS. Library previews show DSS2 color images from CDS, or red-band images
                      from NASA SkyView when CDS is unavailable. Names are looked up through CDS Sesame and NASA MAST.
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
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
