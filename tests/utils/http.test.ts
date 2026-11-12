import { describe, expect, it, vi } from "vitest";
import { requestJson } from "../../src/utils/http.js";
import { fakeFetch, jsonResponse, testHttp } from "../helpers.js";

describe("requestJson", () => {
  it("sends JSON and parses the reply", async () => {
    const { fetch, requests } = fakeFetch(() => jsonResponse({ ok: true }));
    const response = await requestJson({ url: "https://api.test/x", body: { a: 1 }, headers: { "X-Key": "k" } }, { fetch });

    expect(response).toMatchObject({ status: 200, ok: true, body: { ok: true } });
    expect(requests[0]).toMatchObject({
      url: "https://api.test/x",
      method: "POST",
      body: { a: 1 },
      headers: { "content-type": "application/json", accept: "application/json", "x-key": "k" },
    });
  });

  it("retries rate limits and server errors, honoring Retry-After", async () => {
    const sleep = vi.fn(async () => {});
    const { fetch, requests } = fakeFetch((_, index) =>
      index === 0 ? jsonResponse({}, 429, { "Retry-After": "2" }) : index === 1 ? jsonResponse({}, 503) : jsonResponse({ done: true }),
    );

    const response = await requestJson({ url: "https://api.test" }, { fetch, sleep, baseDelayMs: 100 });

    expect(response.body).toEqual({ done: true });
    expect(requests).toHaveLength(3);
    expect(sleep).toHaveBeenNthCalledWith(1, 2000);
    expect(sleep).toHaveBeenNthCalledWith(2, 200);
  });

  it("returns the last response when retries run out, and never retries other errors", async () => {
    const busy = fakeFetch(() => jsonResponse({ message: "busy" }, 503));
    expect((await requestJson({ url: "https://api.test" }, testHttp(busy.fetch, 2))).status).toBe(503);
    expect(busy.requests).toHaveLength(3);

    const forbidden = fakeFetch(() => jsonResponse({ message: "Wrong key" }, 403));
    expect((await requestJson({ url: "https://api.test" }, testHttp(forbidden.fetch, 2))).status).toBe(403);
    expect(forbidden.requests).toHaveLength(1);
  });

  it("retries network errors and then throws a readable error without the query string", async () => {
    const fetch = vi.fn(async (): Promise<Response> => {
      throw new TypeError("fetch failed");
    });
    await expect(requestJson({ url: "https://api.test/v2/translate?key=secret" }, testHttp(fetch, 1))).rejects.toThrow(
      "Request to api.test/v2/translate failed: fetch failed",
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
