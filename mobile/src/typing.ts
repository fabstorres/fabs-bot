import type { Input } from "./live-screen";

type Mark = { seen: string; sent: string[] };
type Field = { marks: Mark[]; from: number; to: number };
export type Typing = ReturnType<typeof createTyping>;

const SYMBOL = /(?:\r\n|\p{Regional_Indicator}{2}|.)(?:[\p{Emoji_Modifier}\u{E0020}-\u{E007F}\uFE00-\uFE0F\u{E0100}-\u{E01EF}\u20E3]|\u200D\p{Extended_Pictographic})*/gsu;
const PIECE = /[^]{1,9000}(?![\uDC00-\uDFFF])/g;
const STRAIGHT: Record<string, string> = { "“": '"', "”": '"', "„": '"', "‘": "'", "’": "'", "‚": "'" };
const JOINED: Record<string, string> = { "—": "--", "–": "--", "…": "..." };

const WORD = `${"\uA797".repeat(4)}\u2005`;
export const FILLER = `${WORD.repeat(200)}\u2029`;

const symbols = (text: string): string[] => text.match(SYMBOL) ?? [];
const isFiller = (mark: Mark | undefined) => mark?.sent.length === 0;
const sentBy = (marks: Mark[]) => marks.flatMap((m) => m.sent);

function openField(): Field {
  const marks = symbols(FILLER).map((seen) => ({ seen, sent: [] }));
  return { marks, from: marks.length, to: marks.length };
}

function asKeyed(symbol: string, replaced: Mark | undefined) {
  const joined = JOINED[symbol];
  return joined && replaced?.seen === joined[0] ? [...joined] : [STRAIGHT[symbol] ?? symbol];
}

function edit({ marks, from, to }: Field, text: string, key: string | null) {
  const now = symbols(text);
  const shorter = Math.min(marks.length, now.length);
  let start = 0;
  while (start < shorter && marks[start]!.seen === now[start]) start++;
  let same = 0;
  while (same < shorter - start && marks[marks.length - 1 - same]!.seen === now[now.length - 1 - same]) same++;
  const end = marks.length - same;
  const overFiller = isFiller(marks[start]) && !isFiller(marks[end]);
  const stop = overFiller ? Math.max(end, from) : end;
  const replaced = marks.slice(start, stop);
  const fresh = now.slice(start, now.length - marks.length + stop).map((seen) => ({ seen, sent: key ? asKeyed(seen, replaced[0]) : [seen] }));
  const next = [...marks.slice(0, start), ...fresh, ...marks.slice(stop)];
  const inside = start >= from && stop <= to;
  const backspace = key === "Backspace" && !fresh.length && stop === to;
  const settled = marks[start] && !isFiller(marks[start]);
  if (settled && !inside && !backspace) {
    const longer = stop <= from ? next.length - marks.length : 0;
    return { field: { marks: next, from: from + longer, to: to + longer }, erase: 0, text: "" };
  }
  const again = stop >= from ? marks.slice(stop, to) : [];
  const gone = backspace ? replaced : marks.slice(Math.max(start, from), stop);
  const filler = fresh.length ? 0 : replaced.filter(isFiller).length;
  return {
    field: { marks: next, from: inside ? from : start, to: start + fresh.length + again.length },
    erase: sentBy([...gone, ...again]).length + (filler <= WORD.length + 1 ? filler : 0),
    text: sentBy([...fresh, ...again]).join(""),
  };
}

export function createTyping(send: (input: Input) => void) {
  let field = openField();
  let key: string | null = null;

  function press(key: string) {
    send({ type: "key", action: "down", key });
    send({ type: "key", action: "up", key });
  }

  function settle() {
    field = { ...field, from: field.to };
    key = null;
  }

  return {
    settle,

    start() {
      field = openField();
      key = null;
    },

    key(pressed: string) {
      key = pressed;
    },

    change(text: string) {
      const changed = edit(field, text, key);
      field = changed.field;
      key = null;
      for (let i = 0; i < changed.erase; i++) press("Backspace");
      for (const piece of changed.text.match(PIECE) ?? []) send({ type: "text", text: piece });
    },

    enter() {
      press("Enter");
      settle();
    },
  };
}
