import { describe, expect, test } from "bun:test";

import { DEFAULT_COMPARE, DEFAULT_DISPLAY, displayCuts, layerStyles, SKY_LEVEL } from "../src/lib/atlas/display";

const gray = (value: number, [low, high]: [number, number]) =>
  Math.min(255, Math.max(0, ((value - low) / (high - low)) * 255));

describe("display adjustments", () => {
  test("default contrast matches the reviewed 400% sky-pivot prototype", () => {
    const cuts = displayCuts(DEFAULT_DISPLAY);
    expect(cuts).toEqual([9, 72.75]);
    // Prototype mapping: output = 12 + (input - 12) x 4.
    for (const input of [0, 8, 12, 20, 40, 72]) {
      expect(gray(input, cuts)).toBeCloseTo(Math.min(255, Math.max(0, SKY_LEVEL + (input - SKY_LEVEL) * 4)), 5);
    }
  });

  test("keeps the sky dark at every contrast and darkens it when hiding noise", () => {
    for (let contrast = 100; contrast <= 800; contrast += 25) {
      expect(gray(SKY_LEVEL, displayCuts({ contrast, noise: 0 }))).toBeCloseTo(SKY_LEVEL, 1);
    }
    expect(displayCuts({ contrast: 100, noise: 0 })).toEqual([0, 255]);
    expect(gray(SKY_LEVEL, displayCuts({ contrast: 400, noise: 10 }))).toBe(0);
    const [low, high] = displayCuts({ contrast: 800, noise: 40 });
    expect(high).toBeGreaterThan(low);
  });

  test("styles date layers for each comparison mode", () => {
    const colour = layerStyles({ ...DEFAULT_DISPLAY, invert: true }, { ...DEFAULT_COMPARE, mode: "colour" }, true);
    expect(colour.a).toEqual({ colormap: "tekong-red", reversed: false, opacity: 1 });
    expect(colour.b).toMatchObject({ colormap: "tekong-cyan", additive: true, opacity: 1, reversed: false });
    expect(layerStyles(DEFAULT_DISPLAY, DEFAULT_COMPARE, true).b.opacity).toBe(0);
    // Blink and fade show one date at a time: a later snapshot already contains the earlier one.
    const blinkA = layerStyles(DEFAULT_DISPLAY, { ...DEFAULT_COMPARE, mode: "blink" }, false);
    expect([blinkA.a.opacity, blinkA.b.opacity]).toEqual([1, 0]);
    const blinkB = layerStyles(DEFAULT_DISPLAY, { ...DEFAULT_COMPARE, mode: "blink" }, true);
    expect([blinkB.a.opacity, blinkB.b.opacity]).toEqual([0, 1]);
    const fade = layerStyles({ ...DEFAULT_DISPLAY, invert: true }, { mode: "fade", fade: 0.3 }, true);
    expect(fade.a).toEqual({ colormap: "native", reversed: false, opacity: 0.7 });
    expect(fade.b).toEqual({ colormap: "native", reversed: false, additive: false, opacity: 0.3 });
    const single = layerStyles({ ...DEFAULT_DISPLAY, invert: true }, DEFAULT_COMPARE, true);
    expect(single.a).toEqual({ colormap: "native", reversed: true, opacity: 1 });
  });
});
