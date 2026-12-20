/**
 * Pair a phone or laptop with a Fabs Bot server that has no screen of its own.
 *
 * Asks the server running on this PC for a one-time pairing link, the same one
 * Settings → This PC → Pair a device makes, and prints it with a QR code.
 * Only a request from this PC's loopback may make one, so run it on the server.
 *
 *   bun run pair            # link + QR code
 *   bun run pair --link     # link only, for copying into the desktop app's Add a PC
 */
import QRCode from "qrcode";
import type { PairingLink } from "../shared/types";

const port = Number(process.env.FABS_PORT ?? 4800);
const linkOnly = process.argv.includes("--link");

async function main() {
  let res: Response;
  try {
    res = await fetch(`http://127.0.0.1:${port}/api/pairing-links`, { method: "POST", signal: AbortSignal.timeout(10_000) });
  } catch {
    return fail(`Fabs Bot isn't answering on 127.0.0.1:${port}. Start it first (\`bun run start\`, or \`bun run service install\` to keep it running).`);
  }
  const body = (await res.json().catch(() => ({}))) as Partial<PairingLink> & { error?: string };
  if (res.status === 401) return fail("The server refused: run this on the PC that runs Fabs Bot.");
  if (!res.ok || !body.url || !body.expiresAt) return fail(body.error ?? `The server answered ${res.status}.`);

  const until = new Date(body.expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (linkOnly) {
    console.log(body.url);
    return;
  }
  console.log(await QRCode.toString(body.url, { type: "terminal", small: true }));
  console.log("Scan with a phone on your tailnet, or open this link on a laptop.");
  console.log("In the desktop app: PC menu → Manage PCs… → Add a PC, and paste it.\n");
  console.log(`  ${body.url}\n`);
  console.log(`Works once, until ${until}. Run \`bun run pair\` again for a new one.`);
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

await main();
