import { describe, expect, it } from "vitest";
import { chunkByBudget, mapWithConcurrency } from "../../src/utils/concurrency.js";

describe("mapWithConcurrency", () => {
  it("runs at most `limit` calls at once and keeps the order of the input", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const results = await mapWithConcurrency([30, 10, 20, 0, 15], 2, async (delay, index) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, delay / 10));
      inFlight--;
      return `${index}:${delay}`;
    });

    expect(results).toEqual(["0:30", "1:10", "2:20", "3:0", "4:15"]);
    expect(maxInFlight).toBe(2);
  });
});

describe("chunkByBudget", () => {
  it("limits batches by item count and size, giving an oversized item a batch of its own", () => {
    const size = (text: string) => text.length;
    expect(chunkByBudget(["a", "b", "c", "d", "e"], 2, 100, size)).toEqual([["a", "b"], ["c", "d"], ["e"]]);
    expect(chunkByBudget(["aaa", "bbb", "ccc"], 10, 6, size)).toEqual([["aaa", "bbb"], ["ccc"]]);
    expect(chunkByBudget(["a", "bbbbbbbb", "c"], 10, 4, size)).toEqual([["a"], ["bbbbbbbb"], ["c"]]);
  });
});
