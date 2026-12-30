import { type MdNode, parse } from "../../shared/mentions";

type Node = MdNode & { alt?: string };

const LINES = ["paragraph", "heading", "tableRow"];
const SKIPPED = ["code", "html", "definition"];

function textIn(node: Node): string {
  if (SKIPPED.includes(node.type)) return "";
  if (node.type === "break") return "\n";
  return node.value ?? node.alt ?? (node.children ?? []).map(textIn).join(node.type === "tableRow" ? ", " : "");
}

export function spokenLines(markdown: string): string[] {
  const linesIn = (node: Node): string[] => (LINES.includes(node.type) ? [textIn(node)] : (node.children ?? []).flatMap(linesIn));
  return linesIn(parse(markdown)).filter((line) => line.trim());
}
