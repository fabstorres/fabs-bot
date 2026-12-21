import { homedir } from "node:os";
import { join } from "node:path";

export type Settings = Record<string, string | undefined>;

export const portIn = (settings: Settings) => Number(settings.FABS_PORT ?? 4800);

export async function ready(settings: Settings = process.env, host = settings.FABS_HOST || "127.0.0.1") {
  const server = `http://${host.includes(":") ? `[${host}]` : host}:${portIn(settings)}`;
  const workRoot = settings.FABS_WORK_ROOT ?? join(homedir(), "FabsBot");
  try {
    const response = await fetch(`${server}/api/host`, { signal: AbortSignal.timeout(1000) });
    const answer = await response.json();
    return response.status === 200 ? answer.workRoot === workRoot : response.status === 401 && answer.error === "unpaired";
  } catch {
    return false;
  }
}
