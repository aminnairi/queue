import { afterEach, describe, expect, test, vi } from "vitest";
import { milliseconds } from "./milliseconds";

describe("milliseconds()", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("resolves after the given number of milliseconds", async () => {
    vi.useFakeTimers();

    let resolved = false;
    const promise = milliseconds(2000).then(() => {
      resolved = true;
    });

    await vi.advanceTimersByTimeAsync(1999);
    expect(resolved).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await promise;
    expect(resolved).toBe(true);
  });

  test("resolves immediately for 0 milliseconds", async () => {
    vi.useFakeTimers();

    const promise = milliseconds(0);

    await vi.advanceTimersByTimeAsync(0);
    await expect(promise).resolves.toBeUndefined();
  });
});
