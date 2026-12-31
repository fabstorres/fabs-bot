import { createHash, randomBytes } from "node:crypto";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sameDestination } from "../shared/connectors";
import { CONNECTOR_PRESETS } from "../shared/templates";
import type { Connector, ConnectorAccess, ConnectorAuthState } from "../shared/types";
import { publish } from "./bus";
import { DATA_DIR, LOCAL_CALLBACK, VERSION } from "./config";

type Metadata = {
  resource: string;
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint: string;
  revocationEndpoint: string;
  scope: string;
  authMethods: string[];
};
type Client = { clientId: string; clientSecret?: string };
type Tokens = { accessToken: string; refreshToken?: string; expiresAt: number | null; client: Client };
type Entry = {
  url: string;
  required: boolean | null;
  meta?: Metadata;
  configured?: Client & { redirectUri?: string };
  clients: Record<string, Client>;
  unconfirmed?: string;
  tokens?: Tokens;
  signedInAt?: number;
  expired?: boolean;
  refused?: boolean;
  accepted?: boolean;
  problem?: string;
  renewProblem?: string;
  signInProblem?: string;
};
type Pending = { connectorId: string; entry: Entry; tokenEndpoint: string; verifier: string; redirectUri: string; client: Client; expiresAt: number };

export class SignInError extends Error {}
export class RedirectRefused extends SignInError {}
class TokenError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code);
  }
}

const authFile = join(DATA_DIR, "connector-auth.json");
const PENDING_MS = 10 * 60_000;
const REFRESH_EARLY_MS = 60_000;
const TIMEOUT_MS = 10_000;
const MAX_TIMER_MS = 2 ** 31 - 1;
const OFFLINE = "offline_access";

function load(): Record<string, Entry> {
  try {
    return JSON.parse(readFileSync(authFile, "utf8"));
  } catch {
    return {};
  }
}

function publishAfter(expiresAt: number | null) {
  const wait = (expiresAt ?? 0) - Date.now();
  if (wait >= 0 && wait < MAX_TIMER_MS) setTimeout(() => publish({ type: "connectors" }), wait + 1).unref();
}

const entries = load();
for (const e of Object.values(entries)) if (e.renewProblem && e.tokens) publishAfter(e.tokens.expiresAt);
const pending = new Map<string, Pending>();
const refreshing = new Map<Tokens | undefined, Promise<void>>();
const probing = new Map<string, Promise<void>>();
let changed: (connectorId: string) => void = () => {};

function save() {
  writeFileSync(authFile, JSON.stringify(entries, null, 2), { mode: 0o600 });
  chmodSync(authFile, 0o600);
}

export function onAuthChange(fn: (connectorId: string) => void) {
  changed = fn;
}

const host = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};
const strings = (value: unknown) => (Array.isArray(value) ? value.filter((v) => typeof v === "string") : []);
const secret = (bytes: number) => randomBytes(bytes).toString("base64url");
const oauthCode = (body: any, status: number) =>
  typeof body?.error === "string" && /^[\w.-]{1,64}$/.test(body.error) ? body.error : `HTTP ${status}`;

export function hasStaticAuth(c: Connector) {
  return Object.entries(c.headers).some(([k, v]) => k.toLowerCase() === "authorization" && v.replace(/^bearer\s*/i, "").trim() !== "");
}

function staticHeaders(c: Connector) {
  return Object.fromEntries(Object.entries(c.headers).filter(([k]) => hasStaticAuth(c) || k.toLowerCase() !== "authorization"));
}

function entryFor(c: Connector): Entry {
  const old = entries[c.id];
  if (old?.url === c.url) return old;
  return (entries[c.id] = { url: c.url, required: null, clients: {} });
}

const googleScopes = (c: Connector) => CONNECTOR_PRESETS.find((p) => p.preset === c.preset && sameDestination(p, c))?.googleScopes;

async function getJson(url: string): Promise<any | null> {
  try {
    const res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

async function firstJson(urls: string[]) {
  for (const url of urls) {
    const found = await getJson(url);
    if (found) return found;
  }
  return null;
}

function wellKnown(url: string, name: string) {
  const u = new URL(url);
  const path = u.pathname.replace(/\/$/, "");
  return [...new Set([`${u.origin}/.well-known/${name}${path}`, `${u.origin}/.well-known/${name}`])];
}

function serverMetadataUrls(issuer: string) {
  const u = new URL(issuer);
  const path = u.pathname.replace(/\/$/, "");
  return [
    ...new Set([
      `${u.origin}/.well-known/oauth-authorization-server${path}`,
      `${u.origin}/.well-known/openid-configuration${path}`,
      `${u.origin}${path}/.well-known/openid-configuration`,
    ]),
  ];
}

const webUrl = (value: unknown): value is string => typeof value === "string" && URL.canParse(value) && /^https?:$/.test(new URL(value).protocol);

function sameResource(resource: string, url: string) {
  if (!webUrl(resource) || !webUrl(url)) return false;
  const r = new URL(resource);
  const u = new URL(url);
  const base = r.pathname.replace(/\/+$/, "");
  const path = u.pathname.replace(/\/+$/, "");
  return r.origin === u.origin && (path === base || path.startsWith(`${base}/`));
}

async function probe(c: Connector) {
  const res = await fetch(c.url, {
    method: "POST",
    headers: { ...staticHeaders(c), "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fabs-bot", version: VERSION } },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  void res.body?.cancel();
  return res;
}

export function detect(c: Connector): Promise<void> {
  const key = JSON.stringify([c.id, c.url, c.headers]);
  let job = probing.get(key);
  if (!job) {
    job = detectNow(c).finally(() => probing.delete(key));
    probing.set(key, job);
  }
  return job;
}

async function detectNow(c: Connector): Promise<void> {
  if (c.kind !== "http") return;
  const e = entryFor(c);
  try {
    await inspect(c, e);
  } catch {
    e.required = false;
    e.problem = `Couldn't read the sign-in settings for ${host(c.url)}. Check the URL.`;
    save();
  }
}

async function inspect(c: Connector, e: Entry): Promise<void> {
  const where = host(c.url);
  let res: Response;
  try {
    res = await probe(c);
  } catch {
    e.accepted = false;
    e.problem = `Couldn't reach ${where}. Check the URL and that the server is running.`;
    return save();
  }
  e.accepted = res.ok;
  e.refused = res.status === 401 && !hasStaticAuth(c);
  if (hasStaticAuth(c)) {
    e.required = false;
    e.problem = res.status === 401 || res.status === 403 ? `${where} refused the Authorization header. Check the token in Edit.` : "";
    return save();
  }
  const google = googleScopes(c);
  if (res.status !== 401 && !(res.ok && google)) {
    e.required = false;
    e.problem = res.ok ? "" : `${where} answered HTTP ${res.status}. Check the URL.`;
    return save();
  }
  const challenge = res.headers.get("www-authenticate") ?? "";
  const listed = /resource_metadata="([^"]+)"/i.exec(challenge)?.[1];
  const resourceInfo = await firstJson(listed ? [listed] : wellKnown(c.url, "oauth-protected-resource"));
  const issuer = Array.isArray(resourceInfo?.authorization_servers) ? resourceInfo.authorization_servers[0] : null;
  if (!webUrl(issuer)) {
    e.required = false;
    e.problem = `${where} asks for credentials but doesn't offer sign-in. Add its token as an Authorization header in Edit.`;
    return save();
  }
  const resource = typeof resourceInfo.resource === "string" ? resourceInfo.resource : c.url;
  if (!sameResource(resource, c.url)) {
    e.required = false;
    e.problem = `${where} points sign-in at a different server (${host(resource)}), so Fabs Bot won't use it.`;
    return save();
  }
  const server = await firstJson(serverMetadataUrls(issuer));
  if (!webUrl(server?.authorization_endpoint) || !webUrl(server?.token_endpoint)) {
    e.required = false;
    e.problem = `Couldn't read the sign-in settings from ${host(issuer)}. Try again later.`;
    return save();
  }
  const pkce = server.code_challenge_methods_supported;
  if (Array.isArray(pkce) && !pkce.includes("S256")) {
    e.required = false;
    e.problem = `${host(issuer)} doesn't support the secure sign-in Fabs Bot needs (PKCE with S256).`;
    return save();
  }
  const asked = google?.join(" ") ?? /scope="([^"]+)"/i.exec(challenge)?.[1] ?? strings(resourceInfo.scopes_supported).join(" ");
  const canStaySignedIn = strings(server.scopes_supported).includes(OFFLINE) && !asked.split(" ").includes(OFFLINE);
  e.meta = {
    resource,
    issuer,
    authorizationEndpoint: server.authorization_endpoint,
    tokenEndpoint: server.token_endpoint,
    registrationEndpoint: webUrl(server.registration_endpoint) ? server.registration_endpoint : "",
    revocationEndpoint: webUrl(server.revocation_endpoint) ? server.revocation_endpoint : "",
    scope: asked && canStaySignedIn ? `${asked} ${OFFLINE}` : asked,
    authMethods: strings(server.token_endpoint_auth_methods_supported),
  };
  e.required = true;
  e.problem = "";
  save();
}

export const isAccepted = (c: Connector) => c.kind !== "http" || (entries[c.id]?.url === c.url && entries[c.id]?.accepted === true);

export function needsDetect(c: Connector) {
  const e = entries[c.id];
  const looksOpen = e?.required === false && !!googleScopes(c) && !hasStaticAuth(c);
  return c.kind === "http" && (e?.url !== c.url || ((e.required === null || looksOpen) && !e.problem));
}

export function needsToken(c: Connector) {
  const e = entries[c.id];
  return e?.url === c.url && (e.required === true || e.refused === true);
}

function clientAuth(meta: Metadata, client: Client, body: URLSearchParams): Record<string, string> {
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded", accept: "application/json" };
  const post = meta.authMethods.includes("client_secret_post") && !meta.authMethods.includes("client_secret_basic");
  if (client.clientSecret && !post) {
    const pair = `${encodeURIComponent(client.clientId)}:${encodeURIComponent(client.clientSecret)}`;
    headers.authorization = `Basic ${Buffer.from(pair).toString("base64")}`;
  } else {
    body.set("client_id", client.clientId);
    if (client.clientSecret) body.set("client_secret", client.clientSecret);
  }
  return headers;
}

async function tokenRequest(meta: Metadata, client: Client, params: Record<string, string>, refreshToken?: string): Promise<Tokens> {
  const body = new URLSearchParams({ ...params, resource: meta.resource });
  const headers = clientAuth(meta, client, body);
  let res: Response;
  try {
    res = await fetch(meta.tokenEndpoint, { method: "POST", headers, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new TokenError("unreachable", 0);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || typeof data?.access_token !== "string") throw new TokenError(oauthCode(data, res.status), res.status);
  return {
    accessToken: data.access_token,
    refreshToken: typeof data.refresh_token === "string" ? data.refresh_token : refreshToken,
    expiresAt: typeof data.expires_in === "number" ? Date.now() + data.expires_in * 1000 : null,
    client,
  };
}

async function register(e: Entry, meta: Metadata, redirectUri: string): Promise<Client> {
  const where = host(meta.issuer);
  if (!meta.registrationEndpoint)
    throw new SignInError(`${where} doesn't register apps on its own. Create an app for Fabs Bot there and add its client ID in Edit.`);
  let res: Response;
  try {
    res = await fetch(meta.registrationEndpoint, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        client_name: "Fabs Bot",
        redirect_uris: [redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        ...(meta.scope && { scope: meta.scope }),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new SignInError(`Couldn't reach ${where} to set up sign-in. Try again later.`);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || typeof data?.client_id !== "string") {
    const Refused = data?.error === "invalid_redirect_uri" ? RedirectRefused : SignInError;
    throw new Refused(`${where} wouldn't register Fabs Bot (${oauthCode(data, res.status)}). Add a client ID in Edit instead.`);
  }
  const client: Client = { clientId: data.client_id, ...(typeof data.client_secret === "string" && { clientSecret: data.client_secret }) };
  e.clients[redirectUri] = client;
  save();
  return client;
}

export function configuredRedirect(c: Connector) {
  const client = entries[c.id]?.configured;
  return client ? (client.redirectUri ?? LOCAL_CALLBACK) : "";
}

export async function startSignIn(c: Connector, redirectUri: string): Promise<string> {
  if (c.kind !== "http") throw new SignInError(`${c.name} runs on this PC, so it has no sign-in.`);
  if (hasStaticAuth(c)) throw new SignInError(`${c.name} uses the Authorization header saved in Edit. Remove it there to sign in instead.`);
  await detect(c);
  const e = entryFor(c);
  if (!e.meta || !e.required) throw new SignInError(e.problem || `${host(c.url)} doesn't ask for sign-in, so ${c.name} is ready to use.`);
  try {
    if (!e.configured && googleScopes(c)) throw new SignInError(`${c.name} isn't set up yet. Choose Edit in its menu in Settings, Plugins, and follow the steps.`);
    if (e.unconfirmed === redirectUri) delete e.clients[redirectUri];
    const client = e.configured ?? e.clients[redirectUri] ?? (await register(e, e.meta, redirectUri));
    if (!e.configured) e.unconfirmed = redirectUri;
    const state = secret(24);
    const verifier = secret(32);
    const now = Date.now();
    for (const [key, p] of pending) if (p.expiresAt < now) pending.delete(key);
    pending.set(state, { connectorId: c.id, entry: e, tokenEndpoint: e.meta.tokenEndpoint, verifier, redirectUri, client, expiresAt: now + PENDING_MS });
    const url = new URL(e.meta.authorizationEndpoint);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", client.clientId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("code_challenge", createHash("sha256").update(verifier).digest("base64url"));
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("state", state);
    url.searchParams.set("resource", e.meta.resource);
    if (e.meta.scope) url.searchParams.set("scope", e.meta.scope);
    if (googleScopes(c)) {
      url.searchParams.set("access_type", "offline");
      url.searchParams.set("prompt", "consent");
    }
    e.problem = "";
    delete e.signInProblem;
    save();
    return url.toString();
  } catch (err) {
    if (err instanceof SignInError && !e.tokens) {
      e.problem = err.message;
      save();
    }
    throw err;
  }
}

export async function finishSignIn(query: URLSearchParams, find: (id: string) => Connector | null): Promise<Connector> {
  const state = query.get("state") ?? "";
  const flow = pending.get(state);
  pending.delete(state);
  const c = flow && flow.expiresAt > Date.now() ? find(flow.connectorId) : null;
  if (!flow || !c)
    throw new SignInError(
      "This sign-in expired or was already used. Start again from Settings, Plugins. If you approved on another device, paste this page's address into the sign-in window instead.",
    );
  const e = entryFor(c);
  const fail = (message: string): never => {
    e.signInProblem = message;
    if (!e.tokens) e.problem = message;
    save();
    changed(c.id);
    throw new SignInError(message);
  };
  if (!e.meta || e !== flow.entry || e.meta.tokenEndpoint !== flow.tokenEndpoint) throw new SignInError(`Sign-in to ${c.name} needs to start again.`);
  if (e.unconfirmed === flow.redirectUri) delete e.unconfirmed;
  const error = query.get("error");
  if (error) return fail(error === "access_denied" ? `Sign-in to ${c.name} was cancelled.` : `${host(e.meta.issuer)} stopped the sign-in (${oauthCode({ error }, 400)}).`);
  const code = query.get("code");
  if (!code) return fail(`${host(e.meta.issuer)} didn't send a sign-in code back. Try again.`);
  let tokens: Tokens;
  try {
    tokens = await tokenRequest(e.meta, flow.client, {
      grant_type: "authorization_code",
      code,
      redirect_uri: flow.redirectUri,
      code_verifier: flow.verifier,
    });
  } catch (err) {
    const unknownClient = (err as TokenError).code === "invalid_client";
    if (unknownClient && e.clients[flow.redirectUri] === flow.client) delete e.clients[flow.redirectUri];
    if (unknownClient && e.configured === flow.client) return fail(`${host(e.meta.issuer)} didn't accept the client ID or secret. Check that you copied both in full.`);
    const why = err instanceof TokenError && err.status === 0 ? "didn't answer" : `refused the sign-in (${(err as TokenError).code})`;
    return fail(`${host(e.meta.issuer)} ${why}. Try again.`);
  }
  if (entries[c.id] !== e || !find(c.id)) {
    await revoke(e.meta, tokens);
    throw new SignInError(`Sign-in to ${c.name} was cancelled.`);
  }
  e.tokens = tokens;
  e.signedInAt = Date.now();
  delete e.renewProblem;
  e.expired = false;
  e.problem = "";
  save();
  changed(c.id);
  return c;
}

async function refresh(c: Connector, e: Entry) {
  const tokens = e.tokens;
  if (!tokens || !e.meta) return;
  const expire = () => {
    delete e.tokens;
    delete e.renewProblem;
    e.expired = true;
    e.problem = "";
    save();
    changed(c.id);
  };
  if (!tokens.refreshToken) return expire();
  let renewed: Tokens | undefined;
  let refused = false;
  let problem: string | undefined;
  try {
    renewed = await tokenRequest(e.meta, tokens.client, { grant_type: "refresh_token", refresh_token: tokens.refreshToken }, tokens.refreshToken);
  } catch (err) {
    refused = err instanceof TokenError && [400, 401, 403].includes(err.status);
    problem = `Couldn't renew the sign-in to ${c.name}: ${host(e.meta.issuer)} didn't answer. Fabs Bot will try again on the next turn.`;
  }
  if (entries[c.id] !== e || e.tokens !== tokens) return;
  if (refused) return expire();
  if (renewed) e.tokens = renewed;
  const before = e.renewProblem;
  e.renewProblem = problem;
  save();
  if (e.renewProblem === before) return;
  publish({ type: "connectors" });
  if (problem) publishAfter(tokens.expiresAt);
}

function refreshOnce(c: Connector, e: Entry) {
  const tokens = e.tokens;
  let job = refreshing.get(tokens);
  if (!job) {
    job = refresh(c, e).finally(() => refreshing.delete(tokens));
    refreshing.set(tokens, job);
  }
  return job;
}

export async function bearer(c: Connector): Promise<string | null> {
  const e = entries[c.id];
  if (c.kind !== "http" || hasStaticAuth(c) || e?.url !== c.url || !e.tokens) return null;
  if (e.tokens.expiresAt !== null && e.tokens.expiresAt - Date.now() < REFRESH_EARLY_MS) await refreshOnce(c, e);
  return e.tokens?.accessToken ?? null;
}

export async function renew(c: Connector): Promise<boolean> {
  const e = entries[c.id];
  const before = e?.url === c.url ? e.tokens?.accessToken : undefined;
  if (!e || !before) return false;
  await refreshOnce(c, e);
  return !!e.tokens && e.tokens.accessToken !== before;
}

async function revoke(meta: Metadata, tokens: Tokens): Promise<boolean> {
  if (!meta.revocationEndpoint) return false;
  const sent: [string | undefined, string][] = [
    [tokens.refreshToken, "refresh_token"],
    [tokens.accessToken, "access_token"],
  ];
  let confirmed = true;
  for (const [token, hint] of sent) {
    if (!token) continue;
    const body = new URLSearchParams({ token, token_type_hint: hint });
    const headers = clientAuth(meta, tokens.client, body);
    const ok = await fetch(meta.revocationEndpoint, { method: "POST", headers, body, signal: AbortSignal.timeout(TIMEOUT_MS) })
      .then(async (r) => r.ok || oauthCode(await r.json(), r.status) === "invalid_token")
      .catch(() => false);
    confirmed &&= ok;
  }
  return confirmed;
}

export async function signOut(c: Connector): Promise<boolean> {
  await refreshing.get(entries[c.id]?.tokens);
  const e = entries[c.id];
  const tokens = e?.tokens;
  if (!e || !tokens) {
    if (e?.expired) {
      e.expired = false;
      save();
      changed(c.id);
    }
    return true;
  }
  const confirmed = !!e.meta && (await revoke(e.meta, tokens));
  delete e.tokens;
  delete e.signedInAt;
  delete e.renewProblem;
  e.expired = false;
  e.problem = "";
  save();
  changed(c.id);
  return confirmed;
}

export function configureClient(c: Connector, clientId: string, clientSecret?: string, redirectUri = LOCAL_CALLBACK) {
  const e = entryFor(c);
  const id = clientId.trim();
  if (!id) delete e.configured;
  else {
    const newKey = e.configured?.clientId !== id || (!!googleScopes(c) && !!clientSecret?.trim());
    const kept: NonNullable<Entry["configured"]> = e.configured && !newKey ? e.configured : { clientId: id, redirectUri };
    const next = clientSecret?.trim() || kept.clientSecret;
    e.configured = { ...kept, ...(next && { clientSecret: next }) };
  }
  save();
}

export function shareGoogleClient(from: Connector, to: Connector) {
  const client = entries[from.id]?.configured;
  if (!client || !googleScopes(from) || !googleScopes(to)) return;
  entryFor(to).configured = client;
  save();
}

export async function forget(c: Connector) {
  for (const [state, p] of pending) if (p.connectorId === c.id) pending.delete(state);
  await signOut(c).catch(() => false);
  delete entries[c.id];
  save();
}

export function forgetOrphans(savedIds: string[]) {
  const orphans = Object.entries(entries).filter(([id]) => !savedIds.includes(id));
  for (const [id, e] of orphans) {
    delete entries[id];
    if (e.meta && e.tokens) void revoke(e.meta, e.tokens);
  }
  if (orphans.length) save();
}

function authState(c: Connector, e: Entry | undefined): ConnectorAuthState {
  if (c.kind !== "http") return "none";
  if (hasStaticAuth(c)) return "static";
  if (e?.tokens) return "signed-in";
  if (e?.expired) return "expired";
  if (e?.required) return e.problem ? "failed" : "needed";
  if (e?.problem) return "error";
  return e?.required === false ? "none" : "unknown";
}

export function access(c: Connector): ConnectorAccess {
  const e = entries[c.id]?.url === c.url ? entries[c.id] : undefined;
  const configured = entries[c.id]?.configured;
  return {
    connectorId: c.id,
    auth: authState(c, e),
    issuer: e?.meta ? host(e.meta.issuer) : "",
    clientId: configured?.clientId ?? "",
    hasClientSecret: !!configured?.clientSecret,
    redirectUri: configuredRedirect(c),
    google: !!googleScopes(c) && !hasStaticAuth(c),
    signedInAt: e?.tokens ? (e.signedInAt ?? null) : null,
    expiresAt: e?.tokens?.expiresAt ?? null,
    problem: e?.problem || (e?.tokens && e.renewProblem) || "",
    signInProblem: e?.signInProblem ?? "",
  };
}
