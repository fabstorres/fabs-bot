import Constants from "expo-constants";
import { Platform } from "react-native";

const USER_AGENT = `FabsBotApp/${Constants.expoConfig?.version ?? "0"} (iPhone; iOS ${Platform.Version})`;
const TIMEOUT_MS = 10_000;

export async function request(origin: string, path: string, init: RequestInit = {}, token?: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(`${origin}${path}`, {
      ...init,
      signal: controller.signal,
      headers: { "User-Agent": USER_AGENT, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers },
    });
  } finally {
    clearTimeout(timer);
  }
}
