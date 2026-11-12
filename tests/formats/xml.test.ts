import { describe, expect, it } from "vitest";
import { FormatParseError, type LocalizationDocument } from "../../src/formats/types.js";
import { parseAndroidXml, serializeAndroidXml } from "../../src/formats/xml.js";

const resources = (body: string) => `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n${body}\n</resources>\n`;

describe("parseAndroidXml", () => {
  it("reads <string> elements, decoding entities, Android escapes and CDATA", () => {
    const document = parseAndroidXml(
      resources(
        [
          '<string name="welcome">Welcome, %1$s!</string>',
          String.raw`<string name="apostrophe">Don\'t say \"hi\"</string>`,
          "<string name=\"amp\">Tom &amp; Jerry &#233;</string>",
          String.raw`<string name="lines">Line 1\nLine 2</string>`,
          '<string name="quoted">"  spaced  "</string>',
          "<string name=\"wrapped\">\n        Hello\n        world\n    </string>",
          '<string name="html"><![CDATA[<b>Bold</b> & more]]></string>',
          '<string name="empty"/>',
        ].join("\n"),
      ),
    );
    expect(Object.fromEntries(document.entries.map((entry) => [entry.key, entry.value]))).toEqual({
      welcome: "Welcome, %1$s!",
      apostrophe: 'Don\'t say "hi"',
      amp: "Tom & Jerry é",
      lines: "Line 1\nLine 2",
      quoted: "  spaced  ",
      wrapped: "Hello world",
      html: "<b>Bold</b> & more",
      empty: "",
    });
  });

  it("keeps inline markup, translatable and other attributes", () => {
    const document = parseAndroidXml(
      resources(
        [
          '<string name="styled">Hi <b>%1$s</b>, <xliff:g id="n" example="3">%2$d</xliff:g> &amp; more</string>',
          '<string name="app" translatable="false">Stryngz</string>',
          '<string name="pct" formatted="false">100%</string>',
        ].join("\n"),
      ),
    );
    expect(document.entries).toEqual([
      { key: "styled", value: 'Hi <b>%1$s</b>, <xliff:g id="n" example="3">%2$d</xliff:g> &amp; more', markup: true },
      { key: "app", value: "Stryngz", translatable: false },
      { key: "pct", value: "100%", attributes: { formatted: "false" } },
    ]);
  });

  it("attaches comments directly above an element and keeps the header", () => {
    const content = ['<?xml version="1.0" encoding="utf-8"?>', "<!-- Copyright -->", "<resources>", "    <!-- Section -->", "", "    <!-- Home title -->", '    <string name="home">Home</string>', "</resources>"];
    expect(parseAndroidXml(content.join("\n"))).toEqual({ header: "<!-- Copyright -->", entries: [{ key: "home", value: "Home", comment: "Home title" }] });
  });

  it("keeps other resources verbatim and remembers where they were", () => {
    const plurals = '<plurals name="songs">\n        <item quantity="one">%d song</item>\n    </plurals>';
    const document = parseAndroidXml(
      resources(['    <string-array name="first"><item>A</item></string-array>', '    <string name="a">A</string>', "    <!-- Songs -->", `    ${plurals}`].join("\n")),
    );
    expect(document.preserved).toEqual([
      { text: '<string-array name="first"><item>A</item></string-array>' },
      { text: `<!-- Songs -->\n    ${plurals}`, after: "a" },
    ]);
  });

  it.each([
    ['<resources><string name="a">A</resources>', "Expected </string> but found </resources>", 1, 30],
    ["<resources><string>A</string></resources>", 'missing the "name" attribute', 1, 12],
    ['<resources><string name="a">Tom & Jerry</string></resources>', 'Unescaped "&"', 1, 33],
    ['<resources>\n  <string name="a">A</string>\n  text\n</resources>', "Unexpected text inside <resources>", 3, 3],
  ])("rejects %j with a position", (content, message, line, column) => {
    const error = (() => {
      try {
        parseAndroidXml(content);
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(FormatParseError);
    expect(error).toMatchObject({ line, column });
    expect((error as Error).message).toContain(message);
  });
});

describe("serializeAndroidXml", () => {
  it("writes Android Studio style XML", () => {
    const content = serializeAndroidXml({
      entries: [
        { key: "welcome", value: "Don't stop", comment: "Home screen" },
        { key: "app", value: "Stryngz", translatable: false },
        { key: "pct", value: "100% sure", attributes: { formatted: "false" } },
      ],
    });
    expect(content).toBe(
      [
        '<?xml version="1.0" encoding="utf-8"?>',
        "<resources>",
        "    <!-- Home screen -->",
        String.raw`    <string name="welcome">Don\'t stop</string>`,
        '    <string name="app" translatable="false">Stryngz</string>',
        '    <string name="pct" formatted="false">100% sure</string>',
        "</resources>",
        "",
      ].join("\n"),
    );
  });

  it("writes preserved resources after their anchor and declares the namespaces values use", () => {
    const content = serializeAndroidXml({
      entries: [
        { key: "a", value: "A" },
        { key: "b", value: '<xliff:g id="n">%d</xliff:g> left', markup: true },
      ],
      preserved: [{ text: '<plurals name="p"/>', after: "a" }, { text: '<integer name="i">1</integer>' }],
    });
    expect(content).toBe(
      [
        '<?xml version="1.0" encoding="utf-8"?>',
        '<resources xmlns:xliff="urn:oasis:names:tc:xliff:document:1.2">',
        '    <integer name="i">1</integer>',
        '    <string name="a">A</string>',
        '    <plurals name="p"/>',
        '    <string name="b"><xliff:g id="n">%d</xliff:g> left</string>',
        "</resources>",
        "",
      ].join("\n"),
    );
  });

  it("round-trips documents", () => {
    const document: LocalizationDocument = {
      header: "<!-- Copyright -->",
      rootAttributes: [["xmlns:tools", "http://schemas.android.com/tools"]],
      entries: [
        { key: "a", value: "Don't \"quote\" \\ me @ home", comment: "Note\nwith two lines" },
        { key: "b", value: "  spaced  out " },
        { key: "c", value: "Line 1\nLine 2\tTab" },
        { key: "d", value: "Tom & Jerry <3" },
        { key: "e", value: "Hi <b>%1$s</b> &amp; <i>you</i>", markup: true },
        { key: "f", value: 'Read <a href="https://example.com/?a=1&amp;b=2">this</a>', markup: true },
        { key: "g", value: "Stryngz", translatable: false },
        { key: "h", value: "", attributes: { "tools:ignore": "MissingTranslation" } },
      ],
      preserved: [{ text: '<plurals name="p">\n        <item quantity="other">%d</item>\n    </plurals>', after: "c" }],
    };
    const content = serializeAndroidXml(document);
    expect(parseAndroidXml(content)).toEqual(document);
    expect(serializeAndroidXml(parseAndroidXml(content))).toBe(content);
  });
});
