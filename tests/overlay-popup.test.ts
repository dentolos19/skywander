import { expect, test } from "bun:test";

import { escapeCatalogText } from "../src/components/use-sky-overlays";

test("catalog data cannot inject markup into Aladin popups", () => {
  expect(escapeCatalogText(`WISE <img src="x" onerror='alert(1)'>&`)).toBe(
    "WISE &lt;img src=&quot;x&quot; onerror=&#39;alert(1)&#39;&gt;&amp;",
  );
});
