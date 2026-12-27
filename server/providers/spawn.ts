import { constants, homedir } from "node:os";
import { join } from "node:path";
import { loginShellPath, mergePath } from "./login-shell";

const home = homedir();
/** Make CLIs installed in user-local dirs reachable even when we run as a service with a bare PATH. */
const extraPath = [
  join(home, ".local/bin"),
  join(home, ".bun/bin"),
  join(home, ".local/share/pnpm"),
  join(home, ".npm-global/bin"),
  join(home, ".cargo/bin"),
  "/usr/local/bin",
  "/opt/homebrew/bin",
];
const shellPath = loginShellPath();
if (!shellPath) console.warn("  could not read PATH from your login shell; agent CLIs use the inherited PATH");
export const childEnv: Record<string, string> = {
  ...(process.env as Record<string, string>),
  PATH: mergePath(shellPath, process.env.PATH, ...extraPath),
};

export function which(bin: string): string | null {
  return Bun.which(bin, { PATH: childEnv.PATH });
}

const running = new Set<Bun.Subprocess>();
const groupLeaders = new WeakSet<Bun.Subprocess>();

function track<T extends Bun.Subprocess>(proc: T): T {
  running.add(proc);
  void proc.exited.then(() => running.delete(proc));
  return proc;
}

export function signalCli(proc: Bun.Subprocess, signal: NodeJS.Signals) {
  if (!groupLeaders.has(proc)) return proc.kill(signal);
  try {
    process.kill(-proc.pid, signal);
  } catch {}
}

export class ServerStopping extends Error {}

let stopping = false;
const stopped = Promise.withResolvers<void>();
let clisMayStart: Promise<unknown> = Promise.resolve();
const STOPPED_BEFORE_START = { code: 128 + constants.signals.SIGTERM, stderr: "" };

export function startClisAfter(done: Promise<unknown>) {
  clisMayStart = done;
}

function waitToStart() {
  return Promise.race([clisMayStart, stopped.promise]);
}

function findCli(name: string): string {
  if (stopping) throw new ServerStopping("Fabs Bot is stopping.");
  const bin = which(name);
  if (!bin) throw new Error(`${name} is not installed or not on PATH`);
  return bin;
}

export function killClis(signal: NodeJS.Signals) {
  stopping = true;
  stopped.resolve();
  return Promise.all(
    [...running].map((proc) => {
      signalCli(proc, signal);
      return proc.exited;
    }),
  );
}

export async function spawnGroup(cmd: string[], o: { cwd: string; signal: AbortSignal; env?: Record<string, string> }) {
  await waitToStart();
  if (o.signal.aborted) return null;
  const bin = findCli(cmd[0]!);
  const proc = Bun.spawn([bin, ...cmd.slice(1)], { cwd: o.cwd, env: { ...childEnv, ...o.env }, stdin: "pipe", stdout: "pipe", stderr: "pipe", detached: true });
  groupLeaders.add(proc);
  return track(proc);
}

export interface SpawnLinesOptions {
  cmd: string[];
  cwd: string;
  stdin?: string;
  signal: AbortSignal;
  env?: Record<string, string>;
  onLine: (line: string) => void;
}

/** Spawn a CLI, feed it stdin, and call onLine for each stdout line. Resolves with exit code + stderr tail. */
export async function spawnLines(o: SpawnLinesOptions): Promise<{ code: number; stderr: string }> {
  await waitToStart();
  if (o.signal.aborted) return STOPPED_BEFORE_START;
  const bin = findCli(o.cmd[0]!);
  const proc = track(
    Bun.spawn([bin, ...o.cmd.slice(1)], {
      cwd: o.cwd,
      env: { ...childEnv, ...o.env },
      stdin: o.stdin !== undefined ? "pipe" : "ignore",
      stdout: "pipe",
      stderr: "pipe",
    }),
  );
  let force: ReturnType<typeof setTimeout> | undefined;
  const kill = () => {
    proc.kill("SIGTERM");
    force = setTimeout(() => proc.kill("SIGKILL"), 3000);
  };
  o.signal.addEventListener("abort", kill, { once: true });
  if (o.signal.aborted) kill();

  if (o.stdin !== undefined && proc.stdin) {
    proc.stdin.write(o.stdin);
    await proc.stdin.end();
  }

  let stderr = "";
  const errPump = (async () => {
    for await (const chunk of proc.stderr as ReadableStream<Uint8Array>) {
      stderr = (stderr + new TextDecoder().decode(chunk)).slice(-4000);
    }
  })();

  const decoder = new TextDecoder();
  let buf = "";
  for await (const chunk of proc.stdout as ReadableStream<Uint8Array>) {
    buf += decoder.decode(chunk, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) o.onLine(line);
    }
  }
  if (buf.trim()) o.onLine(buf.trim());
  const code = await proc.exited;
  clearTimeout(force);
  await errPump;
  o.signal.removeEventListener("abort", kill);
  return { code, stderr };
}

export interface JsonSessionOptions {
  cmd: string[];
  cwd: string;
  env?: Record<string, string>;
  signal: AbortSignal;
  start(send: (msg: unknown) => void): void;
  onMessage(msg: any, send: (msg: unknown) => void, finish: () => void): void;
}

export async function jsonSession(o: JsonSessionOptions): Promise<{ code: number; stderr: string }> {
  await waitToStart();
  if (o.signal.aborted) return STOPPED_BEFORE_START;
  const bin = findCli(o.cmd[0]!);
  const proc = track(Bun.spawn([bin, ...o.cmd.slice(1)], { cwd: o.cwd, env: { ...childEnv, ...o.env }, stdin: "pipe", stdout: "pipe", stderr: "pipe" }));
  let open = true;
  const send = (msg: unknown) => {
    if (!open) return;
    proc.stdin.write(JSON.stringify(msg) + "\n");
    void proc.stdin.flush();
  };
  const finish = () => {
    if (!open) return;
    open = false;
    void proc.stdin.end();
  };
  const kill = () => {
    finish();
    proc.kill("SIGKILL");
  };
  o.signal.addEventListener("abort", kill, { once: true });
  if (o.signal.aborted) kill();
  o.start(send);

  let stderr = "";
  const errPump = (async () => {
    for await (const chunk of proc.stderr as ReadableStream<Uint8Array>) stderr = (stderr + new TextDecoder().decode(chunk)).slice(-4000);
  })();
  const decoder = new TextDecoder();
  let buf = "";
  for await (const chunk of proc.stdout as ReadableStream<Uint8Array>) {
    buf += decoder.decode(chunk, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const msg = parseJson(buf.slice(0, nl));
      buf = buf.slice(nl + 1);
      if (msg) o.onMessage(msg, send, finish);
    }
  }
  const code = await proc.exited;
  await errPump;
  o.signal.removeEventListener("abort", kill);
  return { code, stderr };
}

export const tokenCount = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

export function parseJson(line: string): any | null {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

export function clip(s: string, n = 120): string {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? one.slice(0, n - 1) + "…" : one;
}

/** One-line human summary of a tool call input. */
export function summarizeToolInput(name: string, input: any, scrub?: (s: string) => string): string {
  const safeClip = (s: string) => clip(scrub ? scrub(s) : s);
  if (!input || typeof input !== "object") return "";
  if (typeof input.bot === "string" && typeof input.message === "string") return safeClip(`${input.bot}: ${input.message}`);
  if (/screen_type$/.test(name ?? "")) return safeClip(`into ${input.ref ?? input.selector ?? "the focused field"}`);
  if (/computer_type$/.test(name ?? "")) return "into the focused field";
  if (/schedule_routine$/.test(name ?? "") && typeof input.name === "string" && input.name.trim()) return safeClip(`routine: ${input.name.trim()}`);
  const pick =
    input.command ?? input.cmd ?? input.file_path ?? input.path ?? input.paths ?? input.pattern ?? input.query ?? input.url ??
    input.description ?? input.prompt ?? input.message ?? input.bot ?? input.title ?? input.reason ?? input.key ?? input.ref ?? input.selector;
  if (typeof pick === "string") return safeClip(pick);
  if (Array.isArray(pick)) return safeClip(pick.join(" "));
  const json = JSON.stringify(input);
  return json === "{}" ? "" : safeClip(json);
}

const APPROVAL_MAX = 10_000;

export function approvalText(input: unknown): string {
  const { command, file_path, path, url } = (input ?? {}) as Record<string, unknown>;
  const value = command ?? file_path ?? path ?? url ?? input ?? {};
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > APPROVAL_MAX ? `${text.slice(0, APPROVAL_MAX)}\n… ${text.length - APPROVAL_MAX} more characters not shown` : text;
}

export function unwrapToolCall(server: string, tool: string, input: any, scrub?: (s: string) => string): { name: string; summary: string } {
  const inner = server === "fabsbot" && tool === "tool_call" && typeof input?.name === "string" ? input.name.trim() : "";
  if (inner) {
    const display = clip(scrub ? scrub(inner) : inner, 80);
    return { name: `fabsbot · ${display}`, summary: summarizeToolInput(inner, input.arguments, scrub) };
  }
  return { name: `${server} · ${tool}`, summary: summarizeToolInput(tool, input, scrub) };
}
