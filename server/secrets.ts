import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ENV_NAME, type SecretInfo } from "../shared/types";
import { DATA_DIR } from "./config";

type Stored = { name: string; value: string; updatedAt: number };

export const secretsFile = join(DATA_DIR, "bot-secrets.json");
export const SECRET_MIN = 4;
export const SECRET_MAX = 8_192;
const KEY_MAX = 64;

const RESERVED = new Set([
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "PWD",
  "OLDPWD",
  "TERM",
  "TMPDIR",
  "TMP",
  "TEMP",
  "LANG",
  "LANGUAGE",
  "TZ",
  "DISPLAY",
  "WAYLAND_DISPLAY",
  "IFS",
  "ENV",
  "BASH_ENV",
  "ZDOTDIR",
  "PROMPT_COMMAND",
  "CDPATH",
  "HISTFILE",
  "EDITOR",
  "VISUAL",
  "PAGER",
  "BROWSER",
  "SSH_AUTH_SOCK",
  "GNUPGHOME",
  "PYTHONPATH",
  "PYTHONHOME",
  "PYTHONSTARTUP",
  "PERL5LIB",
  "PERL5OPT",
  "RUBYOPT",
  "RUBYLIB",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "REQUESTS_CA_BUNDLE",
  "CURL_CA_BUNDLE",
  "OPENAI_BASE_URL",
]);
const RESERVED_PREFIXES = ["LD_", "DYLD_", "BUN_", "FABS_", "NODE_", "NPM_", "XDG_", "GIT_", "LC_", "ELECTRON_", "ANTHROPIC_", "CLAUDE_", "CODEX_", "SUDO_", "DBUS_"];

export function envKeyProblem(name: string): string | null {
  if (!ENV_NAME.test(name) || name.length > KEY_MAX) return `"${name.slice(0, KEY_MAX)}" isn't a valid variable name. Use letters, digits and _, up to ${KEY_MAX} characters, not starting with a digit.`;
  const upper = name.toUpperCase();
  if (RESERVED.has(upper) || RESERVED_PREFIXES.some((p) => upper.startsWith(p))) return `${name} is reserved for the system or Fabs Bot. Pick a name specific to the service, e.g. BLOTATO_API_KEY.`;
  return null;
}

function load(): Record<string, Record<string, Stored>> {
  try {
    return JSON.parse(readFileSync(secretsFile, "utf8"));
  } catch {
    return {};
  }
}

const secrets = load();

function save() {
  writeFileSync(secretsFile, JSON.stringify(secrets, null, 2), { mode: 0o600 });
  chmodSync(secretsFile, 0o600);
}

export function saveSecret(botId: string, envKey: string, name: string, value: string) {
  secrets[botId] = { ...secrets[botId], [envKey]: { name, value, updatedAt: Date.now() } };
  save();
}

export function deleteSecret(botId: string, envKey: string): boolean {
  if (!secrets[botId]?.[envKey]) return false;
  delete secrets[botId][envKey];
  save();
  return true;
}

export function forgetSecrets(botId: string) {
  if (!secrets[botId]) return;
  delete secrets[botId];
  save();
}

export function listSecrets(botId: string): SecretInfo[] {
  return Object.entries(secrets[botId] ?? {})
    .map(([envKey, s]) => ({ envKey, name: s.name, updatedAt: s.updatedAt }))
    .sort((a, b) => a.envKey.localeCompare(b.envKey));
}

export function secretEnv(botId: string): Record<string, string> {
  return Object.fromEntries(Object.entries(secrets[botId] ?? {}).map(([envKey, s]) => [envKey, s.value]));
}

export const scrubbable = (env: Record<string, string>) => Object.values(env).filter(Boolean);

export function scrubBotSecrets(botId: string, text: string): string {
  const values = [...new Set(scrubbable(secretEnv(botId)))].sort((a, b) => b.length - a.length);
  return values.reduce((t, s) => t.split(s).join("…"), text);
}
