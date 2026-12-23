import { Dialog } from "@base-ui/react/dialog";
import { ArrowRightIcon, CheckIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "#/components/ui/button";
import { exploreLessons } from "#/lib/sky/explore-walkthrough";
import { spherexLessons } from "#/lib/sky/spherex-walkthrough";
import {
  rememberWalkthrough,
  resolveStep,
  sawWalkthrough,
  walkthroughBox,
  type WalkthroughLesson,
  type WalkthroughMode as Mode,
  walkthroughPlacement,
} from "#/lib/sky/walkthrough";

const LESSONS: Record<Mode, readonly WalkthroughLesson[]> = { explore: exploreLessons, spherex: spherexLessons };
const modeName = (mode: Mode) => (mode === "explore" ? "Free Exploration" : "SPHEREx Analysis");
const CARD_WIDTH = 320;

export function SkyWalkthrough({
  initialized,
  mode,
  onClose,
  onStart,
  tour,
  tourId,
}: {
  initialized: boolean;
  mode: Mode;
  onClose: () => void;
  onStart: (mode: Mode) => void;
  tour: Mode | null;
  tourId: number;
}) {
  const [invitation, setInvitation] = useState(false);
  const [finished, setFinished] = useState<Mode | null>(null);
  const checked = useRef(false);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!initialized || checked.current) return;
    checked.current = true;
    let seen = false;
    try {
      seen = sawWalkthrough(window.localStorage);
    } catch {
      /* Storage can be unavailable. */
    }
    // oxlint-disable-next-line react/set-state-in-effect -- Read browser-only preferences after map initialization.
    setInvitation(!seen && !tour);
  }, [initialized, tour]);
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- A newly started guide replaces the finish card.
    if (tour) setFinished(null);
  }, [tour, tourId]);
  const dismiss = () => {
    try {
      rememberWalkthrough(window.localStorage);
    } catch {
      /* Keep this visit usable without storage. */
    }
    setInvitation(false);
  };
  const start = (value: Mode) => {
    dismiss();
    setFinished(null);
    onStart(value);
  };
  return (
    <>
      <Dialog.Root
        open={invitation && !tour}
        onOpenChange={(open) => {
          if (!open) dismiss();
        }}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className="sky-about-overlay" />
          <Dialog.Popup
            className="dark sky-about-dialog !max-w-md !overflow-y-auto bg-card text-card-foreground [color-scheme:dark]"
            finalFocus={!tour}
            initialFocus={first}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <Dialog.Title className="text-lg font-semibold">New Here?</Dialog.Title>
                <Dialog.Description className="mt-2 text-sm leading-6 text-muted-foreground">
                  Wander the night sky on your own, or let a two-minute guide show you each control while you try it.
                  You can replay it from Menu.
                </Dialog.Description>
              </div>
              <Dialog.Close render={<Button variant="ghost" size="icon" aria-label="Dismiss Walkthrough Invitation" />}>
                <XIcon />
              </Dialog.Close>
            </div>
            <div className="mt-5 flex flex-col gap-3">
              <Button ref={first} className="min-h-11" onClick={() => start("explore")}>
                Show Me Around
              </Button>
              <Button className="min-h-11" variant="outline" onClick={dismiss}>
                Explore on My Own
              </Button>
              <Button className="min-h-11 text-muted-foreground" variant="ghost" onClick={() => start("spherex")}>
                Show Me SPHEREx Analysis
              </Button>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
      {initialized && tour === mode && (
        <Guide
          key={`${tour}/${tourId}`}
          lessons={LESSONS[mode]}
          mode={mode}
          onClose={onClose}
          onComplete={() => {
            setFinished(mode);
            onClose();
          }}
        />
      )}
      {initialized && finished && !tour && (
        <Finished finished={finished} onClose={() => setFinished(null)} onStart={start} />
      )}
    </>
  );
}

function visibleBox(selector: string) {
  for (const element of document.querySelectorAll(selector)) {
    if (!(element instanceof HTMLElement)) continue;
    let rect = element.getBoundingClientRect();
    const viewport = element.closest('[data-slot="scroll-area-viewport"]')?.getBoundingClientRect();
    if (viewport) {
      const left = Math.max(rect.left, viewport.left);
      const top = Math.max(rect.top, viewport.top);
      rect = new DOMRect(
        left,
        top,
        Math.min(rect.right, viewport.right) - left,
        Math.min(rect.bottom, viewport.bottom) - top,
      );
    }
    const box = walkthroughBox(rect, window.innerWidth, window.innerHeight);
    if (box) return { element, box };
  }
  return null;
}

/** Shows one instruction beside the matching control and follows the visitor's real actions. */
function Guide({
  lessons,
  mode,
  onClose,
  onComplete,
}: {
  lessons: readonly WalkthroughLesson[];
  mode: Mode;
  onClose: () => void;
  onComplete: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [praise, setPraise] = useState<string | null>(null);
  const [layout, setLayout] = useState<{
    step: number;
    box: ReturnType<typeof walkthroughBox>;
    place: ReturnType<typeof walkthroughPlacement>;
    measured: boolean;
  }>({ step: -1, box: null, place: null, measured: false });
  const title = useRef<HTMLHeadingElement>(null);
  const lesson = lessons[index];
  const step = layout.step >= 0 ? lesson.steps[layout.step] : null;

  useEffect(() => {
    try {
      rememberWalkthrough(window.localStorage);
    } catch {
      /* Storage can be unavailable. */
    }
  }, []);
  const focused = useRef(false);
  useEffect(() => {
    // Focus the card once, after it first appears; later steps keep focus on the visitor's control.
    if (!layout.measured || focused.current) return;
    focused.current = true;
    title.current?.focus({ preventScroll: true });
  }, [layout.measured]);

  useEffect(() => {
    const listen = (event: Event) => {
      if (!(event instanceof CustomEvent) || typeof event.detail !== "string") return;
      if (!lesson.complete.includes(event.detail)) return;
      if (index === lessons.length - 1) {
        onComplete();
        return;
      }
      setPraise(lesson.name);
      setIndex(index + 1);
    };
    window.addEventListener("skywander:walkthrough", listen);
    return () => window.removeEventListener("skywander:walkthrough", listen);
  }, [index, lesson, lessons.length, onComplete]);

  useEffect(() => {
    let frame = 0;
    let previous: Element | null = null;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const width = window.innerWidth;
        const height = window.innerHeight;
        const current = resolveStep(lesson.steps, (selector) => visibleBox(selector) !== null);
        const found = current >= 0 ? visibleBox(lesson.steps[current].target) : null;
        if (found && found.element !== previous) {
          previous = found.element;
          found.element.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
        }
        const extra = current >= 0 ? lesson.steps[current].include : undefined;
        const popup = found && extra ? visibleBox(extra)?.box : null;
        const box =
          found && popup
            ? {
                ...found.box,
                left: Math.min(found.box.left, popup.left),
                top: Math.min(found.box.top, popup.top),
                width:
                  Math.max(found.box.left + found.box.width, popup.left + popup.width) -
                  Math.min(found.box.left, popup.left),
                height:
                  Math.max(found.box.top + found.box.height, popup.top + popup.height) -
                  Math.min(found.box.top, popup.top),
              }
            : (found?.box ?? null);
        const next = {
          measured: true,
          step: current,
          box,
          place: box ? walkthroughPlacement(box, width, height, Math.min(CARD_WIDTH, width - 32)) : null,
        };
        setLayout((value) => (JSON.stringify(value) === JSON.stringify(next) ? value : next));
      });
    };
    const observer = new MutationObserver(measure);
    observer.observe(document.body, { attributes: true, childList: true, subtree: true });
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    measure();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [lesson]);

  const { box, place, measured } = layout;
  const skip = () => {
    if (index === lessons.length - 1) onComplete();
    else {
      setPraise(null);
      setIndex(index + 1);
    }
  };
  // Wait for the first measurement so the card never flashes fallback text before finding its control.
  if (!measured) return null;
  return (
    <>
      {box && (
        <div
          aria-hidden="true"
          className="sky-tour-highlight"
          style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
        />
      )}
      <section
        aria-label={`${modeName(mode)} Walkthrough`}
        aria-modal="false"
        className="dark sky-tour bg-card text-card-foreground"
        data-above={place ? undefined : box?.above}
        data-left={place ? undefined : box?.onLeft}
        role="dialog"
        style={
          place
            ? {
                left: place.left,
                top: place.top ?? "auto",
                bottom: place.bottom ?? "auto",
                right: "auto",
                width: place.width,
                maxHeight: place.maxHeight,
              }
            : undefined
        }
      >
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs font-medium text-primary">
            {lesson.name} · {index + 1} of {lessons.length}
          </p>
          <Button aria-label="End Walkthrough" size="icon-sm" variant="ghost" onClick={onClose}>
            <XIcon />
          </Button>
        </div>
        <div aria-hidden="true" className="mt-2 flex gap-1">
          {lessons.map((item, position) => (
            <span
              key={item.id}
              className={`h-1 flex-1 rounded-full ${position <= index ? "bg-primary" : "bg-muted"}`}
            />
          ))}
        </div>
        <div aria-live="polite" aria-atomic="true">
          {praise && (
            <p className="mt-3 flex items-center gap-1.5 text-xs font-medium text-primary">
              <CheckIcon className="size-3.5" aria-hidden="true" /> Nice! {praise} done.
            </p>
          )}
          <h2 ref={title} tabIndex={-1} className="mt-2 text-base font-semibold outline-none">
            {step?.title ?? lesson.name}
          </h2>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">{step?.text ?? lesson.unavailable}</p>
        </div>
        <div className="mt-3 flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            {step ? "Try it now. The guide follows you." : "Skip if this is not available yet."}
          </p>
          <Button size="sm" variant="ghost" onClick={skip}>
            Skip <ArrowRightIcon />
          </Button>
        </div>
      </section>
    </>
  );
}

function Finished({
  finished,
  onClose,
  onStart,
}: {
  finished: Mode;
  onClose: () => void;
  onStart: (mode: Mode) => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const other: Mode = finished === "explore" ? "spherex" : "explore";
  useEffect(() => {
    const frame = requestAnimationFrame(() => title.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <section
      aria-label={`${modeName(finished)} Walkthrough Complete`}
      aria-modal="false"
      className="dark sky-tour bg-card text-card-foreground"
      role="dialog"
    >
      <div className="flex items-start justify-between gap-3">
        <h2 ref={title} tabIndex={-1} className="flex items-center gap-2 text-base font-semibold outline-none">
          <CheckIcon className="size-4 text-primary" aria-hidden="true" />
          {finished === "explore" ? "Nice Work!" : "You Are All Set"}
        </h2>
        <Button aria-label="Close" size="icon-sm" variant="ghost" onClick={onClose}>
          <XIcon />
        </Button>
      </div>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">
        {finished === "explore"
          ? "You know the basics of exploring the sky. Next, learn how to study real SPHEREx observations."
          : "You can open regions, step through dates, and use the analysis tools. Replay either guide from Menu."}
      </p>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onClose}>
          Done
        </Button>
        <Button size="sm" onClick={() => onStart(other)}>
          {finished === "explore" ? "Continue With SPHEREx" : "Free Exploration Guide"} <ArrowRightIcon />
        </Button>
      </div>
    </section>
  );
}
