import { currentPc, reconnect } from "./connection";
import { fileUrl } from "./files";
import { request, type RequestOptions } from "./http";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const UNREACHABLE = "Can't reach your PC. Check that Tailscale is on.";
const NOT_SENT = "Something went wrong on this iPhone.";

const isFetchFailure = (e: unknown) => e instanceof Error && e.message.startsWith("fetch failed");

export async function api<T>(path: string, { method = "GET", body, form, timeoutMs }: { method?: string; body?: unknown; form?: FormData; timeoutMs?: number } = {}): Promise<T> {
  const pc = currentPc();
  if (!pc) throw new ApiError(401, "This iPhone isn't connected to a PC.");
  const init: RequestOptions = form
    ? { method, body: form }
    : { method, body: body === undefined ? undefined : JSON.stringify(body), headers: body === undefined ? undefined : { "Content-Type": "application/json" } };
  const res = await request(pc.origin, path, init, pc.token, timeoutMs).catch((e: unknown) => {
    throw new ApiError(0, isFetchFailure(e) ? UNREACHABLE : NOT_SENT);
  });
  if (res.status === 401) void reconnect();
  const data: unknown = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error || `Your PC answered ${res.status}.`);
  return data as T;
}

export function fileSource(fileId: string) {
  const pc = currentPc();
  return pc ? { uri: fileUrl(pc.origin, fileId), headers: { Authorization: `Bearer ${pc.token}` } } : null;
}

export function formatSize(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export const isPicture = (name: string) => /\.(png|jpe?g|gif|webp|heic|heif|bmp)$/i.test(name);
