
export type ProviderId = "claude" | "codex" | "cursor" | "opencode" | "agy";

export type Shape =
  | "blob"
  | "cloud"
  | "drop"
  | "hex"
  | "square"
  | "egg"
  | "pill"
  | "triangle"
  | "flower"
  | "bean"
  | "spark"
  | "clover"
  | "heart"
  | "star";

/** full = never ask (bypass permissions). ask = route risky tool calls to you for approval. */
export type Autonomy = "full" | "ask";

export interface Bot {
  id: string;
  name: string;
  /** Short optional tag shown next to the name, e.g. "Executive Assistant". */
  label: string;
  role: string;
  instructions: string;
  shape: Shape;
  color: string;
  provider: ProviderId;
  model: string;
  cwd: string;
  autonomy: Autonomy;
  connectorIds: string[];
  isTeamLead: boolean;
  createdAt: number;
}

export type BotState = "idle" | "thinking" | "working" | "waiting" | "blocked" | "done" | "error";

export interface BotStatus {
  botId: string;
  state: BotState;
  text: string;
  threadId: string | null;
  updatedAt: number;
}

export type ThreadKind = "direct" | "group" | "backchannel";

export interface Thread {
  id: string;
  title: string;
  topic: string;
  kind: ThreadKind;
  memberIds: string[];
  createdAt: number;
  updatedAt: number;
  preview: string;
  unread: number;
  firstUnreadId?: string;
  markedUnread?: boolean;
  /** An unanswered question or approval is waiting on the user. */
  needsYou: boolean;
  hasWebhook?: boolean;
}

export interface SharedItem {
  fileId: string;
  type: "file" | "html";
  name: string;
  size: number;
  botId: string;
  sharedAt: number;
}

export type MessagePart =
  | { type: "text"; text: string }
  | { type: "tool"; id: string; name: string; summary: string; status: "running" | "done" | "error" }
  | { type: "file"; fileId: string; name: string; size: number }
  | { type: "html"; fileId: string; title: string; wide?: boolean; page?: boolean }
  | {
      type: "question";
      question: string;
      options: string[];
      answered?: number;
      multi?: boolean;
      answeredOptions?: number[];
      customAnswer?: string;
      setId?: string;
      untold?: boolean;
      /** A new bot's opening question. It invites an answer but doesn't flag the thread as needing you. */
      greeting?: boolean;
    }
  | { type: "answer"; messageId: string }
  | {
      type: "approval";
      requestId: string;
      tool: string;
      summary: string;
      decision?: "allow" | "deny";
    }
  | { type: "screen"; botId: string; reason: string; outcome?: ScreenOutcome; surface?: ScreenSurface }
  | { type: "webhook"; requestId: string; state: "sending" | "received" | "failed"; detail: string }
  | { type: "webhook-setup" }
  | {
      type: "connector";
      botId: string;
      preset: string;
      name: string;
      connectorId?: string;
      connected?: boolean;
      closed?: boolean;
      retired?: boolean;
      signedInAt?: number | null;
    }
  | { type: "secret"; requestId: string; botId: string; name: string; envKey: string; description: string; status?: SecretStatus }
  | { type: "limit"; until: number; auto: boolean; ended?: boolean };

export type SecretStatus = "pending" | "saved" | "cancelled";

export interface SecretInfo {
  envKey: string;
  name: string;
  updatedAt: number;
}

export type ScreenOutcome = "done" | "skipped" | "closed";

export type ScreenSurface = "browser" | "computer";

export type WebhookEncoding = "hex" | "base64";

export interface WebhookSettings {
  configured: boolean;
  signing: { enabled: boolean; header: string; encoding: WebhookEncoding; prefix: string };
}

export interface ScreenState {
  botId: string;
  status: "closed" | "loading" | "live";
  url: string;
  title: string;
  controller: "bot" | "user";
  activeAt: number;
  updatedAt: number;
}

export interface Message {
  id: string;
  threadId: string;
  seq: number;
  author: "user" | "bot" | "system";
  botId: string | null;
  /** When a bot speaks on behalf of another bot (backchannel), who addressed it. */
  fromBotId: string | null;
  parts: MessagePart[];
  status: "streaming" | "done" | "error";
  createdAt: number;
}

export interface Routine {
  id: string;
  botId: string;
  name: string;
  cron: string;
  prompt: string;
  threadId: string | null;
  enabled: boolean;
  lastRunAt: number | null;
  nextRunAt: number | null;
}

export type ConnectorKind = "stdio" | "http";

export interface Connector {
  id: string;
  name: string;
  preset: string;
  kind: ConnectorKind;
  command: string;
  args: string[];
  env: Record<string, string>;
  url: string;
  headers: Record<string, string>;
  createdAt: number;
}

export type ConnectorAuthState = "unknown" | "none" | "static" | "needed" | "signed-in" | "expired" | "failed" | "error";

export interface ConnectorAccess {
  connectorId: string;
  auth: ConnectorAuthState;
  issuer: string;
  clientId: string;
  hasClientSecret: boolean;
  redirectUri: string;
  google: boolean;
  signedInAt: number | null;
  expiresAt: number | null;
  problem: string;
  signInProblem: string;
}

export type ConnectorCheckState = "ready" | "auth" | "failed" | "checking" | "unchecked" | "unsupported";

export interface ConnectorCheck {
  botId: string;
  connectorId: string;
  state: ConnectorCheckState;
  tools: string[];
  detail: string;
  checkedAt: number | null;
}

export interface ConnectorStatus {
  connectors: Connector[];
  access: ConnectorAccess[];
  checks: ConnectorCheck[];
  callbackUrl: string;
}

export const EXIT_ALREADY_RUNNING = 75;

export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export interface ProviderSettings {
  enabled: boolean;
  displayName: string;
  binaryPath: string;
  launchArgs: string;
  defaultModel: string;
  env: Record<string, string>;
}

export interface ModelOption {
  id: string;
  name: string;
  legacy?: boolean;
}

export interface ProviderSignIn {
  state: "signed-out" | "waiting" | "signed-in";
  url?: string;
  account?: string;
  expiresAt?: number;
  problem?: string;
}

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  bin: string;
  path: string | null;
  installed: boolean;
  version: string;
  supportsTools: boolean;
  requiresModel: boolean;
  note: string;
  models: ModelOption[];
  settings: ProviderSettings;
  signIn?: ProviderSignIn;
  checkedAt: number;
}

export interface HostInfo {
  hostname: string;
  version: string;
  port: number;
  tailscale: {
    running: boolean;
    ip: string | null;
    dnsName: string | null;
    login: string | null;
    peers: { name: string; os: string; online: boolean; ip: string }[];
    serveUrl: string | null;
  };
  /** Tailscale HTTPS: `tailscale serve` on its own port, turned on from the This PC panel. */
  serve: {
    enabled: boolean;
    port: number;
    problem: "not-installed" | "not-logged-in" | "permission-denied" | "port-taken" | "target-busy" | "failed" | null;
  };
  workRoot: string;
}

export interface Device {
  id: string;
  label: string;
  createdAt: number;
  lastSeenAt: number;
  current: boolean;
}

export interface LinkPreview {
  title: string;
  text: string;
  site: string;
  path: string;
  icon?: string;
  picture: boolean;
}

export interface PairingLink {
  url: string;
  expiresAt: number;
}

/** Live link between two bots (one bot messaging another). */
export interface Link {
  id: string;
  fromBotId: string;
  toBotId: string;
  threadId: string;
  startedAt: number;
}

export type ServerEvent =
  | { type: "hello"; bots: Bot[]; statuses: BotStatus[]; threads: Thread[]; links: Link[]; screens: ScreenState[]; chromium: boolean; computers: ScreenState[]; pins?: string[] }
  | { type: "bot"; bot: Bot }
  | { type: "bot.deleted"; botId: string }
  | { type: "status"; status: BotStatus }
  | { type: "thread"; thread: Thread }
  | { type: "thread.deleted"; threadId: string }
  | { type: "thread.open"; threadId: string; fromThreadId: string }
  | { type: "message"; message: Message }
  | { type: "message.deleted"; threadId: string; messageId: string }
  | { type: "link.start"; link: Link }
  | { type: "link.end"; linkId: string }
  | { type: "pins"; ids: string[] }
  | { type: "devices" }
  | { type: "connectors" }
  | { type: "providers" }
  | { type: "link-previews"; enabled: boolean }
  | { type: "screen"; screen: ScreenState }
  | { type: "computer"; computer: ScreenState }
  | { type: "heartbeat"; everyMs: number };

export const PC_ICONS = ["monitor", "laptop", "pc-case", "server", "house", "briefcase"] as const;
export type PcIcon = (typeof PC_ICONS)[number];

/** A PC the desktop app can open: a name and the web origin its Fabs Bot answers on. */
export interface SavedPc {
  id: string;
  name: string;
  origin: string;
  icon?: PcIcon;
}

export interface DesktopState {
  pcs: SavedPc[];
  /** `"local"` for this PC, a saved PC's id, or null before the first connection. */
  last: string | null;
  localIcon?: PcIcon;
}

/** What the desktop launcher may ask the Electron app. Calls that can fail resolve to an error message, or null. */
export interface DesktopBridge {
  state(): Promise<DesktopState>;
  open(id: string): Promise<string | null>;
  add(link: string, name: string): Promise<string | null>;
  remove(id: string): Promise<void>;
}

export interface PcChoice {
  id: string;
  name: string;
  icon?: PcIcon;
  current: boolean;
}

export interface PcSwitcher {
  list(): Promise<PcChoice[]>;
  open(id: string): Promise<string | null>;
  setIcon(id: string, icon: PcIcon): Promise<void>;
  manage(): Promise<void>;
  titleBar?: string;
  windowControls?: {
    minimize(): Promise<void>;
    toggleMaximize(): Promise<void>;
    close(): Promise<void>;
    onMaximizedChange(listener: (maximized: boolean) => void): () => void;
  };
}

export type LimitsProviderId = Extract<ProviderId, "claude" | "codex" | "agy">;

export interface UsageWindow {
  id: string;
  label: string;
  group?: string;
  usedPercent: number;
  resetsAt?: number;
  durationMins?: number;
}

export interface ProviderLimits {
  provider: LimitsProviderId;
  status: "ok" | "not-installed" | "unavailable" | "error";
  plan?: string;
  checkedAt: number;
  windows: UsageWindow[];
  credits?: string;
  resetCredits?: { available: number; nextExpiresAt?: number };
  error?: string;
}

export interface TurnUsage {
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  costUsd: number | null;
}

export interface TurnUsageRecord extends TurnUsage {
  id: number;
  createdAt: number;
  turnId: string;
  threadId: string;
  botId: string;
  provider: ProviderId;
  model: string;
  sessionId: string | null;
  resumed: boolean;
  prefixHash: string;
  cacheBroken: boolean;
  systemPromptBytes: number;
  toolCount: number;
  toolSchemaBytes: number;
  error: string | null;
}

export interface UsageSummary {
  turnCount: number;
  resumedTurns: number;
  cacheBreaks: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  totalInputTokens: number;
  cacheHitRate: number;
  resumedCacheHitRate: number;
  costUsd: number | null;
  costPartial: boolean;
}
