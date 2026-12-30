import { pcBridge } from "./pcBridge";

export const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);

export const withMod = (key: string) => (IS_MAC ? `⌘${key}` : `Ctrl+${key}`);

const numberKeys = { label: "Open one of the first nine chats and actions", keys: [withMod("1 to 9")] };

export const SHORTCUTS: { title: string; items: { label: string; keys: string[] }[] }[] = [
  {
    title: "Anywhere",
    items: [
      { label: "Search", keys: [withMod("K")] },
      { label: "Keyboard shortcuts", keys: [withMod("/")] },
      ...(pcBridge ? [numberKeys, { label: "Switch PC", keys: [IS_MAC ? "⇧⌘O" : "Ctrl+Shift+O"] }] : []),
      ...(pcBridge && IS_MAC ? [{ label: "Toggle full screen", keys: ["⌃⌘F"] }] : []),
    ],
  },
  {
    title: "In Search",
    items: [
      { label: "Move through the results", keys: ["↑", "↓"] },
      { label: "Open the highlighted result", keys: ["Enter"] },
      ...(pcBridge ? [] : [numberKeys]),
    ],
  },
  {
    title: "Writing a message",
    items: [
      { label: "Send", keys: ["Enter"] },
      { label: "New line", keys: ["Shift+Enter"] },
      { label: "Mention a bot", keys: ["@"] },
      { label: "Move through the bots", keys: ["↑", "↓"] },
      { label: "Pick the highlighted bot", keys: ["Enter", "Tab"] },
    ],
  },
  {
    title: "Menus and dialogs",
    items: [
      ...(IS_MAC ? [] : [{ label: "Open the menu of the focused chat", keys: ["Shift+F10"] }]),
      { label: "Close", keys: ["Esc"] },
    ],
  },
];

export function pressedEnter(e: KeyboardEvent): "send" | "held" | undefined {
  if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
  return e.repeat ? "held" : "send";
}

const isK = ({ key, code }: KeyboardEvent) => key.toLowerCase() === "k" || (code === "KeyK" && !/\p{Script=Latin}/u.test(key));

export function pressedShortcut(e: KeyboardEvent): "search" | "shortcuts" | number | undefined {
  const mod = IS_MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!mod || e.altKey) return;
  if (e.key === "/") return "shortcuts";
  if (e.shiftKey) return;
  if (isK(e)) return "search";
  const digit = /^Digit([1-9])$/.exec(e.code);
  return digit ? Number(digit[1]) : undefined;
}
