import { copyFileSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import type { MessagePart } from "../shared/types";
import { FILES_DIR } from "./config";
import * as db from "./db";
import { clip } from "./providers/spawn";

const visualTokensCss = readFileSync(new URL("./visual-tokens.css", import.meta.url), "utf8");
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

export function storeVisualFile(botId: string, threadId: string, rawPath: string, title?: string, wide?: boolean): HtmlPart {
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
  const name = basename(full);
  const f = db.addFile({ thread_id: threadId, bot_id: botId, path: "", name, size: stat.size });
  const stored = join(FILES_DIR, f.id);
  try {
    copyFileSync(full, stored);
    db.db.query("UPDATE files SET path = ? WHERE id = ?").run(stored, f.id);
  } catch (e) {
    db.db.query("DELETE FROM files WHERE id = ?").run(f.id);
    throw e;
  }
  const cleanTitle = typeof title === "string" && title.trim() ? clip(title.trim(), 120) : defaultVisualTitle(name);
  return wide ? { type: "html", fileId: f.id, title: cleanTitle, wide: true } : { type: "html", fileId: f.id, title: cleanTitle };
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
  return /^(?:<!doctype\s+html\b|<html(?:\s|>)|<head(?:\s|>)|<body(?:\s|>))/i.test(head);
}

type IconNode = [string, Record<string, string | number>];

const req = createRequire(import.meta.url);
const LUCIDE_DIR = (() => {
  try {
    return join(dirname(req.resolve("lucide-react/package.json")), "dist/esm/icons");
  } catch {
    return null;
  }
})();

const LUCIDE_NAMES: Set<string> = (() => {
  if (!LUCIDE_DIR) return new Set();
  try {
    return new Set(readdirSync(LUCIDE_DIR).filter((f) => f.endsWith(".mjs")).map((f) => f.slice(0, -4)));
  } catch {
    return new Set();
  }
})();

const iconCache = new Map<string, IconNode[] | null>();

function loadLucideIcon(name: string, depth = 0): IconNode[] | null {
  if (!LUCIDE_DIR || depth > 2 || !LUCIDE_NAMES.has(name)) return null;
  if (iconCache.has(name)) return iconCache.get(name)!;
  const file = join(LUCIDE_DIR, `${name}.mjs`);
  try {
    const src = readFileSync(file, "utf8");
    const alias = /export\s*\{\s*default\s*\}\s*from\s*'\.\/([a-z0-9-]+)\.mjs'/.exec(src);
    if (alias) {
      const resolved = loadLucideIcon(alias[1]!, depth + 1);
      iconCache.set(name, resolved);
      return resolved;
    }
    const match = /const __iconData = (\{[\s\S]*?\n\});/.exec(src);
    if (!match) {
      iconCache.set(name, null);
      return null;
    }
    const parsed = JSON.parse(match[1]!.replace(/([{,]\s*)([a-zA-Z0-9_]+):/g, '$1"$2":')) as { node?: IconNode[] };
    const nodes = Array.isArray(parsed.node)
      ? parsed.node.map(([tag, attrs]): IconNode => {
          const clean: Record<string, string | number> = {};
          for (const [k, v] of Object.entries(attrs ?? {})) {
            if (k !== "key") clean[k] = v;
          }
          return [tag, clean];
        })
      : null;
    iconCache.set(name, nodes);
    return nodes;
  } catch {
    iconCache.set(name, null);
    return null;
  }
}

function collectLucideIcons(html: string): Record<string, IconNode[]> {
  if (!LUCIDE_NAMES.size || (!html.includes("data-lucide") && !html.includes("lucide"))) return {};
  const names = new Set<string>();
  for (const m of html.matchAll(/data-lucide\s*=\s*["']([a-z0-9-]+)["']/gi)) {
    const n = m[1]!.toLowerCase();
    if (LUCIDE_NAMES.has(n)) names.add(n);
  }
  if (html.includes("createIcons")) {
    for (const m of html.matchAll(/["']([a-z][a-z0-9-]*)["']/g)) {
      if (names.size >= 64) break;
      const n = m[1]!;
      if (LUCIDE_NAMES.has(n)) names.add(n);
    }
  }
  const icons: Record<string, IconNode[]> = {};
  for (const name of names) {
    if (Object.keys(icons).length >= 64) break;
    const nodes = loadLucideIcon(name);
    if (nodes) icons[name] = nodes;
  }
  return icons;
}

function iconsTag(html: string): string {
  const icons = collectLucideIcons(html);
  if (!Object.keys(icons).length) return "";
  const safeJson = JSON.stringify(icons).replace(/<\//g, "<\\/");
  return `<script id="__fabs_icons" type="application/json">${safeJson}</script>`;
}

export function wrapVisualHtml(html: string, dark: boolean): string {
  const theme = dark ? "dark" : "light";
  const icons = iconsTag(html);
  const scriptTag = `${icons}<script>${visualRuntimeJs}</script>`;
  if (!isFullHtmlDocument(html)) {
    const attrs = dark ? ' class="dark" data-theme="dark" data-fabs-fragment="1"' : ' data-theme="light" data-fabs-fragment="1"';
    return `<!doctype html><html lang="en"${attrs}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${visualTokensCss}\n${visualFragmentCss}</style>${scriptTag}</head><body><div id="__fabs_root">${html}</div></body></html>`;
  }
  const initTheme = `<script>document.documentElement.dataset.theme=${JSON.stringify(theme)};</script>`;
  const inject = `<style>${visualTokensCss}</style>${initTheme}${scriptTag}`;
  const headMatch = /<head(?:\s[^>]*)?>/i.exec(html);
  if (headMatch) {
    const at = headMatch.index + headMatch[0].length;
    return html.slice(0, at) + inject + html.slice(at);
  }
  const htmlMatch = /<html(?:\s[^>]*)?>/i.exec(html);
  if (htmlMatch) {
    const at = htmlMatch.index + htmlMatch[0].length;
    return `${html.slice(0, at)}<head>${inject}</head>${html.slice(at)}`;
  }
  const doctypeMatch = /<!doctype\s+html[^>]*>/i.exec(html);
  if (doctypeMatch) {
    const at = doctypeMatch.index + doctypeMatch[0].length;
    return `${html.slice(0, at)}${inject}${html.slice(at)}`;
  }
  return inject + html;
}
