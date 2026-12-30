import type { Bot, Connector, ModelOption, ProviderSignIn, TurnUsage } from "../../shared/types";

export type RunConnector = Connector & { key?: string; tokenEnv?: string };

export const nameKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "plugin";
export const serverKey = (c: RunConnector) => c.key ?? nameKey(c.name);

/** Normalized events every CLI adapter emits. `text` appends to the current text part; `text.break` starts a new bubble. */
export type ProviderEvent =
  | { type: "session"; id: string | null }
  | { type: "text"; text: string }
  | { type: "text.break" }
  | { type: "tool.start"; id: string; name: string; summary: string }
  | { type: "tool.end"; id: string; error?: boolean; summary?: string }
  | { type: "error"; message: string }
  | { type: "limit"; resetsAt: number }
  | { type: "done"; usage?: TurnUsage; cumulative?: boolean; cumulativeCost?: boolean };

export interface Launch {
  bin: string;
  args: string[];
  env: Record<string, string>;
}

export interface RunOptions {
  bot: Bot;
  launch: Launch;
  prompt: string;
  systemPrompt: string;
  sessionId: string | null;
  cwd: string;
  /** Our MCP endpoint for this turn (bot ↔ app ↔ other bots). */
  mcpUrl: string;
  connectors: RunConnector[];
  addDirs: string[];
  dataDir: string;
  signal: AbortSignal;
  scrub?: (text: string) => string;
  approve?(tool: string, summary: string): Promise<"allow" | "deny">;
  teamTools?: string[];
  teamToolSchemas?: { name: string; inputSchema: unknown }[];
}

export interface CheckResult {
  state: "ready" | "auth" | "failed";
  tools: string[];
  detail: string;
}

export interface CheckOptions {
  bot: Bot;
  launch: Launch;
  cwd: string;
  connectors: RunConnector[];
  signal: AbortSignal;
}

export interface ProviderAccount {
  status(): ProviderSignIn;
  start(onEnd: () => void): Promise<void>;
  forget(): Promise<void>;
}

export interface Provider {
  id: Bot["provider"];
  label: string;
  bin: string;
  /** Whether the adapter can give the agent our MCP tools (message other bots, ask you, share files…). */
  supportsTools: boolean;
  /** Whether the CLI keeps its own session, so we only send new messages on later turns. */
  resumable: boolean;
  requiresModel?: boolean;
  version?: string;
  signIn?: ProviderAccount;
  note: string;
  models: ModelOption[];
  listModels?(launch: Launch): Promise<ModelOption[]>;
  run(opts: RunOptions, emit: (e: ProviderEvent) => void): Promise<void>;
  checkConnectors?(opts: CheckOptions): Promise<Record<string, CheckResult>>;
}
