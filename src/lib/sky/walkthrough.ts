export type WalkthroughMode = "explore" | "spherex";

/** One instruction pointing at a real control. */
export type WalkthroughStep = {
  /** Control to highlight. */
  target: string;
  /** Selector that must be visible for this step to apply; defaults to the target. */
  ready?: string;
  /** Step does not apply while this selector is visible, such as a panel that must close first. */
  unless?: string;
  /** Popup that belongs with the target, such as a suggestion list, so the card does not cover it. */
  include?: string;
  title: string;
  /** One or two short, plain sentences: what to do and why. */
  text: string;
};

/** A short lesson that completes when the visitor performs any of its real UI actions. */
export type WalkthroughLesson = {
  id: string;
  name: string;
  steps: readonly WalkthroughStep[];
  complete: readonly string[];
  /** Shown when none of the steps can be pointed at, such as missing imagery. */
  unavailable: string;
};

/**
 * Picks the step that matches what is on screen: the furthest step whose control is visible.
 * Opening a panel moves forward; closing it moves back to the step that opens it.
 * Returns -1 when no step applies.
 */
export function resolveStep(steps: readonly WalkthroughStep[], visible: (selector: string) => boolean) {
  for (let index = steps.length - 1; index >= 0; index--) {
    const step = steps[index];
    if (visible(step.ready ?? step.target) && visible(step.target) && !(step.unless && visible(step.unless)))
      return index;
  }
  return -1;
}

export function walkthroughAction(action: string) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("skywander:walkthrough", { detail: action }));
}

export const WALKTHROUGH_KEY = "skywander.walkthrough.v1";

/** The browser's storage. Reading `localStorage` can itself throw when a browser blocks it. */
export function guideStorage(): Pick<Storage, "getItem" | "setItem"> {
  try {
    return window.localStorage;
  } catch {
    return { getItem: () => null, setItem: () => {} };
  }
}

const guideKey = (mode: WalkthroughMode) => (mode === "explore" ? WALKTHROUGH_KEY : `${WALKTHROUGH_KEY}.${mode}`);

/** Whether this browser closed the mode's getting-started card or started its walkthrough before. */
export function sawWalkthrough(storage: Pick<Storage, "getItem">, mode: WalkthroughMode = "explore") {
  try {
    return storage.getItem(guideKey(mode)) === "seen";
  } catch {
    return false;
  }
}

export function rememberWalkthrough(storage: Pick<Storage, "setItem">, mode: WalkthroughMode = "explore") {
  try {
    storage.setItem(guideKey(mode), "seen");
  } catch {
    // Private browsing can block storage; the card still closes for this visit.
  }
}

export function walkthroughBox(rect: DOMRect, width: number, height: number) {
  if (
    rect.width <= 0 ||
    rect.height <= 0 ||
    rect.bottom <= 0 ||
    rect.right <= 0 ||
    rect.top >= height ||
    rect.left >= width
  )
    return null;
  const left = Math.max(4, rect.left - 5);
  const top = Math.max(4, rect.top - 5);
  return {
    left,
    top,
    width: Math.min(width - 4, rect.right + 5) - left,
    height: Math.min(height - 4, rect.bottom + 5) - top,
    above: rect.top + rect.height / 2 > height / 2,
    onLeft: width >= 640 && rect.left + rect.width / 2 > width / 2,
  };
}

export type WalkthroughPlacement = {
  left: number;
  top?: number;
  bottom?: number;
  width: number;
  maxHeight: number;
};

/**
 * Places the guide card beside the highlighted control. Small controls get the card above or
 * below them; tall areas such as a whole form get it at their side so the fields stay visible.
 * Returns null when nothing fits, so the card falls back to the opposite screen corner.
 */
export function walkthroughPlacement(
  box: NonNullable<ReturnType<typeof walkthroughBox>>,
  width: number,
  height: number,
  cardWidth: number,
): WalkthroughPlacement | null {
  const margin = 16;
  const gap = 12;
  const minHeight = 140;
  const minWidth = 240;
  const clampLeft = (value: number) => Math.min(Math.max(margin, value), Math.max(margin, width - cardWidth - margin));
  const right = box.left + box.width;
  const bottom = box.top + box.height;
  const centerX = box.left + box.width / 2;
  const above = box.top - gap - margin;
  const below = height - bottom - gap - margin;
  const leftRoom = box.left - gap - margin;
  const rightRoom = width - right - gap - margin;
  const vertical = (): WalkthroughPlacement => {
    // Align the card's near edge with the control so it reads as attached to it.
    const left = clampLeft(centerX > width / 2 ? right - cardWidth : box.left);
    return above >= below
      ? { left, bottom: height - box.top + gap, width: cardWidth, maxHeight: above }
      : { left, top: bottom + gap, width: cardWidth, maxHeight: below };
  };
  const side = (): WalkthroughPlacement => {
    const size = Math.min(cardWidth, Math.max(leftRoom, rightRoom));
    const left = rightRoom >= leftRoom ? right + gap : box.left - gap - size;
    const lower = box.top + box.height / 2 > height / 2;
    return lower
      ? { left, bottom: Math.max(margin, height - bottom), width: size, maxHeight: height - 2 * margin }
      : { left, top: Math.max(margin, box.top), width: size, maxHeight: height - 2 * margin };
  };
  const tall = box.height > height * 0.35;
  const fitsVertically = Math.max(above, below) >= minHeight;
  const fitsSide = Math.max(leftRoom, rightRoom) >= minWidth;
  if (!tall && fitsVertically) return vertical();
  if (fitsSide) return side();
  if (fitsVertically) return vertical();
  return null;
}
