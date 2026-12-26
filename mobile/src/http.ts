import Constants from "expo-constants";
import { fetch, type FetchRequestInit } from "expo/fetch";
import { Platform } from "react-native";

const USER_AGENT = `FabsBotApp/${Constants.expoConfig?.version ?? "0"} (iPhone; iOS ${Platform.Version})`;
const TIMEOUT_MS = 10_000;

type RequestOptions = Omit<FetchRequestInit, "headers"> & { headers?: Record<string, string> };

type Reply = { status: number; ok: boolean; body: unknown };

function parse(text: string) {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export async function request(origin: string, path: string, init: RequestOptions = {}, token?: string): Promise<Reply> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`${path} took longer than ${TIMEOUT_MS / 1000} seconds`));
    }, TIMEOUT_MS);
  });
  const reply = async () => {
    const res = await fetch(`${origin}${path}`, {
      ...init,
      redirect: "manual",
      credentials: "omit",
      signal: controller.signal,
      headers: { "User-Agent": USER_AGENT, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers },
    });
    return { status: res.status, ok: res.ok, body: parse(await res.text()) };
  };
  try {
    return await Promise.race([reply(), deadline]);
  } finally {
    clearTimeout(timer);
  }
}
