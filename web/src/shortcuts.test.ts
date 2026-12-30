import { expect, mock, test } from "bun:test";

mock.module("./pcBridge", () => ({ default: undefined, pcBridge: undefined }));

const { IS_MAC, pressedEnter, pressedShortcut } = await import("./shortcuts");

const press = (key: string, code: string, extra = {}) => ({ key, code, ctrlKey: !IS_MAC, metaKey: IS_MAC, altKey: false, shiftKey: false, repeat: false, isComposing: false, ...extra }) as KeyboardEvent;

test("a held Enter never sends, so it can't send a draft in the chat it just opened", () => {
  expect(pressedEnter(press("Enter", "Enter"))).toBe("send");
  expect(pressedEnter(press("Enter", "Enter", { repeat: true }))).toBe("held");
  expect(pressedEnter(press("Enter", "Enter", { shiftKey: true, repeat: true }))).toBeUndefined();
});

test("Ctrl+K uses the physical key only when the layout has no Latin letter there", () => {
  expect(pressedShortcut(press("л", "KeyK"))).toBe("search");
  expect(pressedShortcut(press("k", "KeyV"))).toBe("search");
  expect(pressedShortcut(press("t", "KeyK"))).toBeUndefined();
});
