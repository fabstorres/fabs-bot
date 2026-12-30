import type { ConnectorPreset } from "./templates";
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

export const nameTaken = (name: string, connectors: Pick<Connector, "name">[]) =>
  connectors.some((c) => c.name.trim().toLowerCase() === name.trim().toLowerCase());

const originOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
};

export const sameDestination = (before: Pick<Connector, "kind" | "command" | "url">, next: Pick<Connector, "kind" | "command" | "url">) =>
  before.kind === next.kind && (next.kind === "http" ? originOf(before.url) === originOf(next.url) : before.command === next.command);

export const appKey = (c: Pick<Connector, "preset" | "kind" | "command" | "args" | "url">) =>
  c.preset !== "custom" ? c.preset : c.kind === "http" ? c.url : [c.command, ...c.args].join(" ");

export type AppMatch = { connector?: Connector; preset?: ConnectorPreset } | { ambiguous: string[] } | null;

export function matchApp(app: string, connectors: Connector[], presets: ConnectorPreset[]): AppMatch {
  const wanted = app.trim().toLowerCase();
  const offered = presets.filter((p) => p.preset !== "custom");
  const preset = offered.find((p) => p.preset === wanted || p.name.toLowerCase() === wanted);
  const named = connectors.filter((c) => c.name.toLowerCase() === wanted);
  const found = named.length ? named : connectors.filter((c) => preset && c.preset === preset.preset);
  if (found.length > 1) return { ambiguous: found.map((c) => c.name) };
  if (found.length === 1) return { connector: found[0], preset: offered.find((p) => p.preset === found[0]!.preset) };
  return preset ? { preset } : null;
}
