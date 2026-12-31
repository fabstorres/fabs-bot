import { useState, type ReactNode } from "react";
import { Plus, RefreshCw, Trash2 } from "lucide-react";
import { ENV_NAME, type ProviderId, type ProviderInfo, type ProviderSettings, type ProviderSignIn } from "../../../shared/types";
import { api, formatTime } from "../api";
import { useLoad } from "../hooks";
import { useStore } from "../store";
import { ModelPicker } from "./ModelPicker";
import { ProviderIcon } from "./ProviderIcon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

type Patch = Partial<ProviderSettings>;
type TextSetting = "displayName" | "binaryPath" | "launchArgs";
type EnvRow = { name: string; value: string };

export const providerName = (p: ProviderInfo) => p.settings.displayName || p.label;

export function whyUnavailable(p: ProviderInfo) {
  if (!p.installed) return p.settings.binaryPath ? "Binary not found" : "Not installed";
  return p.signIn && p.signIn.state !== "signed-in" ? "Not signed in" : "";
}

const newest = (checks: (ProviderInfo | undefined)[]) => checks.reduce((a, b) => (b && (!a || b.checkedAt >= a.checkedAt) ? b : a));

function providerStatus(p: ProviderInfo) {
  if (!p.settings.enabled) return "Off";
  return whyUnavailable(p) || (p.supportsTools ? "Ready · full team tools" : "Ready · chat + workspace");
}

export function ProvidersSettings() {
  const providersVersion = useStore((s) => s.providersVersion);
  const saved = useLoad(() => api.get<ProviderInfo[]>("/api/providers"), [providersVersion]);
  const checked = useLoad(() => api.get<ProviderInfo[]>("/api/providers?refresh"), []);
  const [latest, setLatest] = useState<Partial<Record<ProviderId, ProviderInfo>>>({});
  const [selectedId, setSelectedId] = useState<ProviderId>("claude");
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const known = checked.data ?? saved.data;
  const checking = refreshing || (!checked.data && !checked.error);
  const list = (known ?? []).map((p) => newest([p, saved.data?.find((s) => s.id === p.id), latest[p.id]])!);
  const selected = list.find((p) => p.id === selectedId);
  const checkedAt = Math.max(0, ...list.map((p) => p.checkedAt));
  const remember = (fresh: ProviderInfo[]) => setLatest((l) => ({ ...l, ...Object.fromEntries(fresh.map((p) => [p.id, p])) }));
  const save = (id: ProviderId, patch: Patch) => api.put<ProviderInfo>(`/api/providers/${id}`, patch).then((p) => remember([p]));
  const refresh = () => {
    setRefreshing(true);
    api
      .get<ProviderInfo[]>("/api/providers?refresh")
      .then(remember, () => {})
      .finally(() => setRefreshing(false));
  };
  const toggle = (id: ProviderId, enabled: boolean) => {
    setError("");
    save(id, { enabled }).catch((e: Error) => setError(e.message));
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <p className="max-w-3xl text-sm text-muted-foreground">
          The agents bots run on this PC. CLIs use your existing logins. Settings here are passed on each run. Fabs Bot never edits the CLIs' own configs.
        </p>
        <Button variant="ghost" size="sm" className="flex-none rounded-full text-muted-foreground" onClick={refresh} disabled={checking}>
          <RefreshCw className={cn(checking && "animate-spin")} />
          <span className="sr-only">Refresh</span>
          {checking ? "Checking…" : checkedAt ? `Checked ${formatTime(checkedAt)}` : "Check"}
        </Button>
      </div>
      <AutoContinue />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {checked.error && !known && (
        <p role="alert" className="text-sm text-destructive">
          {checked.error}
        </p>
      )}
      {!known && !checked.error && <p className="text-sm text-muted-foreground">Checking the agent CLIs on this PC…</p>}
      {known && (
        <div className="overflow-hidden rounded-2xl border @xl:grid @xl:grid-cols-[17rem_minmax(0,1fr)]">
          <div role="group" aria-label="Agent CLIs" className="divide-y border-b bg-muted/30 @xl:border-r @xl:border-b-0">
            {list.map((p) => (
              <ProviderRow key={p.id} provider={p} selected={p.id === selectedId} onSelect={() => setSelectedId(p.id)} onToggle={(on) => toggle(p.id, on)} />
            ))}
          </div>
          {selected && <ProviderDetail key={selected.id} provider={selected} onSave={(patch) => save(selected.id, patch)} onChange={(p) => remember([p])} />}
        </div>
      )}
    </div>
  );
}

function AutoContinue() {
  const setting = useLoad(() => api.get<{ enabled: boolean }>("/api/auto-continue"), []);
  const toggle = (enabled: boolean) => {
    setting.update(() => ({ enabled }));
    api.put<{ enabled: boolean }>("/api/auto-continue", { enabled }).then(
      (saved) => setting.update(() => saved),
      () => setting.update(() => ({ enabled: !enabled })),
    );
  };
  return (
    <div className="flex items-center justify-between gap-4 rounded-2xl border p-4">
      <div className="flex flex-col gap-1">
        <Label htmlFor="auto-continue">Continue after usage limits</Label>
        <span id="auto-continue-note" className="max-w-3xl text-sm text-muted-foreground">
          When a bot reaches its usage limit, it goes on by itself once the limit resets, in every chat. Off by default, because that uses up part of the new limit right away. This works for Claude Code and Codex bots. Bots on other CLIs stop with an error as before.
        </span>
      </div>
      <Switch id="auto-continue" aria-describedby="auto-continue-note" checked={!!setting.data?.enabled} disabled={!setting.data} onCheckedChange={toggle} />
    </div>
  );
}

function ProviderRow({
  provider: p,
  selected,
  onSelect,
  onToggle,
}: {
  provider: ProviderInfo;
  selected: boolean;
  onSelect(): void;
  onToggle(enabled: boolean): void;
}) {
  const name = providerName(p);
  return (
    <div className={cn("flex items-center gap-3 px-4 py-3 transition-colors", selected ? "bg-foreground/[0.06]" : "hover:bg-muted/60")}>
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        className={cn(
          "flex min-w-0 flex-1 items-start gap-3 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring",
          !p.settings.enabled && !selected && "opacity-60",
        )}
      >
        <ProviderIcon id={p.id} />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="max-w-full flex-none truncate text-sm font-medium">{name}</span>
            {p.version && <code className="min-w-0 truncate font-mono text-xs text-muted-foreground">v{p.version}</code>}
          </span>
          <span className="block text-xs text-muted-foreground">{providerStatus(p)}</span>
        </span>
      </button>
      <Switch checked={p.settings.enabled} onCheckedChange={onToggle} aria-label={`Enable ${name}`} />
    </div>
  );
}

function Row({ title, htmlFor, description, children }: { title: string; htmlFor?: string; description?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 px-4 py-3 @xl:flex-row @xl:items-center @xl:justify-between @xl:gap-6">
      <div className="min-w-0 flex-1">
        <Label htmlFor={htmlFor}>{title}</Label>
        {description && <div className="mt-1.5 text-xs text-muted-foreground">{description}</div>}
      </div>
      {children && <div className="flex @xl:w-64 @xl:flex-none @xl:justify-end @3xl:w-96">{children}</div>}
    </div>
  );
}

function Heading({ children }: { children: ReactNode }) {
  return <h4 className="border-b px-4 pt-6 pb-2 font-semibold">{children}</h4>;
}

function SignInRow({ provider: p, account, onChange }: { provider: ProviderInfo; account: ProviderSignIn; onChange(p: ProviderInfo): void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = `/api/providers/${p.id}/sign-in`;
  const send = (request: Promise<ProviderInfo>) => {
    setBusy(true);
    setError("");
    request.then(onChange, (e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  const status = {
    "signed-out": "Not signed in.",
    waiting: "Finish signing in on the sign-in page. This page updates by itself.",
    "signed-in": `Signed in${account.account ? ` as ${account.account}` : ""}.${account.expiresAt ? ` Lasts until ${new Date(account.expiresAt).toLocaleDateString()}.` : ""}`,
  }[account.state];
  const problem = error || account.problem;
  return (
    <Row
      title="Account"
      description={
        <>
          <p role="status">{status}</p>
          {p.note && <p className="mt-1">{p.note}</p>}
          {problem && (
            <p role="alert" className="mt-1 text-destructive">
              {problem}
            </p>
          )}
        </>
      }
    >
      {account.state === "signed-out" && (
        <Button size="sm" className="rounded-full" disabled={busy} onClick={() => send(api.post<ProviderInfo>(path))}>
          Sign in
        </Button>
      )}
      {account.state === "waiting" && (
        <span className="flex gap-2">
          <Button size="sm" variant="ghost" className="rounded-full" disabled={busy} onClick={() => send(api.del<ProviderInfo>(path))}>
            Cancel
          </Button>
          <Button size="sm" className="rounded-full" asChild>
            <a href={account.url} target="_blank" rel="noreferrer">
              Open sign-in page
            </a>
          </Button>
        </span>
      )}
      {account.state === "signed-in" && (
        <Button size="sm" variant="outline" className="rounded-full" disabled={busy} onClick={() => send(api.del<ProviderInfo>(path))}>
          Sign out
        </Button>
      )}
    </Row>
  );
}

function ProviderDetail({ provider: p, onSave, onChange }: { provider: ProviderInfo; onSave(patch: Patch): Promise<void>; onChange(p: ProviderInfo): void }) {
  const name = providerName(p);
  const [draft, setDraft] = useState<Partial<Record<TextSetting, string>>>({});
  const [error, setError] = useState("");
  const commit = (patch: Patch) => {
    setError("");
    return onSave(patch).then(
      () => true,
      (e: Error) => (setError(e.message), false),
    );
  };
  const field = (key: TextSetting) => ({
    id: `provider-${key}`,
    value: draft[key] ?? p.settings[key],
    onChange: (e: { target: { value: string } }) => setDraft({ ...draft, [key]: e.target.value }),
    onBlur: () => {
      const value = draft[key]?.trim();
      const clearIfUnchanged = () => setDraft((d) => (d[key]?.trim() === value ? { ...d, [key]: undefined } : d));
      if (value === undefined) return;
      if (value === p.settings[key]) return clearIfUnchanged();
      commit({ [key]: value }).then((ok) => ok && clearIfUnchanged());
    },
  });
  const status = p.installed ? (
    <>
      Found at <code className="font-mono break-all">{p.path}</code> · {p.supportsTools ? "full team tools" : "chat + workspace"}
    </>
  ) : p.settings.binaryPath ? (
    <>
      Nothing runnable at <code className="font-mono break-all">{p.settings.binaryPath}</code>.
    </>
  ) : (
    <>
      <code className="font-mono">{p.bin}</code> isn't on this PC's PATH. Install it, or set its binary path below.
    </>
  );

  return (
    <section aria-label={`${name} settings`} className="@container min-w-0 wrap-break-word">
      <header className="flex items-center gap-3 border-b px-4 py-3">
        <ProviderIcon id={p.id} />
        <h3 className="min-w-0 flex-1 truncate text-lg font-semibold">{name}</h3>
        {p.version && <code className="font-mono text-xs text-muted-foreground">v{p.version}</code>}
      </header>
      {error && (
        <p role="alert" className="border-b px-4 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="divide-y">
        {p.signIn ? (
          <SignInRow provider={p} account={p.signIn} onChange={onChange} />
        ) : (
          <Row
            title="Status"
            description={
              <>
                <p>{status}</p>
                {p.note && <p className="mt-1">{p.note}</p>}
              </>
            }
          />
        )}
        <Row title="Display name" htmlFor="provider-displayName">
          <Input {...field("displayName")} placeholder={p.label} />
        </Row>
      </div>
      {!p.signIn && (
        <>
          <Heading>Runtime</Heading>
          <div className="divide-y">
            <Row title="Binary path" htmlFor="provider-binaryPath" description={`Path to the ${p.label} binary bots run. Leave empty to use ${p.bin} from PATH.`}>
              <Input {...field("binaryPath")} placeholder={p.bin} className="font-mono" spellCheck={false} />
            </Row>
            <Row title="Launch arguments" htmlFor="provider-launchArgs" description="Extra arguments added to every run, before Fabs Bot's own flags.">
              <Input {...field("launchArgs")} className="font-mono" spellCheck={false} />
            </Row>
          </div>
        </>
      )}
      <Heading>Environment</Heading>
      <EnvVariables env={p.settings.env} onSave={(env) => commit({ env })} />
      <Heading>Models</Heading>
      <Row title="Default model" htmlFor="provider-defaultModel" description={`New ${name} bots start on this model. Change it per bot in its settings.`}>
        <ModelPicker
          id="provider-defaultModel"
          label="Default model"
          models={p.models}
          value={p.settings.defaultModel}
          required={p.requiresModel}
          onChange={(defaultModel) => commit({ defaultModel })}
        />
      </Row>
    </section>
  );
}

const toEnv = (rows: EnvRow[]) => Object.fromEntries(rows.filter((r) => r.name.trim()).map((r) => [r.name.trim(), r.value]));
const invalidName = (rows: EnvRow[]) => rows.map((r) => r.name.trim()).find((name) => name && !ENV_NAME.test(name));

function EnvVariables({ env, onSave }: { env: Record<string, string>; onSave(env: Record<string, string>): void }) {
  const [rows, setRows] = useState<EnvRow[]>(() => Object.entries(env).map(([name, value]) => ({ name, value })));
  const invalid = invalidName(rows);
  const commit = (next: EnvRow[]) => {
    if (invalidName(next) === undefined && JSON.stringify(toEnv(next)) !== JSON.stringify(env)) onSave(toEnv(next));
  };
  const edit = (i: number, patch: Partial<EnvRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const remove = (i: number) => {
    const next = rows.filter((_, j) => j !== i);
    setRows(next);
    commit(next);
  };
  return (
    <div role="group" aria-label="Environment variables">
      <Row title="Variables" description="API keys, base URLs, and other settings this CLI reads from its environment. Stored on this PC only.">
        <Button variant="outline" size="sm" className="rounded-full" onClick={() => setRows([...rows, { name: "", value: "" }])}>
          <Plus /> Add variable
        </Button>
      </Row>
      {rows.map((r, i) => (
        <div key={i} className="flex items-center gap-2 px-4 pb-3">
          <Input
            aria-label={`Variable ${i + 1} name`}
            placeholder="NAME"
            className="w-2/5 font-mono"
            spellCheck={false}
            value={r.name}
            onChange={(e) => edit(i, { name: e.target.value })}
            onBlur={() => commit(rows)}
          />
          <Input
            aria-label={`Variable ${i + 1} value`}
            placeholder="value"
            className="flex-1 font-mono"
            spellCheck={false}
            value={r.value}
            onChange={(e) => edit(i, { value: e.target.value })}
            onBlur={() => commit(rows)}
          />
          <Button variant="ghost" size="icon-sm" aria-label={`Remove ${r.name.trim() || `variable ${i + 1}`}`} onClick={() => remove(i)}>
            <Trash2 />
          </Button>
        </div>
      ))}
      {invalid && (
        <p role="alert" className="px-4 pb-3 text-xs text-destructive">
          "{invalid}" isn't a valid variable name. Use letters, digits and _, and don't start with a digit.
        </p>
      )}
    </div>
  );
}
