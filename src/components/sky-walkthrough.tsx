import { ArrowLeftIcon, ArrowRightIcon, XIcon } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useRef, useState } from "react";

import { Button } from "#/components/ui/button";
import { exploreSteps } from "#/lib/sky/explore-walkthrough";
import { spherexSteps } from "#/lib/sky/spherex-walkthrough";
import {
  rememberWalkthrough,
  sawWalkthrough,
  walkthroughBox,
  walkthroughNext,
  type WalkthroughStep,
} from "#/lib/sky/walkthrough";

type Mode = "explore" | "spherex";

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
  const checked = useRef(false);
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
          <Dialog.Overlay className="sky-about-overlay" />
          <Dialog.Content
            className="dark sky-about-dialog !max-w-md !overflow-y-auto bg-card text-card-foreground [color-scheme:dark]"
            onCloseAutoFocus={(event) => {
              if (tour) event.preventDefault();
            }}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <Dialog.Title className="text-lg font-semibold">Want a Quick Tour?</Dialog.Title>
                <Dialog.Description className="mt-2 text-sm leading-6 text-muted-foreground">
                  Learn your way around the sky, or see how to compare infrared observations. You can skip any step and
                  replay either tour from Menu.
                </Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <Button variant="ghost" size="icon" aria-label="Dismiss Tour Invitation">
                  <XIcon />
                </Button>
              </Dialog.Close>
            </div>
            <div className="mt-5 flex flex-col gap-3">
              <Button className="min-h-11" onClick={() => start("explore")}>
                Tour Free Exploration
              </Button>
              <Button className="min-h-11" variant="outline" onClick={() => start("spherex")}>
                Tour SPHEREx Analysis
              </Button>
              <Button className="min-h-11" variant="ghost" onClick={dismiss}>
                Explore on My Own
              </Button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      {initialized && tour === mode && (
        <TourSteps
          key={`${tour}/${tourId}`}
          mode={mode}
          onClose={onClose}
          steps={mode === "explore" ? exploreSteps : spherexSteps}
        />
      )}
    </>
  );
}

function TourSteps({ mode, onClose, steps }: { mode: Mode; onClose: () => void; steps: readonly WalkthroughStep[] }) {
  const [index, setIndex] = useState(0);
  const [box, setBox] = useState<ReturnType<typeof walkthroughBox>>(null);
  const [copyError, setCopyError] = useState("");
  const title = useRef<HTMLHeadingElement>(null);
  const step = steps[index];
  const activeIndex = useRef(index);
  activeIndex.current = index;
  useEffect(() => {
    try {
      rememberWalkthrough(window.localStorage);
    } catch {
      /* Storage can be unavailable. */
    }
  }, []);
  useEffect(() => {
    const frame = requestAnimationFrame(() => title.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    const complete = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const next = walkthroughNext(steps, index, event.detail);
      if (next === index) return;
      setCopyError("");
      if (next >= steps.length) onClose();
      else setIndex(next);
    };
    window.addEventListener("tekong:walkthrough", complete);
    return () => window.removeEventListener("tekong:walkthrough", complete);
  }, [index, steps, onClose]);
  const copyView = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      if (activeIndex.current !== index) return;
      setCopyError("");
      const next = walkthroughNext(steps, index, step.action);
      if (next >= steps.length) onClose();
      else setIndex(next);
    } catch {
      setCopyError("The link could not be copied. Try again, or copy the browser address and skip this step.");
    }
  };
  useEffect(() => {
    let frame = 0;
    let previousTarget: Element | null = null;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const target = step.target ? document.querySelector(step.target) : null;
        if (target instanceof HTMLElement && target !== previousTarget) {
          previousTarget = target;
          target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
        }
        let rect = target?.getBoundingClientRect();
        const viewport = target?.closest('[data-slot="scroll-area-viewport"]')?.getBoundingClientRect();
        if (rect && viewport) {
          const left = Math.max(rect.left, viewport.left);
          const top = Math.max(rect.top, viewport.top);
          rect = new DOMRect(
            left,
            top,
            Math.min(rect.right, viewport.right) - left,
            Math.min(rect.bottom, viewport.bottom) - top,
          );
        }
        const next = rect ? walkthroughBox(rect, window.innerWidth, window.innerHeight) : null;
        setBox((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
      });
    };
    const observer = new MutationObserver(measure);
    const resize = () => {
      previousTarget = null;
      measure();
    };
    observer.observe(document.body, { attributes: true, childList: true, subtree: true });
    window.addEventListener("resize", resize);
    window.addEventListener("scroll", measure, true);
    measure();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      window.removeEventListener("scroll", measure, true);
    };
  }, [step.target]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [onClose]);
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
        aria-label={`${mode === "explore" ? "Free Exploration" : "SPHEREx Analysis"} Walkthrough`}
        className="dark sky-tour bg-card text-card-foreground"
        role="dialog"
        aria-modal="false"
        data-above={box?.above}
        data-left={box?.onLeft}
      >
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs font-medium text-primary">
            {mode === "explore" ? "Free Exploration" : "SPHEREx Analysis"} · {index + 1} of {steps.length}
          </p>
          <Button aria-label="Close Walkthrough" size="icon-sm" variant="ghost" onClick={onClose}>
            <XIcon />
          </Button>
        </div>
        <div aria-live="polite" aria-atomic="true">
          <h2 ref={title} tabIndex={-1} className="mt-2 text-base font-semibold outline-none">
            {step.title}
          </h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">{step.description}</p>
        </div>
        {!box && step.target && (
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            If this control is not visible yet, reopen its panel or skip this step until data is available.
          </p>
        )}
        <p className="mt-3 text-xs leading-5 text-muted-foreground">
          Complete the action to continue automatically. You can skip a step if data or a control is unavailable.
        </p>
        {(step.action === "share" || step.action === "view-shared") && (
          <Button
            className="mt-3 min-h-10 w-full"
            data-walkthrough={mode === "explore" ? "copy-view" : "share"}
            onClick={() => void copyView()}
          >
            Copy View Link
          </Button>
        )}
        {copyError && (
          <p role="status" className="mt-2 text-xs">
            {copyError}
          </p>
        )}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Skip Tour
          </Button>
          <div className="flex min-w-0 flex-wrap justify-end gap-2">
            <Button
              aria-label="Previous Walkthrough Step"
              variant="outline"
              size="sm"
              disabled={index === 0}
              onClick={() => {
                setIndex(index - 1);
                setCopyError("");
                title.current?.focus({ preventScroll: true });
              }}
            >
              <ArrowLeftIcon /> Back
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setCopyError("");
                if (index === steps.length - 1) onClose();
                else setIndex(index + 1);
              }}
            >
              {index === steps.length - 1 ? "Finish Tour" : "Skip This Step"}
              <ArrowRightIcon />
            </Button>
          </div>
        </div>
      </section>
    </>
  );
}
