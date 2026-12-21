import QRCode from "qrcode";
import type { HostInfo, PairingLink } from "../../shared/types";
import { portIn, ready } from "./ready";

const port = portIn(process.env);

async function ask<T>(path: string, method = "GET"): Promise<T | null> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, signal: AbortSignal.timeout(10_000) });
    return response.ok ? ((await response.json()) as T) : null;
  } catch {
    return null;
  }
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function reachableFromOtherPcs({ tailscale, serve }: HostInfo) {
  if (!tailscale.running || !tailscale.ip) return false;
  if (serve.enabled && !serve.problem && tailscale.serveUrl) return true;
  return ready(process.env, tailscale.ip);
}

const host = await ask<HostInfo>("/api/host");
if (!host) fail(`Fabs Bot isn't running on this PC (port ${port}). Run it with --start-at-boot on, then try again.`);

const link = (await reachableFromOtherPcs(host)) ? await ask<PairingLink>("/api/pairing-links", "POST") : null;
if (!link) {
  fail(
    host.tailscale.running
      ? "Your other PCs can't reach Fabs Bot on this PC. If you set FABS_HOST, start Fabs Bot again without it. If you just turned on Tailscale, wait a minute and try again."
      : "Your other PCs can't reach this one, because Tailscale isn't running here. Turn it on, wait a minute and try again.",
  );
}

const minutes = Math.round((link.expiresAt - Date.now()) / 60_000);
console.log(await QRCode.toString(link.url, { type: "terminal", small: true }));
console.log(`Phone: scan the code.
Another PC: open Fabs Bot there, choose Manage PCs…, and paste this link under Add a PC.

  ${link.url}

The link works once and lasts ${minutes} minutes. The other device needs Tailscale too.`);
