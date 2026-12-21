import { app, BrowserWindow, ipcMain, Menu, net, protocol, session, shell, type BrowserWindowConstructorOptions, type IpcMainInvokeEvent, type WebContents } from "electron";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { PC_ICONS, type DesktopState, type PcChoice, type PcIcon, type SavedPc } from "../shared/types";
import { ownsServer, startServer, stopServer } from "./linux/server";
import { imageMenuTemplate, menuTemplate } from "./menu";

const LOCAL_ORIGIN = `http://127.0.0.1:${Number(process.env.FABS_PORT ?? 4800)}`;
const LAUNCHER_ORIGIN = "fabs-app://launcher";
const WEB_DIST = join(app.getAppPath(), "dist/web");
const HAS_SERVER = process.platform === "linux" && app.isPackaged;
const LOCAL_WORK_ROOT = process.env.FABS_WORK_ROOT ?? join(homedir(), "FabsBot");
const PERMISSIONS = ["media", "clipboard-sanitized-write", "notifications", "fullscreen"];

app.setName("Fabs Bot");
app.setPath("userData", process.env.FABS_DESKTOP_DATA ?? join(app.getPath("appData"), "Fabs Bot"));
protocol.registerSchemesAsPrivileged([{ scheme: "fabs-app", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const storeFile = () => join(app.getPath("userData"), "pcs.json");
const isPcIcon = (icon: unknown): icon is PcIcon => PC_ICONS.includes(icon as PcIcon);

function readStore(): DesktopState {
  try {
    const state = JSON.parse(readFileSync(storeFile(), "utf8"));
    return {
      pcs: Array.isArray(state.pcs) ? state.pcs : [],
      last: typeof state.last === "string" ? state.last : null,
      localIcon: isPcIcon(state.localIcon) ? state.localIcon : undefined,
    };
  } catch {
    return { pcs: [], last: null };
  }
}

function writeStore(state: DesktopState) {
  writeFileSync(storeFile(), JSON.stringify(state, null, 2), { mode: 0o600 });
}

let launcher: BrowserWindow | null = null;
let pcWindow: BrowserWindow | null = null;
let pcOrigin: string | null = null;

const within = (url: string, origin: string) => url === origin || url.startsWith(`${origin}/`);

function allowedUrl(contents: WebContents, url: string) {
  if (contents === launcher?.webContents) return within(url, LAUNCHER_ORIGIN);
  return !!pcOrigin && within(url, pcOrigin);
}

function openExternal(url: string) {
  if (/^https?:\/\//.test(url)) void shell.openExternal(url);
}

async function askHost(origin: string): Promise<{ workRoot?: string } | null> {
  try {
    const res = await net.fetch(`${origin}/api/host`, { signal: AbortSignal.timeout(3000) });
    const host = await res.json();
    if (res.status === 401 && host.error === "unpaired") return {};
    return res.status === 200 && typeof host.version === "string" && typeof host.workRoot === "string" ? host : null;
  } catch {
    return null;
  }
}

async function drawsOwnTitleBar(origin: string) {
  try {
    const page = await net.fetch(`${origin}/`, { signal: AbortSignal.timeout(3000) });
    return (await page.text()).includes('name="fabs-title-bar" content="sidebar-controls"');
  } catch {
    return false;
  }
}

function titleBarOptions(): BrowserWindowConstructorOptions {
  if (process.platform === "darwin") return { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 16, y: 26 } };
  return { frame: false };
}

function showLauncher(error?: string) {
  if (!launcher) {
    launcher = new BrowserWindow({
      width: 520,
      height: 680,
      title: "Fabs Bot",
      backgroundColor: "#ffffff",
      webPreferences: { preload: join(app.getAppPath(), "dist/desktop/preload.cjs"), sandbox: true, contextIsolation: true },
    });
    launcher.setMenuBarVisibility(false);
    launcher.on("closed", () => (launcher = null));
  }
  void launcher.loadURL(`${LAUNCHER_ORIGIN}/desktop.html${error ? `?error=${encodeURIComponent(error)}` : ""}`);
  launcher.focus();
  pcWindow?.destroy();
  pcWindow = null;
  pcOrigin = null;
}

async function openPc(id: string, url?: string): Promise<string | null> {
  const store = readStore();
  const origin = id === "local" ? LOCAL_ORIGIN : store.pcs.find((pc) => pc.id === id)?.origin;
  if (!origin) return "That PC isn't saved anymore.";
  const host = await askHost(origin);
  if (!host) {
    return id === "local"
      ? "Fabs Bot isn't answering on this PC. Quit the app and open it again, or open one of your other PCs."
      : "Couldn't reach that PC. Check that it's on, running Fabs Bot, and on your tailnet.";
  }
  if (HAS_SERVER && id === "local" && host.workRoot !== LOCAL_WORK_ROOT) {
    return "Another user or profile is already running Fabs Bot on this PC. Quit it there, then open the app again.";
  }
  writeStore({ ...store, last: id });
  const ownTitleBar = await drawsOwnTitleBar(origin);

  const previous = pcWindow;
  pcOrigin = origin;
  pcWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    title: "Fabs Bot",
    backgroundColor: "#ffffff",
    ...(ownTitleBar ? titleBarOptions() : {}),
    webPreferences: {
      preload: join(app.getAppPath(), "dist/desktop/pc-preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      additionalArguments: ownTitleBar ? ["--fabs-title-bar"] : [],
    },
  });
  const opened = pcWindow;
  opened.setMenuBarVisibility(false);
  const sendMaximized = () => opened.webContents.send("pc:maximized", opened.isMaximized());
  opened.on("maximize", sendMaximized);
  opened.on("unmaximize", sendMaximized);
  opened.on("closed", () => {
    if (pcWindow === opened) {
      pcWindow = null;
      pcOrigin = null;
    }
  });
  opened.webContents.on("did-finish-load", () => void session.defaultSession.cookies.flushStore());
  opened.webContents.on("context-menu", (_e, params) => {
    if (params.mediaType !== "image" || !params.hasImageContents || !params.srcURL) return;
    if (!/^(?:https?|data|blob):/i.test(params.srcURL)) return;
    const copy = () => opened.webContents.copyImageAt(params.x, params.y);
    const save = () => opened.webContents.downloadURL(params.srcURL);
    Menu.buildFromTemplate(imageMenuTemplate(copy, save)).popup({ window: opened });
  });
  opened.webContents.on("did-fail-load", (_e, code, _desc, _url, isMainFrame) => {
    if (isMainFrame && code !== -3 && pcWindow === opened) showLauncher("That PC stopped answering.");
  });
  void opened.loadURL(url ?? `${origin}/`);
  previous?.destroy();
  launcher?.close();
  return null;
}

/** A saved PC wins over This PC: the last one opened, else the newest paired. */
function startupPc() {
  const { pcs, last } = readStore();
  if (last && pcs.some((pc) => pc.id === last)) return last;
  return pcs.at(-1)?.id ?? "local";
}

async function addPc(link: string, name: string): Promise<string | null> {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return "Paste the pairing link from the other PC, or its address.";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "Only http and https links work here.";
  if (!(await askHost(url.origin))) return "Couldn't reach that PC. Check that it's on, running Fabs Bot, and on your tailnet.";
  const store = readStore();
  const existing = store.pcs.find((pc) => pc.origin === url.origin);
  const pc: SavedPc = { id: existing?.id ?? randomUUID(), name: name.trim() || existing?.name || url.hostname.split(".")[0]!, origin: url.origin, icon: existing?.icon };
  writeStore({ ...store, pcs: [...store.pcs.filter((p) => p.id !== pc.id), pc] });
  return openPc(pc.id, url.pathname === "/pair" ? url.href : undefined);
}

async function removePc(id: string) {
  const store = readStore();
  const pc = store.pcs.find((p) => p.id === id);
  writeStore({ ...store, pcs: store.pcs.filter((p) => p.id !== id), last: store.last === id ? null : store.last });
  if (pc) await session.defaultSession.clearStorageData({ origin: pc.origin });
}

/** Only the launcher page, in its own window and main frame, may use the desktop bridge. */
function fromLauncher(e: IpcMainInvokeEvent) {
  const frame = e.senderFrame;
  return !!launcher && !!frame && e.sender === launcher.webContents && frame === e.sender.mainFrame && within(frame.url, LAUNCHER_ORIGIN);
}

function fromPcWindow(e: IpcMainInvokeEvent) {
  const frame = e.senderFrame;
  return !!pcWindow && !!pcOrigin && !!frame && e.sender === pcWindow.webContents && frame === e.sender.mainFrame && within(frame.url, pcOrigin);
}

function pcChoices(): PcChoice[] {
  const { pcs, last, localIcon } = readStore();
  const choices = [{ id: "local", name: "This PC", icon: localIcon }, ...pcs.map(({ id, name, icon }) => ({ id, name, icon }))];
  return choices.map((pc) => ({ ...pc, current: pc.id === last }));
}

function setPcIcon(id: string, icon: unknown) {
  if (!isPcIcon(icon)) return;
  const store = readStore();
  if (id === "local") writeStore({ ...store, localIcon: icon });
  else writeStore({ ...store, pcs: store.pcs.map((pc) => (pc.id === id ? { ...pc, icon } : pc)) });
}

function handle(channel: string, fn: (...args: unknown[]) => unknown, allowed = fromLauncher) {
  ipcMain.handle(channel, (e, ...args) => {
    if (!allowed(e)) throw new Error("forbidden");
    return fn(...args);
  });
}

handle("pcs:state", () => readStore());
handle("pcs:open", (id) => openPc(String(id)));
handle("pcs:add", (link, name) => addPc(String(link), String(name ?? "")));
handle("pcs:remove", (id) => removePc(String(id)));
handle("pc:list", () => pcChoices(), fromPcWindow);
handle("pc:open", (id) => openPc(String(id)), fromPcWindow);
handle("pc:icon", (id, icon) => setPcIcon(String(id), icon), fromPcWindow);
handle("pc:manage", () => showLauncher(), fromPcWindow);
handle("pc:minimize", () => pcWindow?.minimize(), fromPcWindow);
handle("pc:toggle-maximize", () => {
  if (pcWindow?.isMaximized()) pcWindow.unmaximize();
  else pcWindow?.maximize();
}, fromPcWindow);
handle("pc:close", () => pcWindow?.close(), fromPcWindow);
handle("pc:is-maximized", () => pcWindow?.isMaximized() ?? false, fromPcWindow);

app.on("web-contents-created", (_e, contents) => {
  contents.on("will-navigate", (e, url) => {
    if (allowedUrl(contents, url)) return;
    e.preventDefault();
    openExternal(url);
  });
  contents.on("will-redirect", (e, url) => {
    if (!allowedUrl(contents, url)) e.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: "deny" };
  });
});

const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();

async function openStartupPc() {
  if (HAS_SERVER) await startServer(async () => !!(await askHost(LOCAL_ORIGIN)));
  const error = await openPc(startupPc());
  if (error) showLauncher(error);
}

let reopen = false;

app.on("second-instance", () => {
  const win = pcWindow ?? launcher;
  reopen = !win;
  if (win?.isMinimized()) win.restore();
  win?.focus();
});

app.on("window-all-closed", () => app.quit());

app.on("will-quit", (e) => {
  if (!ownsServer()) return;
  e.preventDefault();
  reopen = false;
  void stopServer().then(() => (reopen ? openStartupPc() : app.quit()));
});

app.whenReady().then(async () => {
  if (!primary) return;
  protocol.handle("fabs-app", (req) => {
    const url = new URL(req.url);
    const file = resolve(WEB_DIST, `.${decodeURIComponent(url.pathname)}`);
    if (url.host !== "launcher" || !file.startsWith(WEB_DIST + sep) || !existsSync(file)) return new Response("not found", { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  const allowPermission = (contents: WebContents | null, permission: string, url: string) =>
    !!contents && contents !== launcher?.webContents && !!pcOrigin && within(url, pcOrigin) && PERMISSIONS.includes(permission);
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) =>
    callback(allowPermission(contents, permission, details.requestingUrl) && !("mediaTypes" in details && details.mediaTypes?.includes("video"))),
  );
  session.defaultSession.setPermissionCheckHandler(
    (contents, permission, origin, details) => allowPermission(contents, permission, origin) && details.mediaType !== "video",
  );
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(process.platform, () => showLauncher())));

  await openStartupPc();
});
