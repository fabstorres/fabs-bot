import { describe, expect, test } from "bun:test";
import { cleanDisplayText, MARKER_END, MARKER_SEP, MARKER_START, scanVisualMarkers, stripVisualMarkers } from "./visuals";

const marker = (kind: string, payload: string) => `${MARKER_START}${kind}${MARKER_SEP}${payload}${MARKER_END}`;

describe("visual marker scanning", () => {
  test("extracts several visualize markers while preserving text before, between, and after", () => {
    const first = '{"path":"/abs/one.html"}';
    const second = '{"path":"/abs/two.html","mode":"wide","title":"Q1 `p95` *load*"}';
    const input = `Intro\n\n${marker("visualize", first)}\n\nMiddle\n\n${marker("visualize", second)}\n\nOutro`;
    const { segments } = scanVisualMarkers(input, true);
    expect(segments.map((s) => (s.type === "text" ? s.text.trim() : s.payload))).toEqual(["Intro", first, "Middle", second, "Outro"]);
  });

  test("removes unknown reference types and stray private-use marker characters", () => {
    const input = `Fact${marker("cite", "turn0search1")} and ${marker("entity", '["a","b"]')} stray ${MARKER_START}x${MARKER_SEP}y${MARKER_END}.`;
    const { segments } = scanVisualMarkers(input, true);
    expect(segments).toEqual([{ type: "text", text: "Fact and  stray ." }]);
    expect(stripVisualMarkers(`plain ${MARKER_START}only ${MARKER_END}and ${MARKER_SEP}done`)).toBe("plain only and done");
  });

  test("holds an incomplete marker across streamed chunks so private-use characters never leak", () => {
    const full = `Before ${marker("visualize", '{"path":"/abs/a.html"}')} after`;
    const cut1 = full.slice(0, full.indexOf("path"));
    const firstPass = scanVisualMarkers(cut1, false);
    expect(firstPass.segments).toEqual([{ type: "text", text: "Before " }]);
    expect(firstPass.pending).toContain(MARKER_START);

    const complete = scanVisualMarkers(full, false);
    expect(complete.pending).toBe("");
    expect(complete.segments.map((s) => (s.type === "text" ? s.text : s.payload))).toEqual(["Before ", '{"path":"/abs/a.html"}', " after"]);
  });

  test("does not execute markers quoted inside fenced or inline code blocks and strips private-use characters", () => {
    const m = marker("visualize", '{"path":"/abs/quoted.html"}');
    const fenced = `Example:\n\`\`\`text\n${m}\n\`\`\`\nDone.`;
    const fencedScan = scanVisualMarkers(fenced, true);
    expect(fencedScan.segments.every((s) => s.type === "text")).toBe(true);
    expect(fencedScan.segments.map((s) => (s.type === "text" ? s.text : "")).join("")).toBe(
      'Example:\n```text\nvisualize{"path":"/abs/quoted.html"}\n```\nDone.',
    );

    const inline = `Syntax is \`${m}\` here.`;
    const inlineScan = scanVisualMarkers(inline, true);
    expect(inlineScan.segments.every((s) => s.type === "text")).toBe(true);
    expect(inlineScan.segments.map((s) => (s.type === "text" ? s.text : "")).join("")).toBe(
      'Syntax is `visualize{"path":"/abs/quoted.html"}` here.',
    );

    const splitInline = `Use \`${MARKER_START}vis`;
    const partialInline = scanVisualMarkers(splitInline, false);
    expect(partialInline.segments).toEqual([{ type: "text", text: "Use `" }]);
    expect(partialInline.pending).toBe(`${MARKER_START}vis`);
  });

  test("drops cut-off marker prefixes and unfinished references on finalize, keeps fallback for cut-off visualize, and bounds unfinished markers at newline", () => {
    const cutPrefix = scanVisualMarkers(`After ${MARKER_START}visua`, true);
    expect(cutPrefix).toEqual({ segments: [{ type: "text", text: "After " }], pending: "", hasRawVisualize: false });

    const cutCite = scanVisualMarkers(`After ${MARKER_START}cite${MARKER_SEP}turn0search1`, true);
    expect(cutCite).toEqual({ segments: [{ type: "text", text: "After " }], pending: "", hasRawVisualize: false });

    const cutVisualize = scanVisualMarkers(`After ${MARKER_START}visualize${MARKER_SEP}{"path":"/a`, true);
    expect(cutVisualize).toEqual({
      segments: [
        { type: "text", text: "After " },
        { type: "visualize", payload: "", end: `After ${MARKER_START}visualize${MARKER_SEP}{"path":"/a`.length },
      ],
      pending: "",
      hasRawVisualize: true,
    });

    const boundedVisualize = scanVisualMarkers(`Before ${MARKER_START}visualize${MARKER_SEP}{"path":"/a\n\nSecond paragraph.`, true);
    expect(boundedVisualize.segments).toEqual([
      { type: "text", text: "Before " },
      { type: "visualize", payload: "", end: `Before ${MARKER_START}visualize${MARKER_SEP}{"path":"/a`.length },
      { type: "text", text: "\n\nSecond paragraph." },
    ]);

    const boundedCite = scanVisualMarkers(`Before ${MARKER_START}cite${MARKER_SEP}turn0\n\nSecond paragraph.`, true);
    expect(boundedCite.segments).toEqual([{ type: "text", text: "Before \n\nSecond paragraph." }]);

    const boundedPrefix = scanVisualMarkers(`Before ${MARKER_START}visua\nNext line.`, true);
    expect(boundedPrefix.segments).toEqual([{ type: "text", text: "Before \nNext line." }]);

    const multilinePayload = '{\n  "path": "/a.html",\n  "mode": "wide"\n}';
    const multilineFull = `Before ${marker("visualize", multilinePayload)} After`;
    const multilinePartial = scanVisualMarkers(multilineFull.slice(0, multilineFull.indexOf('"mode"')), false);
    expect(multilinePartial).toEqual({
      segments: [{ type: "text", text: "Before " }],
      pending: multilineFull.slice("Before ".length, multilineFull.indexOf('"mode"')),
      hasRawVisualize: false,
    });
    expect(scanVisualMarkers(multilineFull, true).segments.map((s) => (s.type === "text" ? s.text : s.payload))).toEqual([
      "Before ",
      multilinePayload,
      " After",
    ]);

    const loneStart = scanVisualMarkers(`Status: ${MARKER_START} build passed, all good.\nNext line.`, true);
    expect(loneStart).toEqual({ segments: [{ type: "text", text: "Status:  build passed, all good.\nNext line." }], pending: "", hasRawVisualize: false });

    const brokenThenValid = scanVisualMarkers(
      `Before ${MARKER_START}cite${MARKER_SEP}broken${marker("visualize", '{"path":"/ok.html"}')} After`,
      true,
    );
    expect(brokenThenValid.segments.map((s) => (s.type === "text" ? s.text : s.payload))).toEqual(["Before ", '{"path":"/ok.html"}', " After"]);

    const brokenVizThenValid = scanVisualMarkers(
      `Before ${MARKER_START}visualize${MARKER_SEP}{"path":"/bad\n${marker("visualize", '{"path":"/ok.html"}')}`,
      true,
    );
    expect(brokenVizThenValid.segments.map((s) => (s.type === "text" ? s.text : s.payload))).toEqual(["Before ", "", "\n", '{"path":"/ok.html"}']);
  });

  test("flags raw visualize markers when cleaning stored display text", () => {
    const onlyVisual = cleanDisplayText(marker("visualize", '{"path":"/old.html"}'));
    expect(onlyVisual).toEqual({ text: "", hadVisual: true });

    const withText = cleanDisplayText(`See chart\n${marker("visualize", '{"path":"/old.html"}')}`);
    expect(withText).toEqual({ text: "See chart", hadVisual: true });

    const onlyCite = cleanDisplayText(`See note${marker("cite", "turn0")}.`);
    expect(onlyCite).toEqual({ text: "See note.", hadVisual: false });
  });
});
