import { afterEach, expect, test } from "bun:test";

import "./helpers/container";
import { execute, run } from "./helpers/database";

const { env } = await import("cloudflare:workers");
const { startWorkers } = await import("../src/lib/atlas/regions.server");
const previous = env.OBSERVATORY;

afterEach(() => {
  env.OBSERVATORY = previous;
  execute.mockReset();
});

test("queue admission wakes one slot per outstanding request and none for a drained queue", async () => {
  const names: string[] = [];
  env.OBSERVATORY = {
    idFromName: (name: string) => name,
    get: (name: string) => ({ wake: async () => names.push(name) }),
  } as never;
  execute.mockResolvedValueOnce([{ slots: 2 }]);
  await run(startWorkers());
  expect(names).toEqual(["region-0", "region-1"]);
  execute.mockResolvedValueOnce([{ slots: 0 }]);
  await run(startWorkers());
  expect(names).toHaveLength(2);
});
