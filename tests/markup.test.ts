import { describe, expect, it } from "vitest";
import { findTags, splitMarkup } from "../src/markup.js";

describe("findTags", () => {
  it("finds opening, closing, self-closing and numbered tags", () => {
    const tags = findTags(`Hi <b>you</b><br/> <a href='/x'>link</a> <xliff:g id="n">%d</xliff:g> <1>here</1>`);
    expect(tags.map((tag) => tag.canonical)).toEqual(["<b>", "</b>", "<br/>", '<a href="/x">', "</a>", '<xliff:g id="n">', "</xliff:g>", "<1>", "</1>"]);
  });

  it("ignores text that only looks a bit like a tag", () => {
    expect(findTags('a < b, 3 <> 4, <3, </b/>, </b x="1">')).toEqual([]);
  });
});

describe("splitMarkup", () => {
  it("separates tags from decoded text and keeps a stray & as text", () => {
    expect(splitMarkup("a &amp; <b>b&#233;</b> &copy; & c")).toEqual([
      { kind: "text", text: "a & " },
      { kind: "tag", xml: "<b>" },
      { kind: "text", text: "bé" },
      { kind: "tag", xml: "</b>" },
      { kind: "text", text: " &copy; & c" },
    ]);
  });
});
