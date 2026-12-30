import { useId, useState } from "react";
import { Ellipsis, LockKeyhole, ShieldCheck, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { appKey } from "../../../shared/connectors";
import type { ConnectorPreset } from "../../../shared/templates";
import type { Bot, Connector, ConnectorAccess, ConnectorCheck, ConnectorStatus, Message, MessagePart } from "../../../shared/types";
import { api } from "../api";
import { useLoad } from "../hooks";
import { isConnected, openAppAccounts, openSettings, useStore } from "../store";
import { accountOf, appName, closeAndFocus } from "./AppAccounts";
import { BotAvatar } from "./BotAvatar";
import { AddAccount, NEEDS_SIGN_IN, useAccountFlow } from "./Panels";
import { PluginIcon, pluginLogo } from "./PluginIcon";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

type ConnectorPart = Extract<MessagePart, { type: "connector" }>;
type CardProps = { part: ConnectorPart; index: number; message: Message };

const logoOf = (part: ConnectorPart) => pluginLogo(part.preset) ?? pluginLogo(part.name);
const isAccountOf = (part: ConnectorPart, c: Connector) =>
  c.name.toLowerCase() === part.name.toLowerCase() || (c.preset === part.preset && (c.preset !== "custom" || appName(c) === appName(part)));

function accessCaption(bot: Bot | undefined, botName: string) {
  if (!bot) return "Disconnect at any time.";
  if (bot.autonomy === "ask" && bot.provider === "claude") return `${botName} asks before running risky actions. Disconnect at any time.`;
  if (bot.autonomy === "ask" && (bot.provider === "agy" || bot.provider === "cursor")) return `${botName} asks before it uses connected apps. Disconnect at any time.`;
  if (bot.autonomy === "ask" && bot.provider === "codex") return `${botName} runs sandboxed, without per-action approval prompts. Disconnect at any time.`;
  return `${botName} can use connected apps without asking first. Disconnect at any time.`;
}

const UNSETTLED = new Set<ConnectorCheck["state"] | undefined>(["checking", "unchecked", undefined]);

function unconfirmedText(access?: ConnectorAccess, check?: ConnectorCheck["state"]) {
  if (check === "ready") return "";
  if (!access || access.auth === "unknown") return "Checking…";
  if (access.problem || check === "auth" || check === "failed") return "Can't connect";
  if (access.auth === "static" || check === "unsupported") return "Added";
  return "";
}

export function ConnectorCard({ part, index, message }: CardProps) {
  const bot = useStore((s) => s.bots.find((b) => b.id === part.botId));
  const online = useStore(isConnected);
  const connectorsVersion = useStore((s) => s.connectorsVersion);
  const inChat = useStore((s) => !!s.threads.find((t) => t.id === message.threadId)?.memberIds.includes(part.botId));
  const retired = part.retired || !inChat;
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const checkLive = !!part.connected && !!part.connectorId;
  const status = useLoad<ConnectorStatus | null>(() => (checkLive ? api.get<ConnectorStatus>("/api/connectors/status") : Promise.resolve(null)), [checkLive, connectorsVersion]);
  const botName = bot?.name ?? "A former teammate";
  const live = status.data;
  const accessOf = (id?: string) => live?.access.find((a) => a.connectorId === id);
  const needsAuth = (id: string) => {
    const auth = accessOf(id)?.auth;
    return !!auth && (NEEDS_SIGN_IN.has(auth) || auth === "error");
  };
  const checkOf = (id?: string) => live?.checks.find((c) => c.connectorId === id && c.botId === part.botId)?.state;
  const pendingText = (id?: string) => unconfirmedText(accessOf(id), checkOf(id));
  const own = live?.connectors.find((c) => c.id === part.connectorId);
  const isAccount = (c: Connector) => (own ? appKey(c) === appKey(own) : isAccountOf(part, c));
  const usable = (live?.connectors ?? []).filter((c) => isAccount(c) && !!bot?.connectorIds.includes(c.id) && !needsAuth(c.id));
  const working = usable.filter((c) => !pendingText(c.id));
  const confirmed = working.filter((c) => c.kind !== "http" || !UNSETTLED.has(checkOf(c.id))).length;
  const ownOrFirst = (list: Connector[]) => list.find((c) => c.id === part.connectorId) ?? list[0];
  const current = ownOrFirst(working) ?? ownOrFirst(usable);
  const attached = !retired && checkLive && (live ? !!current : !!bot?.connectorIds.includes(part.connectorId!));
  const unconfirmed = pendingText(current?.id);
  const name = (current ?? own ?? part).name;
  const addId = useId();
  const connect = async (c: Connector, another = false) => {
    await api.post(`/api/messages/${message.id}/connector`, { partIndex: index, connectorId: c.id, another });
    toast.success(`Connected ${c.name} for ${botName}.`);
  };
  const stopAdding = () => closeAndFocus(() => setAdding(false), addId);
  const canAdd = !!current && accountOf(current, accessOf(current.id)).possible;
  if (retired && open) setOpen(false);
  if (!attached && adding) setAdding(false);
  return (
    <div className="flex w-full max-w-md flex-col gap-2">
      <div role="group" aria-label={`App: ${name}`} className="flex flex-wrap items-center justify-end gap-3 rounded-3xl border bg-background p-4">
        <PluginIcon logo={logoOf(part)} className="size-10 rounded-xl [&>img]:size-6" />
        <div className="min-w-32 flex-1">
          <div className="truncate font-medium">{name}</div>
          <div className="truncate text-sm text-muted-foreground">
            {!attached ? (
              `Let ${botName} use ${name}`
            ) : status.error ? (
              "Couldn't check"
            ) : (
              unconfirmed || <span role="status">{confirmed > 1 ? `Connected · ${confirmed} accounts` : "Connected"}</span>
            )}
          </div>
        </div>
        {retired ? (
          <span role="status" className="text-sm font-medium text-muted-foreground">
            Closed
          </span>
        ) : !attached ? (
          <Button className="rounded-full" aria-label={`Connect ${name}`} disabled={!online || !bot} onClick={() => setOpen(true)}>
            Connect
          </Button>
        ) : status.error && !adding ? (
          <Button size="sm" variant="outline" className="rounded-full" disabled={!online} onClick={status.reload}>
            Try again
          </Button>
        ) : (
          current && (
            <div className="flex items-center gap-1">
              {adding ? (
                <Button size="sm" variant="ghost" className="rounded-full text-muted-foreground" onClick={stopAdding}>
                  Cancel
                </Button>
              ) : (
                canAdd && (
                  <Button id={addId} size="sm" variant="ghost" className="rounded-full text-muted-foreground" aria-label={`Add account to ${name}`} disabled={!online} onClick={() => setAdding(true)}>
                    Add account
                  </Button>
                )
              )}
              <Button size="sm" variant="secondary" className="rounded-full" aria-label={`Manage ${name}`} onClick={() => openAppAccounts(appKey(current))}>
                Manage
              </Button>
            </div>
          )
        )}
        {adding && attached && live && current && <AddAccount app={current} status={live} botId={part.botId} onReady={(c) => connect(c, true)} onClose={stopAdding} />}
      </div>
      {!retired && <p className="px-4 text-xs text-muted-foreground">{accessCaption(bot, botName)}</p>}
      {open && bot && !retired && <ConnectFlow part={part} bot={bot} onReady={connect} onClose={() => setOpen(false)} />}
    </div>
  );
}

function ConnectFlow({ part, bot, onReady, onClose }: { part: ConnectorPart; bot: Bot; onReady(c: Connector): Promise<void>; onClose(): void }) {
  const connectorsVersion = useStore((s) => s.connectorsVersion);
  const presets = useLoad(() => api.get<ConnectorPreset[]>("/api/connectors/presets"), []);
  const status = useLoad(() => api.get<ConnectorStatus>("/api/connectors/status"), [connectorsVersion]);
  const flow = useAccountFlow({ status: status.data, botId: bot.id, onReady, onClose });
  const [choices, setChoices] = useState<Connector[]>([]);
  const [looking, setLooking] = useState(false);
  const busy = looking || flow.busy;
  const preset = presets.data?.find((p) => p.preset === part.preset) ?? presets.data?.find((p) => p.preset === "custom");

  const start = async () => {
    setLooking(true);
    try {
      const { connectors } = await api.get<ConnectorStatus>("/api/connectors/status");
      const own = connectors.find((c) => c.id === part.connectorId);
      const accounts = own ? [own] : connectors.filter((c) => isAccountOf(part, c));
      if (accounts.length === 1) void flow.proceed(accounts[0]!);
      else if (accounts.length > 1) setChoices(accounts);
      else if (preset) flow.fill({ ...preset, name: part.name, draft: true });
    } catch (e) {
      toast.error((e as Error).message);
    }
    setLooking(false);
  };

  if (flow.dialog) return flow.dialog;

  if (choices.length > 0)
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-3xl p-6 sm:max-w-md">
          <DialogTitle className="text-xl font-semibold">Which {part.name} account?</DialogTitle>
          <DialogDescription>Pick the one {bot.name} should use.</DialogDescription>
          <div className="flex flex-col gap-2">
            {choices.map((c) => (
              <Button key={c.id} variant="outline" className="h-auto justify-start py-3 text-left whitespace-normal wrap-anywhere" disabled={busy} onClick={() => flow.proceed(c)}>
                {c.name}
              </Button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] gap-0 overflow-y-auto rounded-3xl p-6 sm:max-w-md">
        <div className="flex items-center justify-center gap-3">
          <BotAvatar shape={bot.shape} color={bot.color} size={56} />
          <Ellipsis className="size-5 text-muted-foreground" aria-hidden />
          <PluginIcon logo={logoOf(part)} className="size-14 rounded-2xl [&>img]:size-8" />
        </div>
        <DialogTitle className="mt-4 text-center text-xl font-semibold">Connect to {part.name}</DialogTitle>
        <DialogDescription className="mt-1 text-center">Let {bot.name} access and use this app on your behalf</DialogDescription>
        <ul className="mt-5 divide-y rounded-2xl border px-4">
          <Reassurance icon={LockKeyhole} title={`Sign in securely to your ${part.name} account`} text={`${bot.name} never sees your password`} />
          <Reassurance icon={SlidersHorizontal} title={`You decide what ${bot.name} can do`} text={`${bot.name} only gets the access you approve`} />
          <Reassurance icon={ShieldCheck} title="You're in control of your connected apps" text={`Remove the connection to ${part.name} at any time`} />
        </ul>
        <p className="mt-4 text-center text-xs text-muted-foreground">
          Manage app connections anytime from the server's menu in{" "}
          <button
            className="underline underline-offset-2 hover:text-foreground"
            onClick={() => {
              onClose();
              openSettings("plugins");
            }}
          >
            Settings → Plugins
          </button>
        </p>
        <Button className="mt-4 w-full rounded-full" disabled={busy || !presets.data} onClick={start}>
          Continue
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function Reassurance({ icon: Icon, title, text }: { icon: typeof LockKeyhole; title: string; text: string }) {
  return (
    <li className="flex gap-3 py-3">
      <Icon className="mt-0.5 size-4 flex-none text-muted-foreground" aria-hidden />
      <span className="flex flex-col">
        <span className="text-sm font-medium">{title}</span>
        <span className="text-xs text-muted-foreground">{text}</span>
      </span>
    </li>
  );
}
