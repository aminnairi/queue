import { afterEach, describe, expect, test, vi } from "vitest";
import { jitter } from "./jitter";

describe("jitter()", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("returns 0 when no jitter is configured", () => {
    expect(jitter(0)).toBe(0);
  });

  test("returns an integer within [0, milliseconds]", () => {
    for (let i = 0; i < 100; i++) {
      const value = jitter(1000);

      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1000);
    }
  });

  test("scales the random value into the requested range", () => {
    vi.spyOn(crypto, "getRandomValues").mockReturnValue(new Uint32Array([2 ** 31]));

    expect(jitter(1000)).toBe(500);
  });
});
