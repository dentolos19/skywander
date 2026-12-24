import { mock } from "bun:test";

/** Stands in for `fetch`, and like the Workers runtime refuses `redirect: "error"`, which Bun would accept. */
export function mockFetch<T extends (...args: Parameters<typeof fetch>) => ReturnType<typeof fetch>>(
  implementation: T,
) {
  const strict = (...args: Parameters<typeof fetch>) => {
    const redirect = args[1]?.redirect ?? (args[0] instanceof Request ? args[0].redirect : undefined);
    if (redirect === "error") throw new TypeError('Invalid redirect value. Use "follow" or "manual".');
    return implementation(...args);
  };
  return Object.assign(mock(strict as T), { preconnect: globalThis.fetch.preconnect });
}
