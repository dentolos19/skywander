import { mock } from "bun:test";

export function mockFetch<T extends (...args: Parameters<typeof fetch>) => ReturnType<typeof fetch>>(
  implementation: T,
) {
  return Object.assign(mock(implementation), { preconnect: globalThis.fetch.preconnect });
}
