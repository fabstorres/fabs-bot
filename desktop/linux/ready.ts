import { homedir } from "node:os";
import { join } from "node:path";

const host = process.env.FABS_HOST || "127.0.0.1";
export const port = Number(process.env.FABS_PORT ?? 4800);
const localServer = `http://${host.includes(":") ? `[${host}]` : host}:${port}`;
const workRoot = process.env.FABS_WORK_ROOT ?? join(homedir(), "FabsBot");

export async function ready(server = localServer) {
  try {
    const response = await fetch(`${server}/api/host`, { signal: AbortSignal.timeout(1000) });
    const answer = await response.json();
    return answer?.workRoot === workRoot || answer?.error === "unpaired";
  } catch {
    return false;
  }
}
