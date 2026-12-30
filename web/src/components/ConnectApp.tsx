import { useState } from "react";
import { Ellipsis, LockKeyhole, ShieldCheck, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { appKey } from "../../../shared/connectors";
import type { ConnectorPreset } from "../../../shared/templates";
import type { Bot, Connector, ConnectorAccess, ConnectorCheck, ConnectorStatus, Message, MessagePart } from "../../../shared/types";
import { api } from "../api";
import { useLoad } from "../hooks";
import { isConnected, openAppAccounts, openSettings, useStore } from "../store";
import { AccountLabel, accountOf, appName, closeAndFocus, type NewConnector } from "./AppAccounts";
import { BotAvatar } from "./BotAvatar";
import { ConnectorForm, SignInDialog, type SignInFlow } from "./Panels";
import { PluginIcon, pluginLogo } from "./PluginIcon";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

type ConnectorPart = Extract<MessagePart, { type: "connector" }>;
type CardProps = { part: ConnectorPart; index: number; message: Message };

const NEEDS_SIGN_IN = new Set(["needed", "expired", "failed"]);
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
  const needsAuth = (id: string) => NEEDS_SIGN_IN.has(accessOf(id)?.auth ?? "") || accessOf(id)?.auth === "error";
  const pendingText = (id?: string) => unconfirmedText(accessOf(id), live?.checks.find((c) => c.connectorId === id && c.botId === part.botId)?.state);
  const own = live?.connectors.find((c) => c.id === part.connectorId);
  const isAccount = (c: Connector) => (own ? appKey(c) === appKey(own) : isAccountOf(part, c));
  const usable = (live?.connectors ?? []).filter((c) => isAccount(c) && !!bot?.connectorIds.includes(c.id) && !needsAuth(c.id));
  const working = usable.filter((c) => !pendingText(c.id));
  const ownOrFirst = (list: Connector[]) => list.find((c) => c.id === part.connectorId) ?? list[0];
  const current = ownOrFirst(working) ?? ownOrFirst(usable);
  const attached = !retired && checkLive && (live ? !!current : !!bot?.connectorIds.includes(part.connectorId!));
  const unconfirmed = pendingText(current?.id);
  const name = (current ?? own ?? part).name;
  const addId = `add-account-${message.id}-${index}`;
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
              unconfirmed || <span role="status">{working.length > 1 ? `Connected · ${working.length} accounts` : "Connected"}</span>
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
        ) : status.error ? (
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
        {adding && attached && bot && <ConnectFlow part={part} index={index} message={message} bot={bot} from={current} onClose={stopAdding} />}
      </div>
      {!retired && <p className="px-4 text-xs text-muted-foreground">{accessCaption(bot, botName)}</p>}
      {open && bot && !retired && <ConnectFlow part={part} index={index} message={message} bot={bot} onClose={() => setOpen(false)} />}
    </div>
  );
}

function ConnectFlow({ part, index, message, bot, from, onClose }: CardProps & { bot: Bot; from?: Connector; onClose(): void }) {
  const connectorsVersion = useStore((s) => s.connectorsVersion);
  const presets = useLoad(() => api.get<ConnectorPreset[]>("/api/connectors/presets"), []);
  const status = useLoad(() => api.get<ConnectorStatus>("/api/connectors/status"), [connectorsVersion]);
  const first = from ? "label" : "confirm";
  const [step, setStep] = useState<"label" | "confirm" | "choose" | "form" | "sign-in">(first);
  const [choices, setChoices] = useState<Connector[]>([]);
  const [account, setAccount] = useState<NewConnector | null>(null);
  const [signIn, setSignIn] = useState<SignInFlow | null>(null);
  const [busy, setBusy] = useState(false);
  const accessOf = (id: string) => status.data?.access.find((a) => a.connectorId === id);
  const preset = presets.data?.find((p) => p.preset === part.preset) ?? presets.data?.find((p) => p.preset === "custom");

  const attach = async (c: Connector) => {
    setBusy(true);
    try {
      await api.post(`/api/messages/${message.id}/connector`, { partIndex: index, connectorId: c.id, another: !!from });
      toast.success(`Connected ${c.name} for ${bot.name}.`);
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
      setBusy(false);
    }
  };

  const discard = async (c: Connector) => {
    setBusy(true);
    const { kept } = await api.del<{ kept: boolean }>(`/api/connectors/${c.id}/draft`).catch(() => ({ kept: false }));
    if (kept) await attach(c);
    else onClose();
  };

  const beginSignIn = async (c: Connector) => {
    setStep("sign-in");
    setSignIn({ connector: c, before: accessOf(c.id)?.signedInAt ?? null });
    const update = (patch: Partial<SignInFlow>) => setSignIn((f) => f && { ...f, ...patch });
    try {
      update(await api.post<{ url: string; pasteBack: boolean }>(`/api/connectors/${c.id}/sign-in`));
    } catch (e) {
      update({ error: (e as Error).message });
    }
  };

  const proceed = async (c: Connector) => {
    setBusy(true);
    try {
      const fresh = await api.post<ConnectorStatus>(`/api/connectors/${c.id}/check`, { botId: bot.id });
      const access = fresh.access.find((a) => a.connectorId === c.id);
      setBusy(false);
      if (access && NEEDS_SIGN_IN.has(access.auth)) return beginSignIn(c);
      if (access?.auth === "error" || (from && access?.problem)) {
        toast.error(access.problem || `Can't reach ${c.name}.`);
        if (from) await discard(c);
        return;
      }
      await attach(c);
    } catch (e) {
      toast.error((e as Error).message);
      setBusy(false);
    }
  };

  const start = async () => {
    setBusy(true);
    try {
      const { connectors } = await api.get<ConnectorStatus>("/api/connectors/status");
      const own = connectors.find((c) => c.id === part.connectorId);
      const accounts = own ? [own] : connectors.filter((c) => isAccountOf(part, c));
      if (accounts.length === 1) return await proceed(accounts[0]!);
      setChoices(accounts);
      setStep(accounts.length > 1 ? "choose" : "form");
    } catch (e) {
      toast.error((e as Error).message);
    }
    setBusy(false);
  };

  const addAccount = async (label: string) => {
    if (!from) return;
    const { account, typed } = accountOf(from, accessOf(from.id), label);
    if (typed) {
      setAccount({ ...account, draft: true });
      return setStep("form");
    }
    setBusy(true);
    try {
      await proceed(await api.post<Connector>("/api/connectors", { ...account, draft: true }));
    } catch (e) {
      toast.error((e as Error).message);
      setBusy(false);
    }
  };

  if (step === "label" && from)
    return (
      <AccountLabel
        app={from}
        connectors={status.data?.connectors ?? []}
        busy={busy || !status.data}
        onConnect={addAccount}
        onClose={onClose}
      />
    );

  const initial = account ?? (preset && { ...preset, name: part.name });
  if (step === "form" && initial)
    return (
      <ConnectorForm
        initial={initial}
        callbackUrl={status.data?.callbackUrl ?? ""}
        onDone={onClose}
        onSaved={(c) => {
          setStep(first);
          void proceed(c);
        }}
      />
    );

  if (step === "sign-in" && signIn)
    return (
      <SignInDialog
        flow={signIn}
        access={accessOf(signIn.connector.id)}
        onRetry={() => beginSignIn(signIn.connector)}
        onClose={() => {
          if (busy) return;
          if (accessOf(signIn.connector.id)?.auth === "signed-in") void attach(signIn.connector);
          else if (from) void discard(signIn.connector);
          else onClose();
        }}
      />
    );

  if (step === "choose")
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-3xl p-6 sm:max-w-md">
          <DialogTitle className="text-xl font-semibold">Which {part.name} account?</DialogTitle>
          <DialogDescription>Pick the one {bot.name} should use.</DialogDescription>
          <div className="flex flex-col gap-2">
            {choices.map((c) => (
              <Button key={c.id} variant="outline" className="h-auto justify-start py-3 text-left whitespace-normal wrap-anywhere" disabled={busy} onClick={() => proceed(c)}>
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
