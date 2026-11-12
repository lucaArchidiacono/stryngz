import { describe, expect, it, vi } from "vitest";
import { normalizeHtmlEntities, prepareForEngine, restoreFromEngine, translateByMode } from "../../src/translation/markup-mode.js";

describe("prepareForEngine and restoreFromEngine", () => {
  it("sends XML fragments as HTML and keeps the result a fragment", () => {
    const sent = prepareForEngine("Don't <b>save</b> &amp; quit", true);
    expect(sent).toEqual({ text: "Don't <b>save</b> &amp; quit", html: true });
    expect(restoreFromEngine("Nicht <b>speichern</b> &amp; beenden&#39;", sent, true)).toBe("Nicht <b>speichern</b> &amp; beenden'");
  });

  it("escapes plain text with tags for HTML mode and decodes the result", () => {
    expect(prepareForEngine("Tom & Jerry", false)).toEqual({ text: "Tom & Jerry", html: false });

    const sent = prepareForEngine("Accept the <a href='/terms'>terms</a> & conditions", false);
    expect(sent).toEqual({ text: "Accept the <a href='/terms'>terms</a> &amp; conditions", html: true });
    expect(restoreFromEngine('Akzeptiere die <a href="/terms">AGB</a> &amp; Bedingungen', sent, false)).toBe('Akzeptiere die <a href="/terms">AGB</a> & Bedingungen');
  });
});

describe("normalizeHtmlEntities", () => {
  it("decodes entities but keeps &, < and > escaped", () => {
    expect(normalizeHtmlEntities("&#39;a&#x27; &quot;b&quot;&nbsp;&hellip; &amp; &lt;i&gt; &#38;")).toBe("'a' \"b\" … &amp; &lt;i&gt; &amp;");
  });
});

describe("translateByMode", () => {
  it("sends plain and markup items in separate requests and keeps the order", async () => {
    const send = vi.fn(async (texts: string[], html: boolean) => texts.map((text) => `${html ? "H" : "T"}:${text}`));
    const results = await translateByMode(
      { items: [{ text: "One" }, { text: "<b>Two</b>", markup: true }, { text: "Three" }], sourceLanguage: "en", targetLanguage: "de" },
      send,
    );
    expect(results).toEqual(["T:One", "H:<b>Two</b>", "T:Three"]);
    expect(send.mock.calls).toEqual([
      [["One", "Three"], false],
      [["<b>Two</b>"], true],
    ]);
  });
});
