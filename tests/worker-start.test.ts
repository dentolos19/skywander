import { afterEach, expect, test } from "bun:test";

import "./container";
import { execute, run } from "./database";

const { env } = await import("cloudflare:workers");
const { startWorkers } = await import("../src/lib/atlas/regions.server");
const previous = env.WORKER;

afterEach(() => {
  env.WORKER = previous;
  execute.mockReset();
});

test("queue admission wakes one slot per outstanding request and none for a drained queue", async () => {
  const names: string[] = [];
  env.WORKER = {
    idFromName: (name: string) => name,
    get: (name: string) => ({ wake: async () => names.push(name) }),
  } as never;
  execute.mockResolvedValueOnce([{ slots: 2 }]);
  await run(startWorkers());
  expect(names).toEqual(["atlas-regions", "atlas-regions-1"]);
  execute.mockResolvedValueOnce([{ slots: 0 }]);
  await run(startWorkers());
  expect(names).toHaveLength(2);
});
