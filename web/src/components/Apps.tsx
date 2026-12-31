import { Check } from "lucide-react";
import type { Connector, ConnectorAccess, ConnectorCheck } from "../../../shared/types";
import type { ConnectorPreset } from "../../../shared/templates";
import { PluginIcon, pluginLogo } from "./PluginIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

const TAGLINES: Record<string, string> = {
  gmail: "Search, read and draft email",
  gdrive: "Find and read your files",
  gcal: "Check and schedule events",
  notion: "Pages, databases and notes",
  linear: "Issues, projects and cycles",
  vercel: "Projects and deployments",
  sentry: "Errors and alerts",
  github: "Repos, issues and pull requests",
  playwright: "Browse the web on this PC",
};

const ORDER = ["gmail", "gdrive", "gcal", "notion", "linear", "vercel", "sentry", "github", "playwright"];

const ALIASES: Record<string, string[]> = {
  gmail: ["gmail"],
  gdrive: ["gdrive", "googledrive"],
  gcal: ["gcal", "googlecalendar"],
  notion: ["notion"],
  linear: ["linear", "linearserver"],
  vercel: ["vercel"],
  sentry: ["sentry"],
  github: ["github"],
  playwright: ["playwright"],
};

export type AppRow = { name: string; source: "fabs" | "claude" | "codex"; status: string; connector?: Connector };

const CLI_NAME = { claude: "Claude", codex: "Codex" } as const;
const INHERITED_TEXT: Record<string, string> = { enabled: "Enabled", "needs-auth": "Needs sign-in", failed: "Failed", pending: "Starting", disabled: "Off" };
const SIGN_IN: Partial<Record<ConnectorAccess["auth"], { text: string; action: string }>> = {
  needed: { text: "Needs sign-in", action: "Sign in" },
  failed: { text: "Sign-in failed", action: "Sign in" },
  expired: { text: "Sign-in expired", action: "Reconnect" },
};

type Props = {
  presets: ConnectorPreset[];
  rows: AppRow[];
  loading: boolean;
  checks: ConnectorCheck[];
  accessOf(id: string): ConnectorAccess | undefined;
  onConnect(preset: ConnectorPreset): void;
  onSignIn(connector: Connector): void;
};

export function AppsSection({ presets, rows, loading, checks, accessOf, onConnect, onSignIn }: Props) {
  const apps = presets
    .filter((p) => p.preset !== "custom")
    .sort((a, b) => rank(a.preset) - rank(b.preset));
  if (apps.length === 0) return null;
  return (
    <section aria-labelledby="apps-title" className="flex flex-col gap-3">
      <div>
        <h3 id="apps-title" className="font-medium">
          Apps
        </h3>
        <p className="text-sm text-muted-foreground">Connect an app once here, then turn it on in each bot's settings.</p>
      </div>
      <ul aria-label="Apps" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {apps.map((p) => {
          const row = rows.find((r) => r.connector?.preset === p.preset && accessOf(r.connector.id)?.auth === "signed-in") ?? appRow(p.preset, rows);
          const id = row?.connector?.id;
          return (
            <li key={p.preset}>
              <Card role="group" aria-label={`App ${p.name}`} className="h-full flex-row items-center gap-3 rounded-2xl p-4 shadow-none">
                <PluginIcon logo={pluginLogo(p.preset)} className="size-12 rounded-xl [&>img]:size-7" />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="font-medium wrap-anywhere">{p.name}</span>
                  <span className="text-sm text-muted-foreground">{TAGLINES[p.preset] ?? p.blurb}</span>
                  <AppState
                    name={p.name}
                    row={row}
                    loading={loading}
                    access={id ? accessOf(id) : undefined}
                    ready={checks.some((c) => c.connectorId === id && c.state === "ready")}
                    onConnect={() => onConnect(p)}
                    onSignIn={onSignIn}
                  />
                </div>
              </Card>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const rank = (preset: string) => (ORDER.includes(preset) ? ORDER.indexOf(preset) : ORDER.length);

const serverKey = (name: string) => name.toLowerCase().replace(/[\s._-]/g, "");

export const appRow = (preset: string, rows: AppRow[]) =>
  rows.find((r) => r.connector?.preset === preset) ?? rows.find((r) => r.source !== "fabs" && !!ALIASES[preset]?.includes(serverKey(r.name)));

function AppState({ name, row, loading, access, ready, onConnect, onSignIn }: { name: string; row?: AppRow; loading: boolean; access?: ConnectorAccess; ready: boolean; onConnect(): void; onSignIn(c: Connector): void }) {
  if (!row && loading) return <span className="mt-1.5 text-sm text-muted-foreground">Checking…</span>;
  if (!row)
    return (
      <Button size="sm" className="mt-1.5 self-start rounded-full" aria-label={`Connect ${name}`} onClick={onConnect}>
        Connect
      </Button>
    );

  if (row.source !== "fabs")
    return (
      <span className="mt-1.5 flex flex-wrap items-center gap-2 text-sm">
        {row.status === "connected" ? <Connected /> : <span className="text-muted-foreground">{INHERITED_TEXT[row.status] ?? row.status}</span>}
        <Badge variant="outline">{CLI_NAME[row.source]}</Badge>
      </span>
    );

  if (!access || access.auth === "unknown") return <span className="mt-1.5 text-sm text-muted-foreground">Checking…</span>;
  const signIn = SIGN_IN[access.auth];
  if (signIn && row.connector)
    return (
      <span className="mt-1.5 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">{signIn.text}</span>
        <Button size="xs" variant="outline" aria-label={`${signIn.action} to ${name}`} onClick={() => onSignIn(row.connector!)}>
          {signIn.action}
        </Button>
      </span>
    );
  if (!ready && (access.auth === "error" || access.problem)) return <span className="mt-1.5 text-sm text-muted-foreground">Can't connect</span>;
  if (access.auth !== "signed-in" && !ready) return <span className="mt-1.5 text-sm text-muted-foreground">Added</span>;
  return (
    <span className="mt-1.5 text-sm">
      <Connected />
    </span>
  );
}

const Connected = () => (
  <span role="status" className="inline-flex items-center gap-1.5 font-medium">
    <Check className="size-4" aria-hidden /> Connected
  </span>
);
