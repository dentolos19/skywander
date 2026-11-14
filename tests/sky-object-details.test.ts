import { expect, test } from "bun:test";

import { selectedGalleryIndex } from "../src/components/sky-object-details";

test("a failed thumbnail does not replace the image currently being viewed", () => {
  const images = ["first", "selected", "last"].map((url) => ({ url, caption: url, source: url }));
  const selected = images[1].url;
  const remaining = images.filter(({ url }) => url !== "first");

  expect(images[selectedGalleryIndex(images, selected)].url).toBe("selected");
  expect(remaining[selectedGalleryIndex(remaining, selected)].url).toBe("selected");
  expect(selectedGalleryIndex(remaining, "unavailable")).toBe(0);
});
