import { request } from "./http";

export type PairingLink = { origin: string; code: string };

export type PairingProblem = "not-fabs" | "outside-tailscale" | "expired" | "unreachable";

export const PROBLEMS: Record<PairingProblem, string> = {
  "not-fabs": "That code isn't from Fabs Bot. On your PC, open Settings, then This PC, and choose Pair a device.",
  "outside-tailscale": "That link points outside Tailscale. Use the pairing code Fabs Bot shows on your PC.",
  expired: "That code has expired or was already used. Make a new one on your PC and try again.",
  unreachable: "Can't reach your PC. Make sure Tailscale is on, on this iPhone and on the PC, and that Fabs Bot is running.",
};

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

export function isTailnetIpv4(host: string) {
  const parts = host.split(".").map(Number);
  return IPV4.test(host) && parts.every((p) => p <= 255) && parts[0] === 100 && parts[1]! >= 64 && parts[1]! <= 127;
}

const isIpLiteral = (host: string) => IPV4.test(host) || host.startsWith("[");

export function readPairingLink(text: string): PairingLink | PairingProblem {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return "not-fabs";
  }
  const code = url.searchParams.get("code");
  if (!["http:", "https:"].includes(url.protocol) || url.pathname !== "/pair" || !code) return "not-fabs";
  if (url.protocol === "http:" && isIpLiteral(url.hostname) && !isTailnetIpv4(url.hostname)) return "outside-tailscale";
  return { origin: url.origin, code };
}

export async function redeem({ origin, code }: PairingLink): Promise<{ token: string } | PairingProblem> {
  const res = await request(origin, "/pair", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) }).catch(() => null);
  if (!res) return "unreachable";
  if (res.status === 403) return "expired";
  const body = await res.json().catch(() => null);
  return res.ok && typeof body?.token === "string" ? { token: body.token } : "not-fabs";
}
