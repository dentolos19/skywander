export type WalkthroughStep = {
  action: string;
  id: string;
  title: string;
  description: string;
  target?: string;
  next?: string;
};

export function walkthroughAction(action: string) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("tekong:walkthrough", { detail: action }));
}

export function walkthroughNext(steps: readonly WalkthroughStep[], index: number, action: string) {
  const step = steps[index];
  if (!step || step.action !== action) return index;
  const next = step.next ? steps.findIndex((item) => item.id === step.next) : index + 1;
  return next >= 0 ? next : index + 1;
}

export const WALKTHROUGH_KEY = "tekong.walkthrough.v1";

export function sawWalkthrough(storage: Pick<Storage, "getItem">) {
  try {
    return storage.getItem(WALKTHROUGH_KEY) === "seen";
  } catch {
    return false;
  }
}

export function rememberWalkthrough(storage: Pick<Storage, "setItem">) {
  try {
    storage.setItem(WALKTHROUGH_KEY, "seen");
  } catch {
    // Private browsing can block storage; the invitation still closes for this visit.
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
