import { expect, test } from "bun:test";
import type { Input } from "./live-screen";
import { createTyping, FILLER } from "./typing";

const symbols = new Intl.Segmenter();

function phone(start = "") {
  let page = [...symbols.segment(start)].map((s) => s.segment);
  let shown = FILLER;
  let sent: Input[] = [];
  const typing = createTyping((input) => {
    sent.push(input);
    if (input.type === "text") page.push(...[...symbols.segment(input.text)].map((s) => s.segment));
    if (input.type === "key" && input.action === "down") page = input.key === "Enter" ? [...page, "\n"] : page.slice(0, -1);
  });
  typing.start();
  return {
    typing,
    keys(from: number, to: number, text: string) {
      typing.key();
      this.paste(from, to, text);
    },
    paste(from: number, to: number, text: string) {
      shown = shown.slice(0, from) + text + shown.slice(to);
      typing.change(shown);
    },
    type(text: string) {
      for (const letter of text) this.keys(shown.length, shown.length, letter);
    },
    backspace(units = 1) {
      this.keys(shown.length - units, shown.length, "");
    },
    end: () => shown.length,
    page: () => page.join(""),
    sent: () => sent.splice(0),
  };
}

test("a word the keyboard replaces is retyped once, with the space it adds", () => {
  const p = phone();
  p.type("ein grosses");
  const word = p.end() - "grosses".length;
  p.keys(word, p.end(), "großes ");
  p.type("Haus");
  expect(p.page()).toBe("ein großes Haus");
});

test("dictation that rewrites an earlier word keeps the words after it", () => {
  const p = phone();
  p.paste(p.end(), p.end(), "i scream is cold");
  const start = p.end() - "i scream is cold".length;
  p.paste(start, start + "i scream".length, "Ice cream");
  p.type("!");
  expect(p.page()).toBe("Ice cream is cold!");
});

test("Backspace takes a whole emoji, and goes on past what was typed here", () => {
  const p = phone("old text");
  p.type("a");
  for (const emoji of ["👍🏽", "👨‍👩‍👧", "🇩🇪", "🏴󠁧󠁢󠁥󠁮󠁧󠁿", "❤️"]) {
    p.keys(p.end(), p.end(), emoji);
    p.backspace(emoji.length);
  }
  expect(p.page()).toBe("old texta");
  for (let i = 0; i < 6; i++) p.backspace();
  p.type("!");
  expect(p.page()).toBe("old!");
});

test("the first letter after a flag or before a joined emoji isn't lost", () => {
  const p = phone();
  p.keys(p.end(), p.end(), "🇩🇪");
  p.keys(p.end(), p.end(), "🇫🇷");
  p.type("x");
  p.keys(p.end(), p.end(), "👩");
  p.paste(p.end() - "👩".length, p.end(), "👩‍💻");
  expect(p.page()).toBe("🇩🇪🇫🇷x👩‍💻");
});

test("a password typed by hand keeps its straight quotes and dashes, and a pasted one stays as it is", () => {
  const p = phone();
  p.keys(p.end(), p.end(), "“");
  p.type("a-");
  p.keys(p.end() - 1, p.end(), "—");
  p.type("’..");
  p.keys(p.end() - 2, p.end(), "…");
  expect(p.page()).toBe("\"a--'...");
  p.paste(p.end(), p.end(), "“—…”");
  expect(p.page()).toBe("\"a--'...“—…”");
});

test("Backspace after a dash the phone joined takes both, as it does on the phone", () => {
  const p = phone();
  p.type("a-");
  p.keys(p.end() - 1, p.end(), "—");
  p.backspace();
  expect(p.page()).toBe("a");
});

test("dictation that rewrites a word from before a tap or Return leaves the new place alone", () => {
  const p = phone();
  p.paste(p.end(), p.end(), "Mayor");
  p.typing.settle();
  p.paste(p.end() - "Mayor".length, p.end(), "Meyer");
  p.type("ab");
  p.paste(p.end() - "Meyerab".length, p.end() - "ab".length, "Maier");
  p.type("c");
  expect(p.page()).toBe("Mayorabc");
});

test("pasting over a word selected in the hidden text only adds what was pasted", () => {
  const p = phone("abcdef");
  p.paste(p.end() - "fill \n".length, p.end() - " \n".length, "!");
  p.type("?");
  expect(p.page()).toBe("abcdef!?");
});

test("a long paste arrives in pieces the PC takes, with no emoji cut in half", () => {
  const p = phone();
  const text = `${"x".repeat(8_999)}😀${"y".repeat(9_500)}`;
  p.paste(p.end(), p.end(), text);
  const pieces = p.sent().flatMap((input) => (input.type === "text" ? [input.text] : []));
  expect(pieces.every((piece) => piece.length <= 10_000 && piece.isWellFormed())).toBe(true);
  expect(pieces.join("")).toBe(text);
});
