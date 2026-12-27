import type { Input } from "./live-screen";

type Mark = { seen: string; sent: string[] };
type Field = { marks: Mark[]; from: number; to: number };
export type Typing = ReturnType<typeof createTyping>;

const SYMBOL = /(?:\r\n|\p{Regional_Indicator}{2}|.)(?:[\p{Emoji_Modifier}\u{E0020}-\u{E007F}\uFE0F\u20E3]|\u200D\p{Extended_Pictographic})*/gsu;
const PIECE = /[^]{1,9000}(?![\uDC00-\uDFFF])/g;
const STRAIGHT: Record<string, string> = { "“": '"', "”": '"', "„": '"', "‘": "'", "’": "'", "‚": "'" };
const JOINED: Record<string, string> = { "—": "--", "–": "--", "…": "..." };

export const FILLER = `${"fill ".repeat(200)}\n`;

const symbols = (text: string): string[] => text.match(SYMBOL) ?? [];

const FILLED = symbols(FILLER).length;

function openField(): Field {
  const marks = symbols(FILLER).map((seen) => ({ seen, sent: [seen] }));
  return { marks, from: marks.length, to: marks.length };
}

function asKeyed(symbol: string, replaced: Mark | undefined) {
  const joined = JOINED[symbol];
  return joined && replaced?.seen === joined[0] ? [...joined] : [STRAIGHT[symbol] ?? symbol];
}

function edit({ marks, from, to }: Field, text: string, pasted: boolean) {
  const now = symbols(text);
  const shorter = Math.min(marks.length, now.length);
  let start = 0;
  while (start < shorter && marks[start]!.seen === now[start]) start++;
  let same = 0;
  while (same < shorter - start && marks[marks.length - 1 - same]!.seen === now[now.length - 1 - same]) same++;
  const stop = marks.length - same;
  const replaced = marks.slice(start, stop);
  const fresh = now.slice(start, now.length - same).map((seen) => ({ seen, sent: pasted ? [seen] : asKeyed(seen, replaced[0]) }));
  const next = [...marks.slice(0, start), ...fresh, ...marks.slice(stop)];
  const swappedElsewhere = stop <= from && replaced.length > 0 && fresh.length > 0;
  if (swappedElsewhere && start >= FILLED) {
    const longer = next.length - marks.length;
    return { field: { marks: next, from: from + longer, to: to + longer }, erase: 0, text: "" };
  }
  const inside = start >= from && stop <= to;
  const again = inside ? marks.slice(stop, to) : [];
  return {
    field: { marks: next, from: inside ? from : start, to: start + fresh.length + again.length },
    erase: swappedElsewhere ? 0 : [...replaced, ...again].flatMap((m) => m.sent).length,
    text: [...fresh, ...again].flatMap((m) => m.sent).join(""),
  };
}

export function createTyping(send: (input: Input) => void) {
  let field = openField();
  let keyed = false;

  function press(key: string) {
    send({ type: "key", action: "down", key });
    send({ type: "key", action: "up", key });
  }

  function settle() {
    field = { ...field, from: field.marks.length, to: field.marks.length };
  }

  return {
    settle,

    start() {
      field = openField();
      keyed = false;
    },

    key() {
      keyed = true;
    },

    change(text: string) {
      const changed = edit(field, text, !keyed);
      field = changed.field;
      keyed = false;
      for (let i = 0; i < changed.erase; i++) press("Backspace");
      for (const piece of changed.text.match(PIECE) ?? []) send({ type: "text", text: piece });
    },

    enter() {
      press("Enter");
      settle();
    },
  };
}
