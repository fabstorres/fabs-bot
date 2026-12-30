import { type MdNode, parse } from "./mentions";

export interface LinkNode extends MdNode {
  url: string;
  data?: { hProperties?: Record<string, string> };
}

export function* linkNodes(node: MdNode): Generator<LinkNode> {
  if (node.type === "link") yield node as LinkNode;
  for (const child of node.children ?? []) yield* linkNodes(child);
}

export const linksIn = (markdown: string) => [...linkNodes(parse(markdown))].map((link) => link.url);

const LINK_MAX = 2048;

export function webAddress(link: string): URL | null {
  if (link.length > LINK_MAX || !URL.canParse(link)) return null;
  const url = new URL(link);
  const usual = (url.protocol === "https:" || url.protocol === "http:") && !url.port && !url.username && !url.password;
  return usual ? url : null;
}
