export type ExposureCompareMode = "add" | "difference";

export function compareExposurePixels(a: Uint8ClampedArray, b: Uint8ClampedArray, mode: ExposureCompareMode) {
  if (a.length !== b.length || a.length % 4 !== 0) throw new Error("Exposure images have different dimensions.");
  const pixels = new Uint8ClampedArray(a.length);
  let overlap = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (!a[i + 3] || !b[i + 3]) continue;
    overlap++;
    pixels[i + 3] = Math.min(a[i + 3], b[i + 3]);
    if (mode === "add") {
      const mean = Math.round((a[i] + b[i]) / 2);
      pixels[i] = mean;
      pixels[i + 1] = mean;
      pixels[i + 2] = mean;
    } else {
      const difference = b[i] - a[i];
      pixels[i] = Math.max(0, difference);
      pixels[i + 1] = Math.max(0, -difference);
      pixels[i + 2] = Math.max(0, -difference);
    }
  }
  return { pixels, overlap };
}
