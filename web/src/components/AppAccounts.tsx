import { useState, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { ChevronLeft, Pencil, Plus } from "lucide-react";
import { nameTaken } from "../../../shared/connectors";
import { CONNECTOR_PRESETS, type ConnectorPreset } from "../../../shared/templates";
import type { Connector, ConnectorAccess } from "../../../shared/types";
import { PluginIcon, pluginLogo } from "./PluginIcon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type NewConnector = ConnectorPreset & { id?: string; draft?: boolean; oauthClientId?: string; oauthClientSecret?: string };

const SIGNS_IN = new Set<ConnectorAccess["auth"]>(["signed-in", "needed", "expired", "failed"]);
const blank = (values: Record<string, string>) => Object.fromEntries(Object.keys(values).map((name) => [name, ""]));
const without = (headers: Record<string, string>, names: string[]) =>
  Object.fromEntries(Object.entries(headers).filter(([name]) => !names.some((n) => n.toLowerCase() === name.toLowerCase())));

const presetOf = (app: Pick<Connector, "preset">) => CONNECTOR_PRESETS.find((p) => p.preset === app.preset && p.preset !== "custom");

export const appName = (app: Pick<Connector, "preset" | "name">) => presetOf(app)?.name ?? (app.name.replace(/\s*\([^()]*\)$/, "") || app.name);
const accountName = (app: Connector, label: string) => `${appName(app)} (${label.trim()})`;

export function accountOf(app: Connector, access: ConnectorAccess | undefined, label = "") {
  const preset = presetOf(app);
  if ((preset?.oneClick || preset?.googleScopes) && app.kind !== preset.kind) return { account: { ...preset, name: accountName(app, label) }, typed: !preset.oneClick, possible: true };
  const signsIn = !!access && SIGNS_IN.has(access.auth);
  const presetHeaders = (!signsIn && preset?.headers) || {};
  const account: NewConnector = {
    name: accountName(app, label),
    preset: app.preset,
    kind: app.kind,
    command: app.command,
    args: app.args,
    url: app.url,
    env: { ...blank(app.env), ...(!signsIn && preset?.env) },
    headers: { ...without(blank(app.headers), Object.keys(presetHeaders)), ...presetHeaders },
    blurb: preset?.blurb ?? "",
    secretKeys: [],
    googleScopes: access?.google ? preset?.googleScopes : undefined,
  };
  const typed = !!account.googleScopes || !!access?.clientId || Object.keys(app.kind === "http" ? account.headers : account.env).length > 0;
  return { account, typed, possible: signsIn || typed };
}

export function closeAndFocus(close: () => void, id: string) {
  flushSync(close);
  document.getElementById(id)?.focus();
}

export function AccountLabel({
  inputRef,
  app,
  connectors,
  busy,
  children,
  onConnect,
  onClose,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  app: Connector;
  connectors: Connector[];
  busy: boolean;
  children?: ReactNode;
  onConnect(label: string): void;
  onClose(): void;
}) {
  const [label, setLabel] = useState("");
  const used = !busy && !!label.trim() && nameTaken(accountName(app, label), connectors);
  return (
    <form
      className="flex w-full flex-col gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        onConnect(label);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        onClose();
      }}
    >
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Input
          ref={inputRef}
          autoFocus
          aria-label="Account label"
          className="min-w-60 flex-1"
          placeholder="Label this account, like work or personal"
          maxLength={40}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
        <div className="flex gap-2">
          {children}
          <Button type="submit" className="rounded-full" disabled={busy || used || !label.trim()}>
            Connect
          </Button>
        </div>
      </div>
      {used && (
        <p role="alert" className="text-xs text-destructive">
          You already have an account with this label.
        </p>
      )}
    </form>
  );
}

const focusTitle = (el: HTMLElement | null) => el?.focus();

export function AppPage({
  accounts,
  connectors,
  accessOf,
  stateOf,
  menuOf,
  onBack,
  addRow,
  onRename,
}: {
  accounts: Connector[];
  connectors: Connector[];
  accessOf(id: string): ConnectorAccess | undefined;
  stateOf(c: Connector): ReactNode;
  menuOf(c: Connector): ReactNode;
  onBack(): void;
  addRow(app: Connector, close: () => void): ReactNode;
  onRename(c: Connector, name: string): void;
}) {
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const app = accounts[0]!;
  const source = accounts.find((c) => accountOf(c, accessOf(c.id)).possible);
  const stopAdding = () => closeAndFocus(() => setAdding(false), "add-account");
  const stopRenaming = (c: Connector) => closeAndFocus(() => setRenaming(null), `rename-${c.id}`);
  return (
    <section aria-labelledby="app-title" className="flex flex-col gap-6">
      <Button variant="ghost" size="sm" className="-ml-2 self-start text-muted-foreground" onClick={onBack}>
        <ChevronLeft /> All plugins
      </Button>
      <div className="flex items-center gap-4">
        <PluginIcon logo={pluginLogo(app.preset)} className="size-14 rounded-2xl [&>img]:size-8" />
        <h3 id="app-title" tabIndex={-1} ref={focusTitle} className="text-xl font-semibold outline-none wrap-anywhere">
          {appName(app)}
        </h3>
      </div>
      <div className="flex flex-col gap-2">
        <h4 className="text-sm text-muted-foreground">Accounts</h4>
        <ul aria-label="Accounts" className="divide-y rounded-2xl border">
          {accounts.map((c) => (
            <li key={c.id} className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
              {renaming === c.id ? (
                <Rename
                  connector={c}
                  others={connectors.filter((x) => x.id !== c.id)}
                  onClose={() => stopRenaming(c)}
                  onSave={(name) => {
                    stopRenaming(c);
                    if (name !== c.name) onRename(c, name);
                  }}
                />
              ) : (
                <>
                  <span className="flex min-w-0 flex-1 items-center gap-1">
                    <span className="font-medium wrap-anywhere">{c.name}</span>
                    <Button id={`rename-${c.id}`} variant="ghost" size="icon-xs" aria-label={`Rename ${c.name}`} title={`Rename ${c.name}`} onClick={() => setRenaming(c.id)}>
                      <Pencil />
                    </Button>
                  </span>
                  <span className="text-sm">{stateOf(c)}</span>
                  {menuOf(c)}
                  {accessOf(c.id)?.problem && <span className="w-full text-xs text-muted-foreground wrap-anywhere">{accessOf(c.id)!.problem}</span>}
                </>
              )}
            </li>
          ))}
          {source && (
            <li className={cn(adding ? "p-4" : "p-2")}>
              {adding ? (
                addRow(source, stopAdding)
              ) : (
                <Button id="add-account" variant="ghost" onClick={() => setAdding(true)}>
                  <Plus /> Add another account
                </Button>
              )}
            </li>
          )}
        </ul>
        <p className="text-sm text-muted-foreground">Turn each account on in a bot's settings. A bot sees the account's name on its tools.</p>
      </div>
    </section>
  );
}

export function Rename({ connector, others, onSave, onClose }: { connector: Connector; others: Connector[]; onSave(name: string): void; onClose(): void }) {
  const [name, setName] = useState(connector.name);
  const used = nameTaken(name, others);
  return (
    <form
      className="flex w-full flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(name.trim());
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        onClose();
      }}
    >
      <Input autoFocus aria-label="Account name" className="min-w-40 flex-1" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
      <Button type="button" variant="ghost" onClick={onClose}>
        Cancel
      </Button>
      <Button type="submit" className="rounded-full" disabled={!name.trim() || used}>
        Save
      </Button>
      {used && (
        <p role="alert" className="w-full text-xs text-destructive">
          Another plugin already has this name.
        </p>
      )}
    </form>
  );
}
