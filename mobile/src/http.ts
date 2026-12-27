import Constants from "expo-constants";
import { fetch, type FetchRequestInit } from "expo/fetch";
import { Platform } from "react-native";

const USER_AGENT = `FabsBotApp/${Constants.expoConfig?.version ?? "0"} (iPhone; iOS ${Platform.Version})`;
const TIMEOUT_MS = 10_000;

export type RequestOptions = Omit<FetchRequestInit, "headers"> & { headers?: Record<string, string> };

export class TooLarge extends Error {}

type FetchResponse = Awaited<ReturnType<typeof fetch>>;
type Reply<T> = { status: number; ok: boolean; body: T };

function parse(text: string) {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

async function send<T>(origin: string, path: string, init: RequestOptions, token: string | undefined, timeoutMs: number, read: (res: FetchResponse) => Promise<T>): Promise<Reply<T>> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${path} took longer than ${timeoutMs / 1000} seconds`)), timeoutMs);
  });
  const reply = async () => {
    const res = await fetch(`${origin}${path}`, {
      ...init,
      redirect: "manual",
      credentials: "omit",
      signal: controller.signal,
      headers: { "User-Agent": USER_AGENT, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers },
    });
    return { status: res.status, ok: res.ok, body: await read(res) };
  };
  try {
    return await Promise.race([reply(), deadline]);
  } catch (e) {
    controller.abort();
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export const request = (origin: string, path: string, init: RequestOptions = {}, token?: string, timeoutMs = TIMEOUT_MS) =>
  send(origin, path, init, token, timeoutMs, async (res) => parse(await res.text()));

export const download = (origin: string, path: string, token: string, timeoutMs: number, maxBytes: number) =>
  send(origin, path, {}, token, timeoutMs, async (res) => {
    if (res.ok && Number(res.headers.get("content-length") ?? Infinity) > maxBytes) throw new TooLarge();
    return res.bytes();
  });
