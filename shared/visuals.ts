export const MARKER_START = "\uE200";
export const MARKER_END = "\uE201";
export const MARKER_SEP = "\uE202";

const HAS_MARKER_RE = /[\uE200-\uE202]/;
const STRIP_MARKER_RE = /[\uE200-\uE202]/g;
const UNFINISHED_REF_RE = new RegExp(`^[\\w-]+${MARKER_SEP}`);

export const VISUAL_LOAD_ERROR = "This visual couldn't be loaded.";

export type VisualSegment =
  | { type: "text"; text: string }
  | { type: "visualize"; payload: string; end: number };

export interface ScanResult {
  segments: VisualSegment[];
  pending: string;
  hasRawVisualize: boolean;
}

export function hasMarkerChars(text: string): boolean {
  return HAS_MARKER_RE.test(text);
}

export function stripMarkerChars(text: string): string {
  return text.replace(STRIP_MARKER_RE, "");
}

function lineEnd(text: string, from: number): number {
  const nl = text.indexOf("\n", from);
  return nl < 0 ? text.length : nl;
}

function matchFenceOpen(line: string): { char: "`" | "~"; len: number } | null {
  const m = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!m) return null;
  const char = m[1]![0] as "`" | "~";
  if (char === "`" && m[2]!.includes("`")) return null;
  return { char, len: m[1]!.length };
}

function isFenceClose(line: string, char: "`" | "~", len: number): boolean {
  const m = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*\r?$/.exec(line);
  return !!m && m[1]![0] === char && m[1]!.length >= len;
}

function findInlineCodeEnd(text: string, start: number, tickLen: number): number {
  let i = start;
  while (i < text.length) {
    if (text[i] === "\n" && text[i + 1] === "\n") return -1;
    if (text[i] === "`") {
      let j = i;
      while (j < text.length && text[j] === "`") j++;
      if (j - i === tickLen) return j;
      i = j;
      continue;
    }
    i++;
  }
  return -1;
}

function appendText(segments: VisualSegment[], chunk: string) {
  if (!chunk) return;
  const last = segments[segments.length - 1];
  if (last?.type === "text") last.text += chunk;
  else segments.push({ type: "text", text: chunk });
}

export function scanVisualMarkers(text: string, final: boolean): ScanResult {
  if (!hasMarkerChars(text)) {
    return { segments: text ? [{ type: "text", text }] : [], pending: "", hasRawVisualize: false };
  }
  const segments: VisualSegment[] = [];
  let hasRawVisualize = false;
  let i = 0;

  while (i < text.length) {
    const atLineStart = i === 0 || text[i - 1] === "\n";
    if (atLineStart) {
      const eol = lineEnd(text, i);
      const line = text.slice(i, eol);
      const fence = matchFenceOpen(line);
      if (fence) {
        if (!final && eol === text.length) {
          return { segments, pending: text.slice(i), hasRawVisualize };
        }
        let pos = eol < text.length ? eol + 1 : text.length;
        let closed = false;
        while (pos < text.length) {
          const nextEol = lineEnd(text, pos);
          const candidate = text.slice(pos, nextEol);
          pos = nextEol < text.length ? nextEol + 1 : text.length;
          if (isFenceClose(candidate, fence.char, fence.len)) {
            closed = true;
            break;
          }
        }
        appendText(segments, stripMarkerChars(text.slice(i, pos)));
        i = pos;
        if (!closed) break;
        continue;
      }
    }

    const ch = text[i]!;
    if (ch === "`") {
      let j = i;
      while (j < text.length && text[j] === "`") j++;
      const tickLen = j - i;
      const closeEnd = findInlineCodeEnd(text, j, tickLen);
      if (closeEnd >= 0) {
        appendText(segments, stripMarkerChars(text.slice(i, closeEnd)));
        i = closeEnd;
        continue;
      }
      if (!final) {
        const blank = text.indexOf("\n\n", j);
        const searchEnd = blank >= 0 ? blank : text.length;
        const markerAt = text.indexOf(MARKER_START, j);
        if (markerAt >= 0 && markerAt < searchEnd) {
          appendText(segments, stripMarkerChars(text.slice(i, markerAt)));
          return { segments, pending: text.slice(markerAt), hasRawVisualize };
        }
      }
      appendText(segments, text.slice(i, j));
      i = j;
      continue;
    }

    if (ch === MARKER_START) {
      const nextStart = text.indexOf(MARKER_START, i + 1);
      const nextEnd = text.indexOf(MARKER_END, i + 1);
      if (nextEnd >= 0 && (nextStart < 0 || nextEnd < nextStart)) {
        const inner = text.slice(i + 1, nextEnd);
        if (inner === "visualize" || inner.startsWith(`visualize${MARKER_SEP}`)) {
          hasRawVisualize = true;
          const payload = inner.startsWith(`visualize${MARKER_SEP}`) ? inner.slice(`visualize${MARKER_SEP}`.length) : "";
          segments.push({ type: "visualize", payload, end: nextEnd + 1 });
        } else if (!inner.includes(MARKER_SEP)) {
          appendText(segments, inner);
        }
        i = nextEnd + 1;
        continue;
      }
      if (!final && nextStart < 0) {
        return { segments, pending: text.slice(i), hasRawVisualize };
      }
      const eol = lineEnd(text, i + 1);
      const cut = nextStart >= 0 && nextStart < eol ? nextStart : eol;
      const rest = text.slice(i + 1, cut);
      if (rest.startsWith(`visualize${MARKER_SEP}`)) {
        hasRawVisualize = true;
        segments.push({ type: "visualize", payload: "", end: cut });
        i = cut;
      } else if ((rest.length > 0 && "visualize".startsWith(rest)) || UNFINISHED_REF_RE.test(rest)) {
        i = cut;
      } else {
        i++;
      }
      continue;
    }

    if (ch === MARKER_END || ch === MARKER_SEP) {
      i++;
      continue;
    }

    let next = i + 1;
    while (next < text.length) {
      const c = text[next]!;
      if (c === "`" || c === MARKER_START || c === MARKER_END || c === MARKER_SEP) break;
      if (c === "\n") {
        next++;
        break;
      }
      next++;
    }
    appendText(segments, text.slice(i, next));
    i = next;
  }

  return { segments, pending: "", hasRawVisualize };
}

export function stripVisualMarkers(text: string): string {
  if (!hasMarkerChars(text)) return text;
  const { segments } = scanVisualMarkers(text, true);
  return segments
    .filter((s): s is Extract<VisualSegment, { type: "text" }> => s.type === "text")
    .map((s) => s.text)
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function cleanDisplayText(text: string): { text: string; hadVisual: boolean } {
  if (!hasMarkerChars(text)) return { text, hadVisual: false };
  const { segments, hasRawVisualize } = scanVisualMarkers(text, true);
  const cleaned = segments
    .filter((s): s is Extract<VisualSegment, { type: "text" }> => s.type === "text")
    .map((s) => s.text)
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text: cleaned, hadVisual: hasRawVisualize };
}
