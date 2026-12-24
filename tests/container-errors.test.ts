import { expect, test } from "bun:test";

import { containerFailure } from "../src/lib/atlas/container-errors.server";

test("runtime failures give specific recovery actions without leaking provider details", () => {
  for (const [detail, reason, action] of [
    ["Maximum number of running container instances exceeded", "capacity", "busy"],
    ["A call to blockConcurrencyWhile waited for too long", "timeout", "too long"],
    ["Durable Object container unavailable", "restarting", "restarting"],
    ["Runtime signalled a new version rollout", "restarting", "updating"],
    ["private postgresql://secret@host/database", "unavailable", "temporarily unavailable"],
  ]) {
    const result = containerFailure(new Error(detail));
    expect(result.reason).toBe(reason);
    expect(result.message).toContain(action);
    expect(result.message).not.toContain(detail);
    expect(result.status).toBe(503);
    expect(result.retry_after_seconds).toBe(60);
  }
});
