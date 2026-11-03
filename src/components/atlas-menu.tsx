import { InfoIcon, MenuIcon, XIcon } from "lucide-react";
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

export function AtlasMenu({
  mode,
  onModeChange,
  projection,
  onProjectionChange,
}: {
  mode?: "explore" | "spherex";
  onModeChange?: (mode: "explore" | "spherex") => void;
  projection?: "AIT" | "SIN";
  onProjectionChange?: (projection: "AIT" | "SIN") => void;
}) {
  const [about, setAbout] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button ref={trigger} variant="outline" size="icon" aria-label="Menu">
            <MenuIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="dark w-56" align="start">
          {onModeChange && (
            <>
              <DropdownMenuLabel>Mode</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={mode}>
                <DropdownMenuRadioItem value="explore" onSelect={() => onModeChange("explore")}>
                  Free Exploration
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="spherex" onSelect={() => onModeChange("spherex")}>
                  SPHEREx Analysis
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
            </>
          )}
          {onProjectionChange && (
            <>
              <DropdownMenuLabel>Projection</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={projection}>
                <DropdownMenuRadioItem value="AIT" onSelect={() => onProjectionChange("AIT")}>
                  All-Sky (Oval)
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="SIN" onSelect={() => onProjectionChange("SIN")}>
                  Spherical (Circle)
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuGroup>
            <DropdownMenuItem onSelect={() => setAbout(true)}>
              <InfoIcon /> About Space Tekong
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog.Root open={about} onOpenChange={setAbout}>
        <Dialog.Portal>
          <Dialog.Overlay className="atlas-about-overlay" />
          <Dialog.Content
            className="dark bg-card text-card-foreground atlas-about-dialog"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              trigger.current?.focus();
            }}
          >
            <div className="flex items-center justify-between gap-4">
              <Dialog.Title className="text-lg font-medium">About Space Tekong</Dialog.Title>
              <Dialog.Close asChild>
                <Button variant="outline" size="icon-sm" aria-label="Close about">
                  <XIcon />
                </Button>
              </Dialog.Close>
            </div>
            <Dialog.Description className="text-muted-foreground mt-4 text-sm">
              Explore the atlas and compare SPHEREx infrared observations across time.
            </Dialog.Description>
            <div className="mt-4 flex flex-col gap-4 text-sm leading-relaxed">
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
              <p>
                Use Free Exploration to browse the reference atlas without SPHEREx overlays. Switch to SPHEREx Analysis
                to view SPHEREx imagery. Places are bookmarks on one atlas map. Choose a wavelength and move the date
                slider to see the newest valid imagery available through each cutoff.
              </p>
              <p>
                DSS2 Color provides the static reference background wherever SPHEREx imagery is unavailable. SPHEREx
                coverage initially spans the northern area around the North Ecliptic Pole.
              </p>
              <p>
                These temporal composites are visualizations. They do not automatically detect motion or confirm new
                astronomical objects. Open the info panel for observation times, wavelength measurements, and quality
                details.
              </p>
              <p className="text-muted-foreground">
                Atlas navigation uses Aladin Lite by CDS. Imagery comes from SPHEREx through NASA/IPAC IRSA and DSS2
                through DSS, STScI, and CDS.
              </p>
              <p className="text-muted-foreground">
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
              <div className="flex flex-wrap gap-4">
                <a className="underline underline-offset-4" href="https://dennise.me/privacy">
                  Privacy Policy
                </a>
                <a className="underline underline-offset-4" href="https://dennise.me/terms">
                  Terms Of Service
                </a>
              </div>
              <p className="text-muted-foreground">© {new Date().getUTCFullYear()} Dennise Catolos.</p>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
