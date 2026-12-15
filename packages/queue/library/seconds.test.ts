import { afterEach, describe, expect, test, vi } from "vitest";
import { seconds } from "./seconds";

describe("seconds()", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("resolves after the given number of seconds", async () => {
    vi.useFakeTimers();

    let resolved = false;
    const promise = seconds(2).then(() => {
      resolved = true;
    });

    await vi.advanceTimersByTimeAsync(1999);
    expect(resolved).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await promise;
    expect(resolved).toBe(true);
  });

  test("resolves immediately for 0 seconds", async () => {
    vi.useFakeTimers();

    const promise = seconds(0);

    await vi.advanceTimersByTimeAsync(0);
    await expect(promise).resolves.toBeUndefined();
  });
});
