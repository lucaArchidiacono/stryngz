import { describe, it, expect } from "vitest";
import { forEachConcurrently } from "../../src/utils/concurrency.js";

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("forEachConcurrently", () => {
  it("should run the task for every item", async () => {
    const seen: number[] = [];

    await forEachConcurrently([1, 2, 3, 4, 5], 2, async (item) => {
      await tick();
      seen.push(item);
    });

    expect(seen.sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it("should never exceed the limit of tasks in flight", async () => {
    let inFlight = 0;
    let maxInFlight = 0;

    await forEachConcurrently(Array.from({ length: 20 }, (_, i) => i), 3, async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await tick();
      inFlight--;
    });

    expect(maxInFlight).toBe(3);
  });

  it("should handle a limit larger than the item count", async () => {
    const seen: string[] = [];

    await forEachConcurrently(["a", "b"], 10, async (item) => {
      seen.push(item);
    });

    expect(seen).toEqual(["a", "b"]);
  });

  it("should resolve without calling the task for no items", async () => {
    let calls = 0;

    await forEachConcurrently([], 4, async () => {
      calls++;
    });

    expect(calls).toBe(0);
  });
});
