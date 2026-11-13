/** Browser-side comparison and display settings for loaded SPHEREx snapshots (ADR 0065). */

export const STRETCHES = ["linear", "sqrt", "asinh", "log"] as const;
export type Stretch = (typeof STRETCHES)[number];
export const COMPARE_MODES = ["off", "colour", "blink", "fade"] as const;
export type CompareMode = (typeof COMPARE_MODES)[number];

/**
 * "native" keeps the PNG alpha channel, so the reference sky shows where a date has no photo. Blink and
 * fade show one date at a time through opacity, because a later snapshot already contains the earlier
 * one. Aladin 3.8.2 draws custom colour maps opaque, so two-colour mode shows black where date A has
 * tiles but no photo.
 */
export const SINGLE_COLORMAP = "native";
export const COMPARE_A_COLORMAP = "tekong-red";
export const COMPARE_B_COLORMAP = "tekong-cyan";
export const COMPARE_COLORMAPS = {
  [COMPARE_A_COLORMAP]: ["#000000", "#ff0000"],
  [COMPARE_B_COLORMAP]: ["#000000", "#00ffff"],
} as const;

/**
 * Grey level of the dark sky in published snapshot PNGs. The worker maps the 1st-99th percentile
 * linearly to 0-255, which puts the typical sky near 8-12.
 */
export const SKY_LEVEL = 12;

export type DisplaySettings = { contrast: number; stretch: Stretch; noise: number; invert: boolean };
export const DEFAULT_DISPLAY: DisplaySettings = { contrast: 400, stretch: "linear", noise: 0, invert: false };
export const CONTRAST_RANGE = { min: 100, max: 800, step: 25 } as const;
export const NOISE_RANGE = { min: 0, max: 40, step: 1 } as const;

/**
 * Contrast pivots on the sky level so the background stays dark: output = sky + (input - sky) x gain,
 * expressed as Aladin low and high cuts. Hiding background noise raises the low cut.
 */
export function displayCuts({ contrast, noise }: Pick<DisplaySettings, "contrast" | "noise">): [number, number] {
  const gain = Math.max(1, contrast / 100);
  const low = SKY_LEVEL - SKY_LEVEL / gain + Math.max(0, noise);
  const high = SKY_LEVEL + (255 - SKY_LEVEL) / gain;
  return [round(low), round(Math.max(high, low + 1))];
}

export type CompareSettings = { mode: CompareMode; snapshot?: string; fade: number };
export const DEFAULT_COMPARE: CompareSettings = { mode: "off", fade: 0.5 };
export const BLINK_MS = 700;

/** Colour map and opacity for date A (the timeline date) and date B (the comparison date). */
export function layerStyles(display: DisplaySettings, compare: CompareSettings, blinkOn: boolean) {
  const colour = compare.mode === "colour";
  const reversed = display.invert && compare.mode === "off";
  const showB = { off: 0, colour: 1, blink: blinkOn ? 1 : 0, fade: compare.fade }[compare.mode];
  return {
    a: {
      colormap: colour ? COMPARE_A_COLORMAP : SINGLE_COLORMAP,
      reversed,
      opacity: compare.mode === "blink" || compare.mode === "fade" ? 1 - showB : 1,
    },
    b: { colormap: colour ? COMPARE_B_COLORMAP : SINGLE_COLORMAP, reversed, additive: colour, opacity: showB },
  };
}

const round = (value: number) => Math.round(value * 100) / 100;
