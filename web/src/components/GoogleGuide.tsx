import { useRef, useState, type ReactNode } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import type { Connector, ConnectorAccess, ConnectorStatus } from "../../../shared/types";
import { api } from "../api";
import type { NewConnector } from "./AppAccounts";
import { copyToClipboard } from "./CodeBlock";
import { Modal } from "./Modal";
import { PluginIcon, pluginLogo } from "./PluginIcon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";

const SETUP_PAGE = "https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=web&isAgent=true";
const THIS_PC = new Set(["127.0.0.1", "localhost"]);

function Step({ n, title, children }: { n: number; title: string; children?: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span aria-hidden className="flex size-6 flex-none items-center justify-center rounded-full bg-muted text-xs font-medium">
        {n}
      </span>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2 pt-0.5">
        <p className="font-medium">{title}</p>
        {children}
      </div>
    </li>
  );
}

function CopyAddress({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <InputGroup>
      <InputGroupInput aria-label="Redirect address" className="font-mono text-xs" readOnly value={address} onFocus={(e) => e.target.select()} />
      <InputGroupAddon align="inline-end">
        <InputGroupButton onClick={async () => setCopied(await copyToClipboard(address))}>
          {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy"}
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  );
}

export function GoogleGuide({
  account,
  status,
  onDone,
  onSaved,
  onClosed,
}: {
  account: NewConnector;
  status?: ConnectorStatus;
  onDone(): void;
  onSaved(c: Connector, filled: NewConnector): void;
  onClosed?(event: Event): void;
}) {
  const accessOf = (id?: string): ConnectorAccess | undefined => status?.access.find((a) => a.connectorId === id);
  const access = accessOf(account.id);
  const setupLink = useRef<HTMLAnchorElement>(null);
  const [clientId, setClientId] = useState(account.oauthClientId ?? access?.clientId ?? "");
  const [clientSecret, setClientSecret] = useState(account.oauthClientSecret ?? "");
  const [saving, setSaving] = useState(false);
  const address = access?.redirectUri || status?.callbackUrl || "";
  const byHand = address.startsWith("http://127.0.0.1") && !THIS_PC.has(location.hostname);
  const ready = !!clientId.trim() && (!!clientSecret.trim() || !!access?.hasClientSecret);
  const withKey = (status?.connectors ?? []).filter((c) => accessOf(c.id)?.google && accessOf(c.id)?.clientId);
  const madeKeys = account.id ? [] : [...new Map(withKey.map((c) => [accessOf(c.id)?.clientId, c])).values()];

  const save = async (filled: NewConnector, oauthClientFrom?: string) => {
    setSaving(true);
    try {
      onSaved(await api.post<Connector>("/api/connectors", { ...filled, oauthClientFrom }), filled);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={`Set up ${account.name}`} initialFocus={setupLink} onClose={onDone} onCloseAutoFocus={onClosed}>
      <form
        className="flex flex-col gap-5 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          void save({ ...account, oauthClientId: clientId, oauthClientSecret: clientSecret });
        }}
      >
        <p className="text-muted-foreground">Google wants you to make your own key for Fabs Bot. You do this once, and the same key works for Gmail, Google Calendar and Google Drive.</p>
        {madeKeys.length > 0 && (
          <div role="group" aria-label="Use a key you already made" className="flex flex-col items-start gap-2 rounded-2xl border p-4">
            <p className="font-medium">You already made a key</p>
            <p className="text-muted-foreground">Use it again if this is the same Google account. Then you can skip the steps.</p>
            <div className="flex flex-wrap gap-2">
              {madeKeys.map((c) => (
                <Button key={c.id} type="button" variant="outline" className="h-auto rounded-full whitespace-normal" disabled={saving} onClick={() => save(account, c.id)}>
                  <PluginIcon logo={pluginLogo(c.preset)} className="size-5 border-0 [&>img]:size-4" /> Use the key from {c.name}
                </Button>
              ))}
            </div>
          </div>
        )}
        {byHand && (
          <div role="note" className="flex flex-col gap-2 rounded-2xl border p-4">
            <p className="font-medium">Before you start</p>
            <p className="text-muted-foreground">
              You're not on the PC that runs Fabs Bot. Turn on Tailscale HTTPS in Settings → This PC, then open Fabs Bot at its https address and come back here. You can also go on now, but then you
              finish the sign-in by hand. Fabs Bot shows you how.
            </p>
          </div>
        )}
        <ol className="flex flex-col gap-5">
          <Step n={1} title="Open Google's setup page">
            <p className="text-muted-foreground">Sign in there with the Google account your bots should use. For a work or school account, its admin may have to allow this first.</p>
            <Button asChild variant="outline" className="rounded-full">
              <a ref={setupLink} href={SETUP_PAGE} target="_blank" rel="noreferrer">
                <ExternalLink /> Open setup page
              </a>
            </Button>
          </Step>
          <Step n={2} title="Create a new project">
            <p className="text-muted-foreground">Under "Select Project", choose "Create a new project". Any name works.</p>
          </Step>
          <Step n={3} title="Tell Google where to send you back">
            <p className="text-muted-foreground">Type any name. Then, under "Authorized redirect URIs", click "Add URI" and paste this address:</p>
            <CopyAddress address={address} />
          </Step>
          <Step n={4} title={'Agree to the policy and click "Continue"'}>
            <p className="text-muted-foreground">Keep "Use this client for an AI-powered agent" turned on.</p>
          </Step>
          <Step n={5} title="Paste the two codes Google shows you">
            <p className="text-muted-foreground">Google shows the secret only once, so copy it before you close the page.</p>
            <div className="mt-1 flex w-full flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="google-client-id">Client ID</Label>
                <Input id="google-client-id" autoComplete="off" spellCheck={false} placeholder="1234-abcd.apps.googleusercontent.com" value={clientId} onChange={(e) => setClientId(e.target.value)} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="google-client-secret">Client secret</Label>
                <Input
                  id="google-client-secret"
                  type="password"
                  autoComplete="off"
                  placeholder={access?.hasClientSecret ? "Saved" : ""}
                  value={clientSecret}
                  onChange={(e) => setClientSecret(e.target.value)}
                />
              </div>
            </div>
          </Step>
        </ol>
        <div className="flex flex-col gap-2 rounded-2xl bg-muted/50 p-4 text-muted-foreground">
          <p>Next, Google asks what your bots may do. If you leave a box empty, bots can't do that part.</p>
          <p>Only the Google account from step 1 can sign in with this key.</p>
          <p>Did you pick an older project that Google lists as "Testing"? Then you have to sign in again every 7 days. A new project doesn't have this limit.</p>
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" className="rounded-full px-6" disabled={!ready || saving}>
            {account.id ? "Save" : "Continue"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
