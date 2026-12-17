import type { Connector } from "./types";

export function duplicateName(names: string[], caseless = false) {
  const seen = new Set<string>();
  for (const name of names) {
    const k = caseless ? name.toLowerCase() : name;
    if (seen.has(k)) return name;
    seen.add(k);
  }
  return null;
}

const originOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
};

export const sameDestination = (before: Pick<Connector, "kind" | "command" | "url">, next: Pick<Connector, "kind" | "command" | "url">) =>
  before.kind === next.kind && (next.kind === "http" ? originOf(before.url) === originOf(next.url) : before.command === next.command);
