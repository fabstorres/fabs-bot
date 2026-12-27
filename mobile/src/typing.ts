import type { Input } from "./live-screen";

type Mark = { seen: string; sent: string[] };
type Field = { marks: Mark[]; from: number; to: number };
export type Typing = ReturnType<typeof createTyping>;

const SYMBOL = /(?:\r\n|\p{Regional_Indicator}{2}|.)(?:[\p{Emoji_Modifier}\u{E0020}-\u{E007F}\u180B-\u180D\u180F\uFE00-\uFE0F\u{E0100}-\u{E01EF}\u20E3]|\u200D\p{Extended_Pictographic})*/gsu;
const PIECE = /[^]{1,9000}(?![\uDC00-\uDFFF])/g;
const STRAIGHT: Record<string, string> = { "“": '"', "”": '"', "„": '"', "‘": "'", "’": "'", "‚": "'" };
const JOINED: Record<string, string> = { "—": "--", "–": "--", "…": "..." };

const WORD = `${"\uA797".repeat(4)}\u2005`;
export const FILLER = `${WORD.repeat(200)}\u2029`;

const symbols = (text: string): string[] => text.match(SYMBOL) ?? [];
const sentBy = (marks: Mark[]) => marks.flatMap((m) => m.sent);

function openField(): Field {
  const marks = symbols(FILLER).map((seen) => ({ seen, sent: [] }));
  return { marks, from: marks.length, to: marks.length };
}

function asKeyed(symbol: string, replaced: Mark | undefined) {
  const joined = JOINED[symbol];
  return joined && replaced?.seen === joined[0] ? [...joined] : [STRAIGHT[symbol] ?? symbol];
}

function edit({ marks, from, to }: Field, text: string, key: string | null, everything: boolean) {
  const now = symbols(text);
  const marked = (seen: string, replaced?: Mark) => ({ seen, sent: key ? asKeyed(seen, replaced) : [seen] });
  if (everything) {
    const fresh = now.map((seen) => marked(seen));
    return { field: { marks: fresh, from: 0, to: fresh.length }, erase: sentBy(marks.slice(from, to)).length, text: sentBy(fresh).join("") };
  }
  const active = marks.slice(from);
  const rest = now.length - active.length;
  const shorter = Math.min(marks.length, now.length);
  let start = 0;
  while (start < shorter && marks[start]!.seen === now[start]) start++;
  const activeKept = !key && start < marks.length && active.every((mark, i) => mark.seen === now[rest + i]);
  if (activeKept) start = Math.min(start, from, rest);
  let same = 0;
  while (same < shorter - start && marks[marks.length - 1 - same]!.seen === now[now.length - 1 - same]) same++;
  const stop = marks.length - same;
  const replaced = marks.slice(start, stop);
  const fresh = now.slice(start, now.length - same).map((seen) => marked(seen, replaced[0]));
  const next = [...marks.slice(0, start), ...fresh, ...marks.slice(stop)];
  const backspace = key === "Backspace" && !fresh.length && stop === to;
  const earlier = activeKept && start === from ? from - 1 : start;
  const settled = earlier < from && stop <= from && !!marks[earlier]?.sent.length;
  if (settled && !backspace) {
    const longer = next.length - marks.length;
    return { field: { marks: next, from: from + longer, to: to + longer }, erase: 0, text: "" };
  }
  const inside = start >= from && stop <= to;
  const again = stop >= from ? marks.slice(stop, to) : [];
  const gone = sentBy([...marks.slice(Math.max(start, from), Math.max(stop, from)), ...again]).length;
  const before = fresh.length || gone ? 0 : Math.max(0, Math.min(stop, from) - start);
  return {
    field: { marks: next, from: inside ? from : start, to: start + fresh.length + again.length },
    erase: gone + (before <= WORD.length + 1 ? before : 0),
    text: sentBy([...fresh, ...again]).join(""),
  };
}

export function createTyping(send: (input: Input) => void) {
  let field = openField();
  let key: string | null = null;
  let length = FILLER.length;
  let everything = false;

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
      length = FILLER.length;
      everything = false;
    },

    select({ start, end }: { start: number; end: number }) {
      everything = start === 0 && end > 0 && end === length;
    },

    key(pressed: string) {
      key = pressed;
    },

    change(text: string) {
      const changed = edit(field, text, key, everything);
      field = changed.field;
      key = null;
      length = text.length;
      everything = false;
      for (let i = 0; i < changed.erase; i++) press("Backspace");
      for (const piece of changed.text.match(PIECE) ?? []) send({ type: "text", text: piece });
    },

    enter() {
      press("Enter");
      settle();
    },
  };
}
