import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bot, Connector } from "../shared/types";
import type { CheckResult } from "./providers/types";

const scratch = mkdtempSync(join(tmpdir(), "fabs-connectors-test-"));
process.env.FABS_DATA_DIR = join(scratch, "data");
process.env.FABS_WORK_ROOT = join(scratch, "work");
const { duplicateName, matchApp, sameDestination } = await import("../shared/connectors");
const { CONNECTOR_PRESETS } = await import("../shared/templates");
const { checkConnector, connectorSaved, connectorsForRun, connectorStatus, dropDraft, findConnector, finishConnectorSignIn, holdDraft, keepDraft, keepSaved, renameDraft, scrubSecrets, withoutValues } = await import("./connectors");
const { access, bearer, configureClient, configuredRedirect, detect, finishSignIn, forget, forgetOrphans, needsDetect, renew, shareGoogleClient, signOut, startSignIn } = await import("./oauth");
const { providers } = await import("./providers");
const { DATA_DIR } = await import("./config");
const db = await import("./db");

const connector = (patch: Partial<Connector>): Connector => ({
  id: "c1",
  name: "Test",
  preset: "custom",
  kind: "http",
  command: "",
  args: [],
  env: {},
  url: "https://mcp.example.com/mcp",
  headers: {},
  createdAt: 0,
  ...patch,
});

test("a header renamed only by case keeps its saved value under the new casing and drops unsaved blanks", () => {
  expect(keepSaved({ authorization: "" }, { Authorization: "Bearer saved-token" }, true)).toEqual({ authorization: "Bearer saved-token" });
  expect(keepSaved({ "X-Other": "" }, { Authorization: "Bearer saved-token" }, true)).toEqual({});
  expect(keepSaved({ token: "" }, { TOKEN: "saved" })).toEqual({});
  expect(withoutValues(connector({ headers: { Authorization: "Bearer x", Empty: "" } })).headers).toEqual({ Authorization: "" });
});

test("header duplicates differ only by case, env duplicates must match exactly", () => {
  expect(duplicateName(["Authorization", "authorization"], true)).toBe("authorization");
  expect(duplicateName(["TOKEN", "token"])).toBeNull();
});

test("a new URL origin or command is a new destination, a new path is not", () => {
  const http = connector({});
  expect(sameDestination(http, { kind: "http", command: "", url: "https://mcp.example.com/v2/mcp" })).toBe(true);
  expect(sameDestination(http, { kind: "http", command: "", url: "https://evil.example.net/mcp" })).toBe(false);
  const stdio = connector({ kind: "stdio", command: "bunx", url: "" });
  expect(sameDestination(stdio, { kind: "stdio", command: "other-binary", url: "" })).toBe(false);
});

test("diagnostics hide auth tokens of any length and long saved values while leaving ordinary short values alone", () => {
  const c = connector({
    headers: { Authorization: "Bearer abc123", "X-Api-Key": "k123" },
    env: { API_KEY: "env-secret-456", DEBUG: "true" },
  });
  const text = scrubSecrets("sent Bearer abc123, token abc123, hdr k123, key env-secret-456, debug true", [c]);
  expect(text).toBe("sent …, token …, hdr …, key …, debug true");
});

test("an app request prefers a plugin's own name over a preset, refuses two plugins of one service, and never matches custom", () => {
  const mail = connector({ id: "m", name: "Gmail", preset: "custom" });
  expect(matchApp("gmail", [mail], CONNECTOR_PRESETS)).toEqual({ connector: mail, preset: undefined });
  const work = connector({ id: "w", name: "Work mail", preset: "gmail" });
  const home = connector({ id: "h", name: "Home mail", preset: "gmail" });
  expect(matchApp("Gmail", [work, home], CONNECTOR_PRESETS)).toEqual({ ambiguous: ["Work mail", "Home mail"] });
  expect(matchApp(" GOOGLE CALENDAR ", [], CONNECTOR_PRESETS)).toEqual({ preset: CONNECTOR_PRESETS.find((p) => p.preset === "gcal") });
  expect(matchApp("custom", [], CONNECTOR_PRESETS)).toBeNull();
});

test("accounts whose labels have no Latin letters still get their own tool prefix", async () => {
  const names = ["Notion", "Notion (work)", "Notion (仕事)", "Notion (家)", "仕事"];
  for (const [i, name] of names.entries()) db.saveConnector(connector({ id: `key${i}`, name, kind: "stdio" }));
  try {
    const keysFor = async (ids: string[]) => (await connectorsForRun({ connectorIds: ids } as Bot)).connectors.map((c) => c.key);
    expect(await keysFor(names.map((_, i) => `key${i}`))).toEqual(["notion", "notion_work", "notion_2", "notion_3", "plugin"]);
    expect(await keysFor(["key3"])).toEqual(["notion_3"]);
  } finally {
    names.forEach((_, i) => db.deleteConnector(`key${i}`));
  }
});

test("a new account is saved only once its sign-in works, and a dropped one stays gone when an answer comes late", async () => {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (req) => {
      const { origin, pathname } = new URL(req.url);
      if (pathname === "/mcp") return new Response(null, { status: 401 });
      if (pathname === "/.well-known/oauth-protected-resource/mcp") return Response.json({ resource: `${origin}/mcp`, authorization_servers: [origin] });
      if (pathname === "/.well-known/oauth-authorization-server") return Response.json({ authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token` });
      return Response.json({ access_token: "made-up" });
    },
  });
  const saved = () => connectorStatus().connectors.flatMap((c) => (["cancelled", "approved"].includes(c.id) ? c.id : []));
  const begin = async (id: string) => {
    const draft = holdDraft(connector({ id, name: id, url: `${server.url}mcp` }));
    configureClient(draft, "test-client");
    return new URL(await startSignIn(draft, "http://127.0.0.1/oauth/callback")).searchParams.get("state")!;
  };
  try {
    const cancelled = await begin("cancelled");
    expect(saved()).toEqual([]);
    await dropDraft("cancelled");
    expect(findConnector("cancelled")).toBeNull();
    await expect(finishConnectorSignIn(new URLSearchParams({ state: cancelled, code: "late" }))).rejects.toThrow("expired");

    const unanswered = holdDraft(connector({ id: "cancelled", url: `${server.url}mcp` }));
    const lateAnswer = checkConnector(unanswered);
    await dropDraft("cancelled");
    await lateAnswer;
    keepDraft(unanswered);
    expect(saved()).toEqual([]);
    expect(connectorStatus().access.some((a) => a.connectorId === "cancelled")).toBe(false);

    const refused = await begin("approved");
    await expect(finishConnectorSignIn(new URLSearchParams({ state: refused, error: "access_denied" }))).rejects.toThrow("cancelled");
    expect(saved()).toEqual([]);
    await finishConnectorSignIn(new URLSearchParams({ state: await begin("approved"), code: "ok" }));
    expect(saved()).toEqual(["approved"]);
    await dropDraft("approved");
    expect(saved()).toEqual(["approved"]);
  } finally {
    server.stop(true);
    await forget(connector({ id: "approved" }));
    db.deleteConnector("approved");
  }
});

test("a held account is saved only after the app itself said yes, and a finished sign-in whose name is taken stays held for a new name", async () => {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (req) => {
      const { origin, pathname } = new URL(req.url);
      if (pathname === "/yes") return Response.json({});
      if (pathname === "/broken") return new Response(null, { status: 500 });
      if (pathname === "/.well-known/oauth-protected-resource/mcp") return Response.json({ resource: `${origin}/mcp`, authorization_servers: [origin] });
      if (pathname === "/.well-known/oauth-authorization-server") return Response.json({ authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token` });
      if (pathname === "/token") return Response.json({ access_token: "made-up" });
      return new Response(null, { status: 401 });
    },
  });
  const ids = ["broken", "refused", "yes", "mcp"];
  const saved = () => db.listConnectors().flatMap((c) => (ids.includes(c.id) ? c.name : []));
  const hold = (id: string, headers = {}) => holdDraft(connector({ id, name: id === "mcp" ? "YES " : id, url: `${server.url}${id}`, headers }));
  try {
    for (const id of ["broken", "refused"]) {
      const draft = hold(id, { Authorization: "Bearer made-up" });
      expect(keepDraft(draft)).not.toBe("");
      await checkConnector(draft);
      expect(keepDraft(draft)).not.toBe("");
    }
    expect(saved()).toEqual([]);
    const accepted = hold("yes", { Authorization: "Bearer made-up" });
    await checkConnector(accepted);
    expect(keepDraft(accepted)).toBe("");

    const clash = hold("mcp");
    configureClient(clash, "test-client");
    const state = new URL(await startSignIn(clash, "http://127.0.0.1/oauth/callback")).searchParams.get("state")!;
    expect(keepDraft(clash)).toContain("Sign in");
    await finishConnectorSignIn(new URLSearchParams({ state, code: "ok" }));
    expect(saved()).toEqual(["yes"]);
    expect(access(clash).auth).toBe("signed-in");
    renameDraft("mcp", "yes (work)");
    expect(keepDraft(findConnector("mcp")!)).toBe("");
    expect(saved()).toEqual(["yes", "yes (work)"]);
  } finally {
    server.stop(true);
    for (const id of ids) {
      await dropDraft(id);
      await forget(connector({ id }));
      db.deleteConnector(id);
    }
  }
});

test("a token that arrives after the account was dropped is revoked and never stored, and a start clears entries without a saved account", async () => {
  const asked = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  const revoked: (string | null)[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (req) => {
      const { origin, pathname } = new URL(req.url);
      if (pathname === "/.well-known/oauth-protected-resource/mcp") return Response.json({ resource: `${origin}/mcp`, authorization_servers: [origin] });
      if (pathname === "/.well-known/oauth-authorization-server")
        return Response.json({ authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, revocation_endpoint: `${origin}/revoke` });
      if (pathname === "/revoke") {
        revoked.push(new URLSearchParams(await req.text()).get("token"));
        return Response.json({});
      }
      if (pathname !== "/token") return new Response(null, { status: 401 });
      asked.resolve();
      await answer.promise;
      return Response.json({ access_token: "late-access", refresh_token: "late-refresh" });
    },
  });
  const file = () => readFileSync(join(DATA_DIR, "connector-auth.json"), "utf8");
  const hold = (id: string) => {
    const draft = holdDraft(connector({ id, name: id, url: `${server.url}mcp` }));
    configureClient(draft, "test-client", `secret-of-${id}`);
    return draft;
  };
  try {
    const state = new URL(await startSignIn(hold("late"), "http://127.0.0.1/oauth/callback")).searchParams.get("state")!;
    const page = finishConnectorSignIn(new URLSearchParams({ state, code: "ok" })).catch((e: Error) => e.message);
    await asked.promise;
    await dropDraft("late");
    answer.resolve();
    expect(await page).toBe("Sign-in to late was cancelled.");
    expect(revoked).toEqual(["late-refresh", "late-access"]);
    expect(file()).not.toContain("late");

    hold("abandoned");
    configureClient(db.saveConnector(connector({ id: "kept", name: "kept" })), "test-client", "secret-of-kept");
    forgetOrphans(db.listConnectors().map((c) => c.id));
    expect(file()).not.toContain("secret-of-abandoned");
    expect(file()).toContain("secret-of-kept");
  } finally {
    server.stop(true);
    await dropDraft("abandoned");
    await forget(connector({ id: "kept" }));
    db.deleteConnector("kept");
  }
});

test("an edit during a bot check drops the old server's result, and each address is probed once", async () => {
  const probes: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (req) => {
      probes.push(new URL(req.url).pathname);
      await Bun.sleep(50);
      return Response.json({});
    },
  });
  const real = providers.claude.checkConnectors;
  const reports: ((result: CheckResult) => void)[] = [];
  providers.claude.checkConnectors = () => new Promise((resolve) => reports.push((result) => resolve({ race: result })));
  const reportOf = async (n: number) => {
    while (!reports[n]) await Bun.sleep(5);
    return reports[n]!;
  };
  const check = () => connectorStatus().checks.find((c) => c.connectorId === "race");
  const auth = () => connectorStatus().access.find((a) => a.connectorId === "race")?.auth;
  const save = (path: string) => db.saveConnector(connector({ id: "race", name: "Race", url: `${server.url}${path}` }));
  db.saveBot({
    id: "racer",
    name: "Racer",
    label: "",
    role: "",
    instructions: "",
    shape: "blob",
    color: "#888888",
    provider: "claude",
    model: "claude-haiku-5-5",
    cwd: join(scratch, "racer"),
    autonomy: "full",
    connectorIds: ["race"],
    isTeamLead: false,
  });
  try {
    const first = connectorSaved(save("old"));
    const reportOld = await reportOf(0);
    const second = connectorSaved(save("new"));
    while (auth() === "unknown") await Bun.sleep(5);
    reportOld({ state: "ready", tools: ["old_tool"], detail: "" });
    await first;
    expect(check()?.state).toBe("checking");
    expect(db.listChecks().filter((c) => c.connectorId === "race")).toEqual([]);
    (await reportOf(1))({ state: "failed", tools: [], detail: "refused" });
    await second;
    expect(check()).toMatchObject({ state: "failed", tools: [], detail: "refused" });
    expect(probes).toEqual(["/old", "/new"]);
  } finally {
    providers.claude.checkConnectors = real;
    db.deleteConnector("race");
    db.deleteBot("racer");
    server.stop(true);
  }
});

test("a reconnect during a renewal keeps the new sign-in whether the old renewal works, is refused or gets no answer, and the new sign-in renews on its own", async () => {
  const held: ((answer: Response) => void)[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (req) => {
      const { origin, pathname } = new URL(req.url);
      if (pathname === "/mcp") return new Response(null, { status: 401 });
      if (pathname === "/.well-known/oauth-protected-resource/mcp") return Response.json({ resource: `${origin}/mcp`, authorization_servers: [origin] });
      if (pathname === "/.well-known/oauth-authorization-server") return Response.json({ authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token` });
      const form = new URLSearchParams(await req.text());
      if (form.has("code")) return Response.json({ access_token: form.get("code"), refresh_token: "refresh" });
      return new Promise<Response>((resolve) => held.push(resolve));
    },
  });
  const c = connector({ id: "renewal", url: `${server.url}mcp` });
  const signIn = async (code: string) => {
    const state = new URL(await startSignIn(c, "http://127.0.0.1/oauth/callback")).searchParams.get("state")!;
    await finishSignIn(new URLSearchParams({ state, code }), () => c);
  };
  const reconnectDuringRenewal = async (finish: (answer: (res: Response) => void) => void) => {
    await signIn("old-account");
    const renewal = renew(c);
    while (!held.length) await Bun.sleep(5);
    await signIn("new-account");
    finish(held.pop()!);
    await renewal;
    expect(await bearer(c)).toBe("new-account");
    expect(access(c)).toMatchObject({ auth: "signed-in", problem: "" });
  };
  try {
    configureClient(c, "test-client");
    await reconnectDuringRenewal((answer) => answer(Response.json({ access_token: "old-account-renewed" })));
    await reconnectDuringRenewal((answer) => answer(Response.json({ error: "invalid_grant" }, { status: 400 })));
    await signIn("old-account");
    const oldRenewal = renew(c);
    while (held.length < 1) await Bun.sleep(5);
    await signIn("new-account");
    const newRenewal = renew(c);
    while (held.length < 2) await Bun.sleep(5);
    held.pop()!(Response.json({ access_token: "new-account-renewed" }));
    held.pop()!(Response.json({ access_token: "old-account-renewed" }));
    expect(await newRenewal).toBe(true);
    await oldRenewal;
    expect(await bearer(c)).toBe("new-account-renewed");
    await reconnectDuringRenewal(() => server.stop(true));
  } finally {
    server.stop(true);
    await forget(c);
  }
});

test("sign-in asks to stay signed in once, and only next to permissions the service named", async () => {
  let named: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (req) => {
      const { origin, pathname } = new URL(req.url);
      if (pathname === "/mcp") return new Response(null, { status: 401 });
      if (pathname.startsWith("/.well-known/oauth-protected-resource")) return Response.json({ resource: `${origin}/mcp`, authorization_servers: [origin], scopes_supported: named });
      return Response.json({ authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, scopes_supported: ["openid", "offline_access"] });
    },
  });
  const c = connector({ id: "scopes", url: `${server.url}mcp` });
  configureClient(c, "test-client");
  const askedFor = async (scopes: string[]) => {
    named = scopes;
    return new URL(await startSignIn(c, "http://127.0.0.1/oauth/callback")).searchParams.get("scope");
  };
  try {
    expect(await askedFor(["openid"])).toBe("openid offline_access");
    expect(await askedFor(["offline_access", "openid"])).toBe("offline_access openid");
    expect(await askedFor([])).toBeNull();
  } finally {
    await forget(c);
    await server.stop(true);
  }
});

test("Google apps answer without a token, so they still need a sign-in that asks only for their own permissions", async () => {
  const revoked: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (req) => {
      const { origin, pathname } = new URL(req.url);
      if (pathname === "/mcp") return Response.json({ jsonrpc: "2.0", id: 1, result: {} });
      if (pathname.startsWith("/.well-known/oauth-protected-resource")) return Response.json({ resource: `${origin}/mcp`, authorization_servers: [origin], scopes_supported: ["everything"] });
      if (pathname === "/token") return Response.json({ access_token: "at", refresh_token: "rt" });
      if (pathname === "/revoke") {
        revoked.push(new URLSearchParams(await req.text()).get("token")!);
        return revoked.length === 1 ? new Response() : Response.json({ error: "invalid_token" }, { status: 400 });
      }
      return Response.json({ authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, revocation_endpoint: `${origin}/revoke` });
    },
  });
  const preset = CONNECTOR_PRESETS.find((p) => p.preset === "gmail")!;
  const realUrl = preset.url;
  const url = `${server.url}mcp`;
  const gmail = connector({ id: "gmail", preset: "gmail", url });
  const other = connector({ id: "other", url });
  try {
    await detect(gmail);
    expect(access(gmail).auth).toBe("none");
    expect(needsDetect(gmail)).toBe(false);
    preset.url = url;
    expect(needsDetect(gmail)).toBe(true);
    await detect(gmail);
    expect(access(gmail)).toMatchObject({ auth: "needed", google: true });

    configureClient(gmail, "test-client", "secret", "https://pc.example.com/oauth/callback");
    configureClient(other, "test-client", "secret", "https://pc.example.com/oauth/callback");
    for (const c of [gmail, other]) configureClient(c, "test-client", "new-secret", "https://moved.example.com/oauth/callback");
    expect(configuredRedirect(gmail)).toBe("https://moved.example.com/oauth/callback");
    expect(configuredRedirect(other)).toBe("https://pc.example.com/oauth/callback");
    shareGoogleClient(gmail, other);
    expect(configuredRedirect(other)).toBe("https://pc.example.com/oauth/callback");
    expect(access({ ...gmail, headers: { Authorization: "Bearer saved" } }).google).toBe(false);

    const asked = new URL(await startSignIn(gmail, configuredRedirect(gmail))).searchParams;
    expect(asked.get("scope")).toBe(preset.googleScopes!.join(" "));
    expect(asked.get("access_type")).toBe("offline");
    await finishSignIn(new URLSearchParams({ state: asked.get("state")!, code: "code" }), () => gmail);
    expect(await signOut(gmail)).toBe(true);
    expect(revoked).toEqual(["rt", "at"]);
  } finally {
    preset.url = realUrl;
    await forget(gmail);
    await server.stop(true);
  }
});

test("a sign-in only sends its client to the service it started with", async () => {
  const asked: string[] = [];
  let tokenPath = "/token";
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (req) => {
      const { origin, pathname } = new URL(req.url);
      if (pathname.startsWith("/mcp")) return new Response(null, { status: 401 });
      if (pathname.startsWith("/.well-known/oauth-protected-resource")) return Response.json({ resource: `${origin}/mcp`, authorization_servers: [origin] });
      if (pathname.startsWith("/.well-known/")) return Response.json({ authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}${tokenPath}` });
      asked.push(pathname);
      return Response.json({ access_token: "at" });
    },
  });
  let c = connector({ id: "moved", url: `${server.url}mcp` });
  const start = async () => new URL(await startSignIn(c, "http://127.0.0.1/oauth/callback")).searchParams.get("state")!;
  const finish = (state: string) => finishSignIn(new URLSearchParams({ state, code: "code" }), () => c).then(() => "signed in", (e: Error) => e.message);
  try {
    configureClient(c, "test-client", "secret");
    const beforeNewEndpoint = await start();
    tokenPath = "/elsewhere";
    await detect(c);
    expect(await finish(beforeNewEndpoint)).toContain("needs to start again");

    const beforeNewAddress = await start();
    c = { ...c, url: `${server.url}mcp/other` };
    await detect(c);
    expect(await finish(beforeNewAddress)).toContain("needs to start again");

    configureClient(c, "test-client", "secret");
    const beforeForget = await start();
    await forget(c);
    expect(await finish(beforeForget)).toContain("expired");
    expect(asked).toEqual([]);
  } finally {
    await forget(c);
    await server.stop(true);
  }
});
