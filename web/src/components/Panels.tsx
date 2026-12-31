import { useRef, useState, type ReactNode } from "react";
import Markdown from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import QRCode from "qrcode";
import { Check, Copy as CopyIcon, Ellipsis, ExternalLink, ListFilter, LoaderCircle, LogIn, Pencil, Plus, RefreshCw, Search, Trash2, Unplug, Users } from "lucide-react";
import { toast } from "sonner";
import type { Connector, ConnectorAccess, ConnectorCheck, ConnectorStatus, Device, HostInfo, PairingLink, ProviderInfo } from "../../../shared/types";
import type { ConnectorPreset } from "../../../shared/templates";
import { appKey, duplicateName, nameTaken, sameDestination } from "../../../shared/connectors";
import { api, formatTime } from "../api";
import { useGone, useLoad } from "../hooks";
import { dropDraft, openAppAccounts, openSettingsSection, useStore } from "../store";
import { AccountLabel, accountOf, AppPage, closeAndFocus, Rename, type NewConnector } from "./AppAccounts";
import { BotAvatar } from "./BotAvatar";
import { ConnectIntro } from "./ConnectIntro";
import { GoogleGuide } from "./GoogleGuide";
import { Modal } from "./Modal";
import { AppsSection } from "./Apps";
import { PluginIcon, pluginLogo } from "./PluginIcon";
import { providerName } from "./Providers";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

function Copy({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      variant="secondary"
      size="sm"
      className="rounded-full"
      onClick={async () => {
        await navigator.clipboard?.writeText(text).catch(() => {});
        setDone(true);
        setTimeout(() => setDone(false), 1400);
      }}
    >
      {done ? <Check /> : <CopyIcon />} {done ? "Copied" : label}
    </Button>
  );
}

function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cn("rounded-2xl border p-4", className)}>{children}</section>;
}

const Led = ({ on }: { on: boolean }) => <i className={cn("inline-block size-2 flex-none rounded-full", on ? "bg-working" : "bg-muted-foreground/40")} />;

type ShownLink = PairingLink & { qr: string };

async function newPairingLink(): Promise<ShownLink> {
  const link = await api.post<PairingLink>("/api/pairing-links");
  const qr = await QRCode.toString(link.url, { type: "svg", margin: 1, color: { dark: "#111111", light: "#00000000" } });
  return { ...link, qr };
}

const SERVE_PROBLEMS: Record<NonNullable<HostInfo["serve"]["problem"]>, string> = {
  "not-installed": "The tailscale command isn't installed on this PC.",
  "not-logged-in": "Tailscale isn't logged in on this PC.",
  "permission-denied": "Tailscale refused. Run `sudo tailscale set --operator=$USER` once, then try again.",
  "port-taken": "Another app already uses this HTTPS port. Set FABS_TAILSCALE_SERVE_PORT to a free one.",
  "target-busy": "Another app is using the local port Fabs Bot serves HTTPS from.",
  failed: "Tailscale couldn't set up HTTPS. Check that HTTPS is enabled for your tailnet.",
};

function TailscaleHttps({ host, onChange }: { host: HostInfo; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const { serve, tailscale } = host;
  const toggle = async (enabled: boolean) => {
    setBusy(true);
    await api.put("/api/host/serve", { enabled }).catch(() => {});
    setBusy(false);
    onChange();
  };
  let status: ReactNode = (
    <span className="text-muted-foreground">
      Serves this PC over HTTPS on port {serve.port} of your tailnet. It turns on the mic and install-to-home-screen. Each device still pairs once
      with the QR code. Other apps using Tailscale HTTPS are left alone.
    </span>
  );
  if (serve.problem) status = <span className="text-destructive">{SERVE_PROBLEMS[serve.problem]}</span>;
  else if (serve.enabled && tailscale.serveUrl)
    status = (
      <>
        On at <a className="mono-box underline" href={tailscale.serveUrl}>{tailscale.serveUrl}</a>. The QR code and pairing link use this address.
      </>
    );
  else if (serve.enabled) status = <span className="text-muted-foreground">Turned on, but Tailscale isn't serving it yet.</span>;
  return (
    <div role="group" aria-label="Tailscale HTTPS" className="mt-1 flex flex-col gap-1.5 border-t pt-3">
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="tailscale-https">Tailscale HTTPS</Label>
        <Switch id="tailscale-https" checked={serve.enabled} disabled={busy || !tailscale.running} onCheckedChange={toggle} />
      </div>
      <p className="text-sm">{status}</p>
    </div>
  );
}

function PairDevice({ host, onChange }: { host?: HostInfo; onChange: () => void }) {
  const [link, setLink] = useState<ShownLink | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pair = () => {
    setError(null);
    newPairingLink().then(setLink, (e: Error) => setError(e.message));
  };
  const httpsChanged = () => {
    setLink(null);
    onChange();
  };
  return (
    <Card className="flex flex-col gap-4 sm:flex-row">
      {link && <div className="pair-qr size-40 flex-none self-center dark:rounded-xl dark:bg-white dark:p-2 [&_svg]:size-full" dangerouslySetInnerHTML={{ __html: link.qr }} />}
      <div role="group" aria-label="Pair your phone or laptop" className="flex min-w-0 flex-1 flex-col gap-2">
        <h3 className="font-semibold">Pair your phone or laptop</h3>
        <p className="text-sm text-muted-foreground">
          Scan with a device on your tailnet. Each link works once and expires after 5 minutes. The device stays signed in until you remove it.
        </p>
        {link && (
          <>
            <code className="mono-box block truncate rounded-lg bg-muted px-2 py-1.5 font-mono text-xs">{link.url.replace(/code=.*/, "code=•••••")}</code>
            <p className="text-xs text-muted-foreground">Works once, until {formatTime(link.expiresAt)}.</p>
          </>
        )}
        {host?.tailscale.running ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" className="rounded-full" onClick={pair}>
              {link ? "New link" : "Pair a device"}
            </Button>
            {link && <Copy text={link.url} label="Copy pairing link" />}
          </div>
        ) : (
          host && <p className="text-sm text-muted-foreground">Start Tailscale on this PC to pair a device.</p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {host && <TailscaleHttps host={host} onChange={httpsChanged} />}
      </div>
    </Card>
  );
}

function PairedDevices() {
  const devicesVersion = useStore((s) => s.devicesVersion);
  const devices = useLoad(() => api.get<Device[]>("/api/devices"), [devicesVersion]);
  const list = devices.data ?? [];
  return (
    <section aria-label="Paired devices">
      <h3 className="mb-2 font-semibold">Paired devices</h3>
      <div className="flex flex-col divide-y rounded-2xl border">
        {list.length === 0 && <p className="px-4 py-2.5 text-sm text-muted-foreground">No devices yet.</p>}
        {list.map((d) => (
          <div key={d.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="flex items-center gap-2">
                <b className="truncate">{d.label}</b>
                {d.current && <Badge variant="secondary">This device</Badge>}
              </span>
              <span className="text-xs text-muted-foreground">
                Paired {formatTime(d.createdAt)} · last seen {formatTime(d.lastSeenAt)}
              </span>
            </div>
            <Button variant="secondary" size="sm" className="rounded-full" aria-label={`Remove ${d.label}`} onClick={() => api.del(`/api/devices/${d.id}`).then(devices.reload)}>
              Remove
            </Button>
          </div>
        ))}
      </div>
    </section>
  );
}

export function ThisPcSettings() {
  const hostLoad = useLoad(() => api.get<HostInfo>("/api/host"), []);
  const host = hostLoad.data;
  const reload = hostLoad.reload;
  const ts = host?.tailscale;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Card>
        <div className="flex items-center justify-between gap-3">
          <div className="host-line flex items-center gap-3">
            <Led on={!!ts?.running} />
            <div className="flex flex-col">
              <b>{host?.hostname ?? "…"}</b>
              <span className="text-sm text-muted-foreground">
                {ts?.running ? `Tailscale · ${ts.dnsName ?? ts.ip}` : "Tailscale not running: only this PC can connect"}
              </span>
            </div>
          </div>
          {host && <Badge variant="secondary">v{host.version}</Badge>}
        </div>
        {ts && ts.peers.length > 0 && (
          <div className="host-peers mt-3 flex flex-wrap gap-1.5">
            {ts.peers.map((p) => (
              <span key={p.ip} className="flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-xs">
                <Led on={p.online} /> {p.name} <small className="text-muted-foreground">{p.os}</small>
              </span>
            ))}
          </div>
        )}
      </Card>

      <PairDevice host={host} onChange={reload} />
      <PairedDevices />

      <section>
        <h3 className="mb-1 font-semibold">Where bots work</h3>
        <p className="text-sm text-muted-foreground">
          Desks live in <code className="font-mono">{host?.workRoot}</code>. <code className="font-mono">{host?.workRoot}/shared</code> is visible to every bot
          and holds your uploads.
        </p>
      </section>
    </div>
  );
}

type CliSource = "claude" | "codex";
type Inherited = { scannedAt: number; servers: { name: string; status: string; kind?: Connector["kind"]; source: CliSource }[] };
type PluginSource = "all" | "fabs" | CliSource;
type PluginRow = { id: string; name: string; logo?: string; type?: string; custom: boolean; source: "fabs" | CliSource; status: string; connector?: Connector };

const PLUGIN_READY: Record<string, string> = { connected: "Connected", enabled: "Enabled", added: "Added" };
const PLUGIN_STATUS: Record<string, string> = { "needs-auth": "Needs sign-in", failed: "Failed", pending: "Starting", disabled: "Off" };
const PLUGIN_TYPE: Record<Connector["kind"], string> = { http: "Web", stdio: "Local" };
const CLI_NAME: Record<CliSource, string> = { claude: "Claude", codex: "Codex" };
const SIGN_IN_STATES = new Set<ConnectorAccess["auth"]>(["needed", "failed", "expired", "signed-in"]);
const AUTH_TEXT: Partial<Record<ConnectorAccess["auth"], string>> = {
  unknown: "Checking…",
  needed: "Needs sign-in",
  expired: "Sign-in expired",
  failed: "Sign-in failed",
  error: "Can't connect",
};

export const NEEDS_SIGN_IN = new Set<ConnectorAccess["auth"]>(["needed", "expired", "failed"]);

type SignInFlow = { connector: Connector; steps?: NewConnector; before: number | null; url?: string; pasteBack?: boolean; error?: string };

function useSignIn() {
  const [flow, setFlow] = useState<SignInFlow | null>(null);
  const latest = useRef(0);
  const stop = () => ++latest.current;
  useGone(stop);
  const begin = async (connector: Connector, access?: ConnectorAccess, steps?: NewConnector) => {
    const mine = stop();
    const started: SignInFlow = { connector, steps, before: access?.signedInAt ?? null };
    setFlow(started);
    try {
      const { url, pasteBack } = await api.post<{ url: string; pasteBack: boolean }>(`/api/connectors/${connector.id}/sign-in`);
      if (mine !== latest.current) return;
      setFlow({ ...started, url, pasteBack });
      if (!pasteBack) window.open(url, "_blank", "noreferrer");
    } catch (e) {
      if (mine === latest.current) setFlow({ ...started, error: (e as Error).message });
    }
  };
  const end = () => {
    stop();
    setFlow(null);
  };
  return { flow, begin, end };
}

type AccountFlow = {
  status?: ConnectorStatus;
  botId?: string;
  onReady(c: Connector): Promise<unknown>;
  onClose(): void;
  onDialogClosed?(event: Event): void;
};

export function useAccountFlow({ status, botId, onReady, onClose, onDialogClosed }: AccountFlow) {
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<NewConnector | null>(null);
  const signIn = useSignIn();
  const unfinished = useRef<string | null>(null);
  const gone = useGone(() => unfinished.current && dropDraft(unfinished.current));
  const accessOf = (id: string) => status?.access.find((a) => a.connectorId === id);

  const finish = async (c: Connector) => {
    await onReady(c);
    unfinished.current = null;
    if (!gone.current) onClose();
  };

  const finishSignIn = async (c: Connector, name = c.name) => {
    setBusy(true);
    try {
      if (name !== c.name) await api.patch(`/api/connectors/${c.id}/draft`, { name });
      await finish({ ...c, name });
    } catch (e) {
      if (!gone.current) toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const proceed = async (account: Connector | Promise<Connector>, steps?: NewConnector) => {
    setBusy(true);
    try {
      const c = await account;
      if (gone.current) return dropDraft(c.id);
      unfinished.current = c.id;
      const fresh = await api.post<ConnectorStatus>(`/api/connectors/${c.id}/check`, { botId });
      if (gone.current) return;
      const access = fresh.access.find((a) => a.connectorId === c.id);
      if (access && NEEDS_SIGN_IN.has(access.auth)) return void signIn.begin(c, access, steps);
      if (access?.auth === "error") throw new Error(access.problem || `Can't reach ${c.name}.`);
      await finish(c);
    } catch (e) {
      if (gone.current) return;
      if (unfinished.current) dropDraft(unfinished.current);
      unfinished.current = null;
      if (steps) setForm(steps);
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const add = (account: NewConnector, typed = !account.oneClick) => {
    const draft = { ...account, draft: true };
    if (typed) setForm(draft);
    else void proceed(api.post<Connector>("/api/connectors", draft));
  };

  const connector = signIn.flow?.connector;
  const saved = status?.connectors ?? [];
  const clash = !!connector && !saved.some((c) => c.id === connector.id) && nameTaken(connector.name, saved);
  const saveForm = (c: Connector, steps?: NewConnector) => {
    setForm(null);
    void proceed(c, steps);
  };
  const retry = ({ connector, steps }: SignInFlow) => {
    if (!steps) return signIn.begin(connector, accessOf(connector.id));
    signIn.end();
    unfinished.current = null;
    dropDraft(connector.id);
    setForm(steps);
  };
  const dialog = form?.googleScopes ? (
    <GoogleGuide account={form} status={status} onDone={onClose} onClosed={onDialogClosed} onSaved={saveForm} />
  ) : form ? (
    <ConnectorForm initial={form} callbackUrl={status?.callbackUrl ?? ""} onDone={onClose} onClosed={onDialogClosed} onSaved={saveForm} />
  ) : signIn.flow && connector ? (
    <SignInDialog
      flow={signIn.flow}
      access={accessOf(connector.id)}
      busy={busy}
      rename={clash && !busy && <Rename connector={connector} others={saved} onSave={(name) => finishSignIn(connector, name)} onClose={onClose} />}
      onRetry={() => signIn.flow && retry(signIn.flow)}
      onClosed={onDialogClosed}
      onClose={() => {
        if (accessOf(connector.id)?.auth === "signed-in" && !clash && !busy) void finishSignIn(connector);
        else onClose();
      }}
    />
  ) : null;

  return { busy, dialog, add, proceed };
}

function ConnectPlugin({ preset, status, onClose }: { preset: ConnectorPreset; status?: ConnectorStatus; onClose(): void }) {
  const flow = useAccountFlow({ status, onReady: (c) => api.post(`/api/connectors/${c.id}/draft`), onClose });
  return flow.dialog ?? <ConnectIntro name={preset.name} logo={pluginLogo(preset.preset)} who="Fabs Bot" busy={flow.busy} onContinue={() => flow.add(preset)} onClose={onClose} />;
}

export function AddAccount({ app, status, children, ...flowProps }: AccountFlow & { app: Connector; status: ConnectorStatus; children?: ReactNode }) {
  const labelRef = useRef<HTMLInputElement>(null);
  const flow = useAccountFlow({
    status,
    ...flowProps,
    onDialogClosed: (e) => {
      e.preventDefault();
      labelRef.current?.focus();
    },
  });
  const add = (label: string) => {
    const { account, typed } = accountOf(app, status.access.find((a) => a.connectorId === app.id), label);
    flow.add(account, typed);
  };
  return (
    <>
      <AccountLabel inputRef={labelRef} app={app} connectors={status.connectors} busy={flow.busy || !!flow.dialog} onConnect={add} onClose={flowProps.onClose}>
        {children}
      </AccountLabel>
      {flow.dialog}
    </>
  );
}

export function PluginsSettings() {
  const connectorsVersion = useStore((s) => s.connectorsVersion);
  const bots = useStore((s) => s.bots);
  const app = useStore((s) => s.settings?.app);
  const plugins = useLoad(() => api.get<ConnectorStatus>("/api/connectors/status"), [connectorsVersion]);
  const connectors = plugins.data?.connectors ?? [];
  const status = plugins.error ? undefined : plugins.data;
  const providers = useLoad(() => api.get<ProviderInfo[]>("/api/providers"), []).data ?? [];
  const signIn = useSignIn();
  const presets = useLoad(() => api.get<ConnectorPreset[]>("/api/connectors/presets"), []).data ?? [];
  const firstScan = useLoad(() => api.get<Inherited>("/api/connectors/inherited"), []);
  const [rescanned, setRescanned] = useState<Inherited | null>(null);
  const [rescanning, setRescanning] = useState(false);
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<PluginSource>("all");
  const [form, setForm] = useState<NewConnector | null>(null);
  const [connecting, setConnecting] = useState<ConnectorPreset | null>(null);
  const inherited = rescanned ?? firstScan.data;
  const scanning = rescanning || (!inherited && !firstScan.error);
  const rescan = async () => {
    plugins.reload();
    setRescanning(true);
    try {
      setRescanned(await api.get<Inherited>("/api/connectors/inherited?refresh"));
    } finally {
      setRescanning(false);
    }
  };

  const rows: PluginRow[] = [
    ...(inherited?.servers ?? []).map((s) => ({
      id: `${s.source}:${s.name}`,
      name: s.name.replace(/^claude\.ai /, ""),
      logo: pluginLogo(s.name),
      type: s.kind && PLUGIN_TYPE[s.kind],
      custom: false,
      source: s.source,
      status: s.status,
    })),
    ...connectors.map((c) => ({
      id: c.id,
      name: c.name,
      logo: pluginLogo(c.preset),
      type: PLUGIN_TYPE[c.kind],
      custom: c.preset === "custom",
      source: "fabs" as const,
      status: "added",
      connector: c,
    })),
  ];
  const words = query.trim().toLowerCase();
  const shown = rows.filter((r) => (source === "all" || source === r.source) && r.name.toLowerCase().includes(words));
  const custom = presets.find((p) => p.preset === "custom");
  const accessOf = (id: string) => status?.access.find((a) => a.connectorId === id);
  const lastAccessOf = (id?: string) => plugins.data?.access.find((a) => a.connectorId === id);
  const applyChange = (id: string, saved?: Connector) => {
    plugins.update((d) => ({
      ...d,
      connectors: [...d.connectors.filter((c) => c.id !== id), ...(saved ? [saved] : [])].sort((a, b) => a.createdAt - b.createdAt),
      access: d.access.filter((a) => a.connectorId !== id),
      checks: d.checks.map((c) => (c.connectorId === id ? { ...c, state: "checking" } : c)),
    }));
    plugins.reload();
  };
  const beginSignIn = (c: Connector) => signIn.begin(c, accessOf(c.id));
  const rename = async (c: Connector, name: string) => {
    try {
      applyChange(c.id, await api.post<Connector>("/api/connectors", { ...c, name }));
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const revoke = async (c: Connector) => {
    const { confirmed } = await api.del<{ confirmed: boolean }>(`/api/connectors/${c.id}/sign-in`);
    if (confirmed) toast.success(`Signed out of ${c.name}. Its bots lost access.`);
    else toast.warning(`Removed the sign-in from Fabs Bot. ${c.name} didn't confirm it revoked access, so you can also remove Fabs Bot in its own settings.`);
  };
  const access = (status?.checks ?? []).flatMap((check) => {
    const bot = bots.find((b) => b.id === check.botId);
    const connector = connectors.find((c) => c.id === check.connectorId);
    return bot && connector ? [{ check, bot, connector }] : [];
  });

  const accounts = connectors.filter((c) => appKey(c) === app);
  const leaveApp = () => closeAndFocus(() => openSettingsSection("plugins"), "settings-section-title");
  const stateOf = (c: Connector) => {
    const access = accessOf(c.id);
    if (!access) return <span className="text-muted-foreground">Checking…</span>;
    if (c.kind === "http") return <AccessStatus name={c.name} access={access} onSignIn={() => beginSignIn(c)} />;
    return <Check className="size-4" aria-label="Added" />;
  };
  const menuOf = (c: Connector) => (
    <PluginRowMenu
      connector={c}
      access={accessOf(c.id)}
      disabled={!lastAccessOf(c.id)}
      onEdit={(c) => setForm({ ...c, blurb: "", secretKeys: [] })}
      onRemove={async (c) => {
        await api.del(`/api/connectors/${c.id}`);
        applyChange(c.id);
        if (accounts.length === 1) leaveApp();
      }}
      onSignIn={beginSignIn}
      onRevoke={revoke}
      onAccounts={accounts.length > 0 ? undefined : () => openAppAccounts(appKey(c))}
    />
  );
  const formSaved = (c: Connector) => {
    setForm(null);
    applyChange(c.id, c);
    if (accounts.length === 1 && appKey(c) !== app) leaveApp();
  };
  const dialogs = (
    <>
      {form &&
        (lastAccessOf(form.id)?.google ? (
          <GoogleGuide
            account={form}
            status={plugins.data}
            onDone={() => setForm(null)}
            onSaved={(c, steps) => {
              formSaved(c);
              void signIn.begin(c, accessOf(c.id), steps);
            }}
          />
        ) : (
          <ConnectorForm initial={form} access={lastAccessOf(form.id)} callbackUrl={plugins.data?.callbackUrl ?? ""} onDone={() => setForm(null)} onSaved={formSaved} />
        ))}
      {connecting && <ConnectPlugin preset={connecting} status={status} onClose={() => setConnecting(null)} />}
      {signIn.flow && (
        <SignInDialog
          flow={signIn.flow}
          access={accessOf(signIn.flow.connector.id)}
          onRetry={() => {
            const { connector, steps } = signIn.flow!;
            if (!steps) return void beginSignIn(connector);
            signIn.end();
            setForm(steps);
          }}
          onClose={signIn.end}
        />
      )}
    </>
  );

  if (app && !plugins.data && !plugins.error) return <p className="text-sm text-muted-foreground">Checking…</p>;
  if (accounts.length > 0)
    return (
      <>
        <AppPage
          accounts={accounts}
          connectors={connectors}
          accessOf={lastAccessOf}
          stateOf={stateOf}
          menuOf={menuOf}
          onBack={leaveApp}
          addRow={(app, close) => (
            <AddAccount app={app} status={plugins.data!} onReady={(c) => api.post(`/api/connectors/${c.id}/draft`)} onClose={close}>
              <Button type="button" variant="ghost" onClick={close}>
                Cancel
              </Button>
            </AddAccount>
          )}
          onRename={rename}
        />
        {dialogs}
      </>
    );

  return (
    <div className="flex flex-col gap-6">
      {plugins.error && (
        <Alert>
          <AlertDescription className="flex items-center justify-between gap-3">
            Couldn't load the plugins added in Fabs Bot.
            <Button size="sm" variant="outline" onClick={plugins.reload}>
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      )}
      <AppsSection
        presets={presets}
        rows={rows}
        loading={!status}
        checks={access.map((a) => a.check)}
        accessOf={accessOf}
        onConnect={(p) => (p.oneClick || p.googleScopes ? setConnecting(p) : setForm(p))}
        onSignIn={beginSignIn}
      />

      <section aria-labelledby="servers-title" className="flex flex-col gap-4">
        <div>
          <h3 id="servers-title" className="font-medium">
            MCP servers
          </h3>
          <p className="text-sm text-muted-foreground">Every server a bot can use: the apps above, your own servers, and the ones already set up in each CLI.</p>
        </div>
        <div className="flex items-center gap-2">
          <InputGroup className="min-w-0 flex-1 sm:max-w-xs">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput value={query} placeholder="Search plugins" aria-label="Search plugins" onChange={(e) => setQuery(e.target.value)} />
          </InputGroup>
          <div className="ml-auto flex gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label="Filter plugins" title="Filter plugins">
                  <ListFilter />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuRadioGroup value={source} onValueChange={(v) => setSource(v as PluginSource)}>
                  <DropdownMenuRadioItem value="all">All plugins</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="fabs">Added in Fabs Bot</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="claude">From Claude</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="codex">From Codex</DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            {custom && (
              <Button onClick={() => setForm(custom)}>
                <Plus /> Add server
              </Button>
            )}
          </div>
        </div>

        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Plugin</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="w-10">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="whitespace-normal">
                  <div className="flex items-center gap-3">
                    <PluginIcon logo={r.logo} />
                    <div className="flex min-w-0 flex-col">
                      <span className="font-medium wrap-anywhere">{r.name}</span>
                      {r.connector && accessOf(r.connector.id)?.problem && (
                        <span className="text-xs text-muted-foreground wrap-anywhere">{accessOf(r.connector.id)!.problem}</span>
                      )}
                    </div>
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2 text-muted-foreground">
                    {r.type}
                    {r.custom && <Badge variant="outline">Custom</Badge>}
                    {r.source !== "fabs" && <Badge variant="outline">{CLI_NAME[r.source]}</Badge>}
                  </div>
                </TableCell>
                <TableCell className="whitespace-normal">
                  {r.connector ? (
                    stateOf(r.connector)
                  ) : PLUGIN_READY[r.status] ? (
                    <Check className="size-4" aria-label={PLUGIN_READY[r.status]} />
                  ) : (
                    <span className="text-muted-foreground">{PLUGIN_STATUS[r.status] ?? r.status}</span>
                  )}
                </TableCell>
                <TableCell>{r.connector && menuOf(r.connector)}</TableCell>
              </TableRow>
            ))}
            {shown.length === 0 && (
              <TableRow>
                <TableCell colSpan={4} className="py-8 text-center text-muted-foreground">
                  {rows.length > 0 ? "No plugins match." : status ? "No plugins yet." : "Checking…"}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>

        <div className="flex flex-col gap-1.5 text-sm text-muted-foreground">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Badge variant="outline">Claude</Badge>
            <Badge variant="outline">Codex</Badge> Already set up in each CLI, used automatically by bots on that CLI ·
            <Button variant="link" className="h-auto p-0 text-muted-foreground" onClick={rescan} disabled={scanning}>
              {scanning ? "Scanning…" : "Rescan"}
            </Button>
            {inherited && !scanning && <span>scanned {formatTime(inherited.scannedAt)}</span>}
          </p>
          <p>Turn plugins on in each bot's settings.</p>
          <p>
            Sign-ins for plugins added in Fabs Bot are held by Fabs Bot on this PC and shared by every bot they're turned on for, on any provider. Claude and Codex rows
            are signed in inside that CLI.
          </p>
        </div>
      </section>

      {access.length > 0 && (
        <section aria-labelledby="bot-access-title" className="flex flex-col gap-2">
          <div>
            <h3 id="bot-access-title" className="font-medium">
              Bot access
            </h3>
            <p className="text-sm text-muted-foreground">Each bot is checked through its own CLI, so one bot's access never counts for another.</p>
          </div>
          <Table aria-label="Bot access">
            <TableHeader>
              <TableRow>
                <TableHead>Bot</TableHead>
                <TableHead>Plugin</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-10">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {access.map(({ check, bot, connector }) => {
                const provider = providers.find((p) => p.id === bot.provider);
                return (
                  <TableRow key={`${check.botId}:${check.connectorId}`}>
                    <TableCell className="whitespace-normal">
                      <div className="flex items-center gap-2">
                        <BotAvatar shape={bot.shape} color={bot.color} size={28} className="flex-none" />
                        <div className="flex min-w-0 flex-col">
                          <span className="font-medium wrap-anywhere">{bot.name}</span>
                          {provider && <span className="text-xs text-muted-foreground">{providerName(provider)}</span>}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-normal wrap-anywhere">{connector.name}</TableCell>
                    <TableCell className="whitespace-normal">
                      <CheckStatus check={check} usesPlugins={!!provider?.supportsTools} />
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Check ${bot.name} with ${connector.name}`}
                        title={`Check ${bot.name} with ${connector.name}`}
                        disabled={check.state === "checking" || check.state === "unsupported" || (check.state === "auth" && !check.checkedAt)}
                        onClick={() => api.post(`/api/connectors/${connector.id}/check`, { botId: bot.id }).catch((e: Error) => toast.error(e.message))}
                      >
                        <RefreshCw className={cn(check.state === "checking" && "animate-spin")} />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </section>
      )}
      {dialogs}
    </div>
  );
}

function AccessStatus({ name, access, onSignIn }: { name: string; access: ConnectorAccess; onSignIn(): void }) {
  if (access.auth === "signed-in")
    return (
      <span className="flex items-center gap-1.5 sm:whitespace-nowrap">
        <Check className="size-4 flex-none" aria-hidden /> Signed in
      </span>
    );
  if (access.auth === "none" || access.auth === "static")
    return access.problem ? <span className="text-muted-foreground sm:whitespace-nowrap">Can't connect</span> : <Check className="size-4" aria-label="Added" />;
  const action = access.auth === "expired" ? "Reconnect" : access.auth === "needed" || access.auth === "failed" ? "Sign in" : null;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="text-muted-foreground sm:whitespace-nowrap">{AUTH_TEXT[access.auth]}</span>
      {action && (
        <Button size="xs" variant="outline" aria-label={`${action} to ${name}`} onClick={onSignIn}>
          {action}
        </Button>
      )}
    </div>
  );
}

function CheckStatus({ check, usesPlugins }: { check: ConnectorCheck; usesPlugins: boolean }) {
  const tools = check.tools.length;
  switch (check.state) {
    case "ready":
      return (
        <span className="flex flex-col">
          <span className="flex items-center gap-1.5">
            <Check className="size-4 flex-none" aria-hidden /> Ready, {tools} {tools === 1 ? "tool" : "tools"}
          </span>
          {check.checkedAt && <span className="text-xs text-muted-foreground">checked {formatTime(check.checkedAt)}</span>}
        </span>
      );
    case "auth":
      return (
        <span className="flex flex-col">
          <span>Authentication required</span>
          <span className="text-xs text-muted-foreground">
            {check.checkedAt ? "The server refused this bot's sign-in. Reconnect the plugin above." : "Sign in to the plugin above."}
          </span>
        </span>
      );
    case "failed":
      return (
        <span className="flex flex-col">
          <span>Can't connect</span>
          {check.detail && <span className="text-xs text-muted-foreground wrap-anywhere">{check.detail}</span>}
        </span>
      );
    case "checking":
      return (
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <LoaderCircle className="size-4 flex-none animate-spin" aria-hidden /> Checking…
        </span>
      );
    case "unsupported":
      return <span className="text-muted-foreground">{usesPlugins ? "Fabs Bot can't check this CLI's plugins yet" : "This bot's CLI can't use plugins"}</span>;
    default:
      return <span className="text-muted-foreground">Not checked yet</span>;
  }
}

function SignInDialog({
  flow,
  access,
  busy,
  rename,
  onRetry,
  onClose,
  onClosed,
}: {
  flow: SignInFlow;
  access?: ConnectorAccess;
  busy?: boolean;
  rename?: ReactNode;
  onRetry(): void;
  onClose(): void;
  onClosed?(event: Event): void;
}) {
  const [address, setAddress] = useState("");
  const [finishing, setFinishing] = useState(false);
  const [finishError, setFinishError] = useState("");
  const name = flow.connector.name;
  const done = access?.auth === "signed-in" && access.signedInAt !== flow.before;
  const failed = flow.error || (flow.url ? (access?.signInProblem ?? "") : "");
  const problem = failed || finishError;
  const retry = () => {
    setAddress("");
    setFinishError("");
    onRetry();
  };
  const finish = async () => {
    setFinishing(true);
    setFinishError("");
    try {
      await api.post(`/api/connectors/${flow.connector.id}/sign-in/finish`, { address });
    } catch (e) {
      setFinishError((e as Error).message);
    } finally {
      setFinishing(false);
    }
  };

  return (
    <Modal title={`Sign in to ${name}`} onClose={onClose} onCloseAutoFocus={onClosed}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">
          Fabs Bot holds this sign-in on this PC and shares it with every bot that has {name} turned on, on any provider.
        </p>
        {done ? (
          <>
            <p role="status" className="flex items-center gap-2 font-medium">
              <Check className="size-4 flex-none" aria-hidden /> Signed in to {name}.
            </p>
            {rename || (
              <div className="flex justify-end">
                <Button className="rounded-full px-6" disabled={busy} onClick={onClose}>
                  Done
                </Button>
              </div>
            )}
          </>
        ) : (
          <>
            {problem && (
              <Alert variant="destructive">
                <AlertDescription>{problem}</AlertDescription>
              </Alert>
            )}
            {flow.url && !failed ? (
              <Button asChild className="rounded-full">
                <a href={flow.url} target="_blank" rel="noreferrer">
                  <ExternalLink /> Open sign-in page
                </a>
              </Button>
            ) : failed ? (
              <Button className="rounded-full" onClick={retry}>
                <RefreshCw /> Try again
              </Button>
            ) : (
              <Button className="rounded-full" disabled>
                <LoaderCircle className="animate-spin" /> Preparing sign-in…
              </Button>
            )}
            {flow.url && flow.pasteBack && !failed && (
              <div className="flex flex-col gap-2">
                <p className="text-sm">After you approve, your browser lands on a page that won't load. Copy that page's address and paste it here.</p>
                <Input aria-label="Address after approving" placeholder="http://127.0.0.1:…" value={address} onChange={(e) => setAddress(e.target.value)} />
                <div className="flex justify-end">
                  <Button className="rounded-full px-6" disabled={!address.trim() || finishing} onClick={finish}>
                    Finish sign-in
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  {location.protocol === "https:" || access?.clientId
                    ? `${name} can only send you back to the PC that runs Fabs Bot, so this last step is by hand.`
                    : "Turn on Tailscale HTTPS in This PC, and most services finish the sign-in on their own."}
                </p>
              </div>
            )}
            {flow.url && !flow.pasteBack && !problem && (
              <p role="status" className="text-sm text-muted-foreground">
                Waiting for you to approve in the new tab…
              </p>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

function PluginRowMenu({
  connector,
  access,
  disabled,
  onEdit,
  onRemove,
  onSignIn,
  onRevoke,
  onAccounts,
}: {
  connector: Connector;
  access?: ConnectorAccess;
  disabled: boolean;
  onEdit(c: Connector): void;
  onRemove(c: Connector): void;
  onSignIn(c: Connector): void;
  onRevoke(c: Connector): void;
  onAccounts?(): void;
}) {
  const auth = access?.auth;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" disabled={disabled} aria-label={`${connector.name} options`} title={`${connector.name} options`}>
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {auth && SIGN_IN_STATES.has(auth) && (
          <DropdownMenuItem onSelect={() => onSignIn(connector)}>
            <LogIn /> {auth === "signed-in" || auth === "expired" ? "Reconnect" : "Sign in"}
          </DropdownMenuItem>
        )}
        {auth === "signed-in" && (
          <DropdownMenuItem onSelect={() => onRevoke(connector)}>
            <Unplug /> Revoke access
          </DropdownMenuItem>
        )}
        {onAccounts && (
          <DropdownMenuItem onSelect={onAccounts}>
            <Users /> Accounts
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => onEdit(connector)}>
          <Pencil /> Edit
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={() => onRemove(connector)}>
          <Trash2 /> Remove
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type ValueRow = { name: string; value: string };
const toRows = (values: Record<string, string>): ValueRow[] => Object.entries(values).map(([name, value]) => ({ name, value }));
const rowNames = (rows: ValueRow[]) => rows.map((r) => r.name.trim()).filter(Boolean);
const fromRows = (rows: ValueRow[]) => Object.fromEntries(rows.filter((r) => r.name.trim()).map((r) => [r.name.trim(), r.value.trim()]));

function ValueRows({
  label,
  noun,
  hint,
  rows,
  saved,
  caseless = false,
  onChange,
}: {
  label: string;
  noun: string;
  hint: string;
  rows: ValueRow[];
  saved: Set<string>;
  caseless?: boolean;
  onChange(rows: ValueRow[]): void;
}) {
  const edit = (i: number, patch: Partial<ValueRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1.5 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">
          {label} <span className="font-normal text-muted-foreground">· {hint}</span>
        </span>
        <Button variant="outline" size="sm" className="rounded-full" onClick={() => onChange([...rows, { name: "", value: "" }])}>
          <Plus /> Add {noun}
        </Button>
      </div>
      {rows.map((r, i) => (
        <div key={i} className="flex items-center gap-2">
          <Input
            aria-label={`${label} ${i + 1} name`}
            placeholder="Name"
            className="w-1/2 font-mono sm:w-2/5"
            spellCheck={false}
            value={r.name}
            onChange={(e) => edit(i, { name: e.target.value })}
          />
          <Input
            aria-label={`${label} ${i + 1} value`}
            placeholder={saved.has(caseless ? r.name.trim().toLowerCase() : r.name.trim()) ? "Saved" : "value"}
            className="min-w-0 flex-1 font-mono"
            spellCheck={false}
            value={r.value}
            onChange={(e) => edit(i, { value: e.target.value })}
          />
          <Button variant="ghost" size="icon-sm" aria-label={`Remove ${r.name.trim() || `${noun} ${i + 1}`}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}>
            <Trash2 />
          </Button>
        </div>
      ))}
    </div>
  );
}

function FormField({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm font-medium">
      <span>
        {label} {hint && <span className="font-normal text-muted-foreground">· {hint}</span>}
      </span>
      {children}
    </label>
  );
}

function ConnectorForm({
  initial,
  access,
  callbackUrl,
  onDone,
  onSaved,
  onClosed,
}: {
  initial: NewConnector;
  access?: ConnectorAccess;
  callbackUrl: string;
  onDone(): void;
  onClosed?(event: Event): void;
  onSaved?(c: Connector): void;
}) {
  const [c, setC] = useState(initial);
  const [clientId, setClientId] = useState(access?.clientId ?? "");
  const [clientSecret, setClientSecret] = useState("");
  const [env, setEnv] = useState(toRows(initial.env));
  const [headers, setHeaders] = useState(toRows(initial.headers));
  const [args, setArgs] = useState(initial.args.join(" "));
  const [saving, setSaving] = useState(false);
  const moved = !!initial.id && !sameDestination(initial, c);
  const savedEnv = new Set(initial.id && !moved ? Object.keys(initial.env) : []);
  const savedHeaders = new Set(initial.id && !moved ? Object.keys(initial.headers).map((k) => k.toLowerCase()) : []);
  const leftBehind = moved && Object.keys(initial.kind === "http" ? initial.headers : initial.env).length > 0;
  const duplicate = c.kind === "http" ? duplicateName(rowNames(headers), true) : duplicateName(rowNames(env));
  return (
    <Modal title={initial.id ? `Edit ${initial.name}` : `Add ${initial.name}`} onClose={onDone} onCloseAutoFocus={onClosed}>
      <div className="flex flex-col gap-4">
        {initial.blurb && <p className="text-sm text-muted-foreground">{initial.blurb}</p>}
        <FormField label="Name">
          <Input value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} />
        </FormField>
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
          {(
            [
              ["stdio", "Command"],
              ["http", "HTTP URL"],
            ] as const
          ).map(([kind, text]) => (
            <button key={kind} className={cn("rounded-lg px-3 py-1.5 text-sm", c.kind === kind && "bg-background font-medium shadow-sm")} onClick={() => setC({ ...c, kind })}>
              {text}
            </button>
          ))}
        </div>
        {c.kind === "stdio" ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Command">
                <Input value={c.command} onChange={(e) => setC({ ...c, command: e.target.value })} placeholder="npx" />
              </FormField>
              <FormField label="Arguments">
                <Input value={args} onChange={(e) => setArgs(e.target.value)} placeholder="-y @scope/server" />
              </FormField>
            </div>
            <ValueRows label="Environment" noun="variable" hint="stored on this PC only" rows={env} saved={savedEnv} onChange={setEnv} />
            {leftBehind && <p className="text-xs text-muted-foreground">{c.kind !== initial.kind ? "Saved values aren't carried over when switching plugin type." : "Saved values aren't passed to a new command. Type them again."}</p>}
          </>
        ) : (
          <>
            <FormField label="URL">
              <Input value={c.url} onChange={(e) => setC({ ...c, url: e.target.value })} placeholder="https://…/mcp" />
            </FormField>
            <ValueRows label="Headers" noun="header" hint="servers you sign in to need no Authorization header" rows={headers} saved={savedHeaders} caseless onChange={setHeaders} />
            {leftBehind && <p className="text-xs text-muted-foreground">{c.kind !== initial.kind ? "Saved values aren't carried over when switching plugin type." : "Saved values aren't sent to a new host. Type them again."}</p>}
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="OAuth client ID" hint="optional">
                <Input value={clientId} onChange={(e) => setClientId(e.target.value)} />
              </FormField>
              <FormField label="Client secret" hint="optional">
                <Input type="password" value={clientSecret} placeholder={access?.hasClientSecret ? "Saved" : ""} onChange={(e) => setClientSecret(e.target.value)} />
              </FormField>
            </div>
            <p className="text-xs text-muted-foreground">
              Only for services that can't register Fabs Bot on their own. Give the app you create there the redirect address{" "}
              {(clientId === access?.clientId && access.redirectUri) || callbackUrl || "shown here"}.
            </p>
          </>
        )}
        {duplicate && (
          <Alert variant="destructive">
            <AlertDescription>{duplicate} is listed twice. Remove one before saving.</AlertDescription>
          </Alert>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <Button
            className="rounded-full px-6"
            disabled={!!duplicate || saving}
            onClick={async () => {
              setSaving(true);
              try {
                const saved = await api.post<Connector>("/api/connectors", {
                  ...c,
                  args: args.split(/\s+/).filter(Boolean),
                  env: fromRows(env),
                  headers: fromRows(headers),
                  ...(c.kind === "http" && { oauthClientId: clientId, ...(clientSecret && { oauthClientSecret: clientSecret }) }),
                });
                if (onSaved) onSaved(saved);
                else onDone();
              } catch (e) {
                toast.error((e as Error).message);
              } finally {
                setSaving(false);
              }
            }}
          >
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
}

type Preview = { kind: "image" | "text" | "md" | "other"; content: string };

async function loadPreview(url: string, name: string): Promise<Preview> {
  const blob = await (await fetch(url, { credentials: "same-origin" })).blob();
  const type = blob.type;
  if (type.startsWith("image/")) return { kind: "image", content: url };
  if (/\.(md|markdown)$/i.test(name)) return { kind: "md", content: await blob.text() };
  if (type.startsWith("text/") || /json|xml|javascript|yaml|toml/.test(type) || blob.size < 512 * 1024) {
    const text = await blob.text();
    return text.includes("�") ? { kind: "other", content: "" } : { kind: "text", content: text };
  }
  return { kind: "other", content: "" };
}

export function FileViewer({ url, name }: { url: string; name: string }) {
  const state = useLoad(() => loadPreview(url, name), [url, name]).data;

  return (
    <Modal wide title={name}>
      <div className="max-h-[60dvh] overflow-auto rounded-2xl bg-muted/50 p-4" role="document" aria-label={`Preview of ${name}`}>
        {!state && (
          <span className="typing text-muted-foreground">
            <i />
            <i />
            <i />
          </span>
        )}
        {state?.kind === "image" && <img src={state.content} alt={name} className="mx-auto max-w-full rounded-lg" />}
        {state?.kind === "md" && (
          <article className="bubble leading-relaxed">
            <Markdown remarkPlugins={[remarkGfm, remarkBreaks]}>{state.content}</Markdown>
          </article>
        )}
        {state?.kind === "text" && <pre className="font-mono text-xs whitespace-pre-wrap">{state.content}</pre>}
        {state?.kind === "other" && <p className="text-muted-foreground">No preview for this file type.</p>}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" className="rounded-full" asChild>
          <a href={url + (url.includes("?") ? "&" : "?") + "download"} download={name}>
            Download
          </a>
        </Button>
        <Button variant="secondary" className="rounded-full" asChild>
          <a href={url} target="_blank" rel="noreferrer">
            <ExternalLink /> Open
          </a>
        </Button>
      </div>
    </Modal>
  );
}
