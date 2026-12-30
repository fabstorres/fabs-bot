import { isUtf8 } from "node:buffer";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, isAbsolute, join, resolve } from "node:path";
import type { MessagePart } from "../shared/types";
import { FILES_DIR } from "./config";
import * as db from "./db";
import { clip } from "./providers/spawn";

const FIGTREE_NOTICE = "/* Figtree, Copyright 2022 The Figtree Project Authors, SIL Open Font License 1.1, https://openfontlicense.org */";

function figtreeFontFaces(): string {
  const css = readFileSync(Bun.resolveSync("@fontsource-variable/figtree/wght.css", import.meta.dir), "utf8");
  return css.replace(/url\(\.\/files\/([\w-]+\.woff2)\)/g, (_, file: string) => {
    const font = readFileSync(Bun.resolveSync(`@fontsource-variable/figtree/files/${file}`, import.meta.dir));
    return `url(data:font/woff2;base64,${font.toString("base64")})`;
  });
}

const visualTokensCss = `${FIGTREE_NOTICE}\n${figtreeFontFaces()}\n${readFileSync(new URL("./visual-tokens.css", import.meta.url), "utf8")}`;
const visualFragmentCss = readFileSync(new URL("./visual-fragment.css", import.meta.url), "utf8");
const visualRuntimeJs = readFileSync(new URL("./visual-runtime.js", import.meta.url), "utf8");

export const VISUAL_MAX_BYTES = 1024 * 1024;

export type HtmlPart = Extract<MessagePart, { type: "html" }>;

export class VisualError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function isHtmlFilename(name: string): boolean {
  const ext = extname(name).toLowerCase();
  return ext === ".html" || ext === ".htm";
}

export function defaultVisualTitle(filename: string): string {
  const stem = basename(filename, extname(filename)).replace(/[-_]+/g, " ").trim();
  if (!stem) return "Visual";
  return clip(stem.replace(/^[a-z]/, (c) => c.toUpperCase()), 120);
}

export function formatVisualPart(part: HtmlPart): string {
  return `[visual: ${part.title} at ${db.getFile(part.fileId)?.path ?? "(missing)"}]`;
}

export function storeVisualFile(botId: string, threadId: string, rawPath: string, title?: string, wide?: boolean, page?: boolean): HtmlPart {
  const trimmed = typeof rawPath === "string" ? rawPath.trim() : "";
  if (!trimmed) throw new VisualError("bad_path", "Pass path: the HTML file to show.");
  const bot = db.getBot(botId);
  if (!bot) throw new VisualError("unknown_bot", "Bot no longer exists.");
  const full = isAbsolute(trimmed) ? trimmed : resolve(bot.cwd, trimmed);
  let stat;
  try {
    if (!existsSync(full)) throw new VisualError("no_file", `No file at ${full}`);
    stat = statSync(full);
  } catch (e) {
    if (e instanceof VisualError) throw e;
    throw new VisualError("no_file", `No file at ${full}`);
  }
  if (!stat.isFile()) throw new VisualError("no_file", `No file at ${full}`);
  if (!isHtmlFilename(full)) {
    throw new VisualError("not_html", "Only .html and .htm files can be shown as visuals. Use share_file for other files.");
  }
  if (stat.size > VISUAL_MAX_BYTES) {
    throw new VisualError("file_too_large", "HTML visual is over 1 MB. Make it smaller, or share it with share_file.");
  }
  const bytes = readFileSync(full);
  if (!isUtf8(bytes)) {
    throw new VisualError("not_utf8", "HTML visual must be saved as UTF-8. Re-save the file as UTF-8 and try again.");
  }
  const name = basename(full);
  const f = db.addFile({ thread_id: threadId, bot_id: botId, path: "", name, size: bytes.byteLength });
  const stored = join(FILES_DIR, f.id);
  try {
    writeFileSync(stored, bytes);
    db.db.query("UPDATE files SET path = ? WHERE id = ?").run(stored, f.id);
  } catch (e) {
    db.db.query("DELETE FROM files WHERE id = ?").run(f.id);
    throw e;
  }
  const cleanTitle = typeof title === "string" && title.trim() ? clip(title.trim(), 120) : defaultVisualTitle(name);
  const part: HtmlPart = { type: "html", fileId: f.id, title: cleanTitle };
  if (page) return { ...part, page: true };
  return wide ? { ...part, wide: true } : part;
}

export function resolveVisualizeMarker(payload: string, botId: string, threadId: string): HtmlPart | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  if (typeof obj.path !== "string") return null;
  const title = typeof obj.title === "string" ? obj.title : undefined;
  const wide = obj.mode === "wide" || obj.wide === true;
  try {
    return storeVisualFile(botId, threadId, obj.path, title, wide);
  } catch {
    return null;
  }
}

const CDN_HOSTS =
  "https://cdnjs.cloudflare.com https://esm.sh https://cdn.jsdelivr.net https://unpkg.com https://persistent.oaistatic.com/plugins/visualize/";
const CDN_STYLES = `${CDN_HOSTS} https://fonts.googleapis.com https://fonts.bunny.net`;
const CDN_FONTS = `${CDN_HOSTS} https://fonts.gstatic.com https://fonts.bunny.net`;

export const VISUAL_CSP = [
  "default-src 'none'",
  `script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' ${CDN_HOSTS}`,
  `style-src 'unsafe-inline' ${CDN_STYLES}`,
  `font-src data: ${CDN_FONTS}`,
  `img-src data: blob: ${CDN_HOSTS}`,
  `media-src data: blob: ${CDN_HOSTS}`,
  "worker-src blob:",
  "connect-src blob: data:",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
  "sandbox allow-scripts",
].join("; ");

export function visualHeaders(): Record<string, string> {
  return {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": VISUAL_CSP,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
  };
}

export function isFullHtmlDocument(html: string): boolean {
  const head = html.replace(/^\uFEFF/, "").replace(/^(?:\s|<!--[\s\S]*?-->)*/, "");
  return /^(?:<!doctype\b|<html(?:\s|>)|<head(?:\s|>)|<body(?:\s|>))/i.test(head);
}

type IconNode = [string, Record<string, string | number>];
type IconModule = { __iconData?: { node?: IconNode[] } };

const iconCache = new Map<string, IconNode[] | null>();

async function loadLucideIcon(name: string): Promise<IconNode[] | null> {
  if (!/^[a-z0-9-]+$/.test(name)) return null;
  if (iconCache.has(name)) return iconCache.get(name)!;
  try {
    const mod = (await import(`lucide-react/dist/esm/icons/${name}.mjs`)) as IconModule;
    const raw = mod.__iconData?.node;
    const nodes = Array.isArray(raw)
      ? raw.map(([tag, attrs]): IconNode => {
          const rest = { ...attrs };
          delete rest.key;
          return [tag, rest];
        })
      : null;
    iconCache.set(name, nodes);
    return nodes;
  } catch {
    iconCache.set(name, null);
    return null;
  }
}

async function iconsTag(html: string): Promise<string> {
  if (!html.includes("data-lucide")) return "";
  const names = new Set<string>();
  for (const m of html.matchAll(/data-lucide\s*=\s*["']([a-z0-9-]+)["']/gi)) {
    if (names.size >= 64) break;
    names.add(m[1]!.toLowerCase());
  }
  const icons: Record<string, IconNode[]> = {};
  for (const name of names) {
    const nodes = await loadLucideIcon(name);
    if (nodes) icons[name] = nodes;
  }
  if (!Object.keys(icons).length) return "";
  return `<script id="__fabs_icons" type="application/json">${JSON.stringify(icons).replace(/<\//g, "<\\/")}</script>`;
}

const DOC_GAP = String.raw`(?:\s|<!--[\s\S]*?-->)*`;
const TAG_ATTRS = String.raw`(?:\s(?:[^>"']|"[^"]*"|'[^']*')*)?`;
const DOC_HEAD_RE = new RegExp(
  `^${DOC_GAP}(?:(<!doctype\\b(?:[^>"']|"[^"]*"|'[^']*')*>)${DOC_GAP})?(?:<html${TAG_ATTRS}>${DOC_GAP})?(?:<head${TAG_ATTRS}>)?`,
  "i",
);

export async function wrapVisualHtml(html: string, dark: boolean): Promise<string> {
  const theme = dark ? "dark" : "light";
  const icons = await iconsTag(html);
  const scriptTag = `${icons}<script>${visualRuntimeJs}</script>`;
  if (!isFullHtmlDocument(html)) {
    const attrs = dark ? ' class="dark" data-theme="dark" data-fabs-fragment="1"' : ' data-theme="light" data-fabs-fragment="1"';
    return `<!doctype html><html lang="en"${attrs}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${visualTokensCss}\n${visualFragmentCss}</style>${scriptTag}</head><body><div id="__fabs_root">${html}</div></body></html>`;
  }
  const initTheme = `<script>document.documentElement.dataset.theme=${JSON.stringify(theme)};</script>`;
  const inject = `<style>${visualTokensCss}</style>${initTheme}${scriptTag}`;
  const bom = html.startsWith("\uFEFF") ? "\uFEFF" : "";
  const src = bom ? html.slice(1) : html;
  const match = DOC_HEAD_RE.exec(src);
  const at = match?.[0].length ?? 0;
  const doctype = match?.[1] ? "" : "<!doctype html>";
  return bom + doctype + src.slice(0, at) + inject + src.slice(at);
}
