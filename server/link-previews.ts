import dns from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import os from "node:os";
import { decodeNamedCharacterReference } from "decode-named-character-reference";
import { atMost } from "../shared/atMost";
import { linksIn, webAddress } from "../shared/links";
import type { LinkPreview, Message } from "../shared/types";

const LOOKUP_MS = 6_000;
const REDIRECTS_MAX = 3;
const RUNNING_MAX = 4;
const PAGE_MAX_BYTES = 512 * 1024;
const ICON_MAX_BYTES = 128 * 1024;
const PICTURE_MAX_BYTES = 1024 * 1024;
const TITLE_MAX = 200;
const TEXT_MAX = 400;
const KEEP_MS = 6 * 60 * 60_000;
const KEEP_FAILED_MS = 10 * 60_000;
const KEPT_MAX = 500;
const KEPT_MAX_BYTES = 32 * 1024 * 1024;
const CLIENT = "Mozilla/5.0 (compatible; LinkPreview/1.0)";

const NOT_PUBLIC = [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.88.99.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "224.0.0.0/3",
  "2001::/23",
  "2001:db8::/32",
  "2002::/16",
  "3fff::/20",
];
const PUBLIC_V6 = "2000::/3";

const PICTURE_TYPES: [string, RegExp][] = [
  ["image/png", /^\x89PNG\r\n\x1a\n/],
  ["image/jpeg", /^\xff\xd8\xff/],
  ["image/gif", /^GIF8[79]a/],
  ["image/webp", /^RIFF[^]{4}WEBP/],
];
const ICON_TYPES: [string, RegExp][] = [...PICTURE_TYPES, ["image/x-icon", /^\0\0\x01\0/]];

interface Picture {
  type: string;
  bytes: Buffer<ArrayBuffer>;
}
type Found = Omit<LinkPreview, "picture"> & { picture?: Picture };

const familyOf = (address: string) => (isIP(address) === 6 ? "ipv6" : "ipv4");

function inNetworks(address: string, networks: string[]) {
  const list = new BlockList();
  for (const network of networks) {
    const [start, bits] = network.split("/");
    list.addSubnet(start!, Number(bits), familyOf(start!));
  }
  return list.check(address, familyOf(address));
}

const ownNetworks = () => Object.values(os.networkInterfaces()).flatMap((all) => (all ?? []).flatMap((one) => one.cidr ?? []));

export function isPublicAddress(address: string) {
  if (!isIP(address)) return false;
  if (familyOf(address) === "ipv6" && !inNetworks(address, [PUBLIC_V6])) return false;
  return !inNetworks(address, [...NOT_PUBLIC, ...ownNetworks()]);
}

async function publicAddress(hostname: string, stop: AbortSignal) {
  stop.throwIfAborted();
  const stopped = new Promise<never>((_, reject) => stop.addEventListener("abort", () => reject(stop.reason), { once: true }));
  const found = await Promise.race([dns.lookup(hostname.replace(/^\[|\]$/g, ""), { all: true }), stopped]);
  const address = found.map((one) => one.address).find(isPublicAddress);
  if (!address) throw new Error("not on the public internet");
  return address;
}

async function ask(link: string, accept: string, stop: AbortSignal) {
  let next = link;
  for (let redirects = 0; redirects <= REDIRECTS_MAX; redirects++) {
    const url = webAddress(next);
    if (!url) throw new Error("not a plain web address");
    const address = await publicAddress(url.hostname, stop);
    const host = familyOf(address) === "ipv6" ? `[${address}]` : address;
    const res = await fetch(`${url.protocol}//${host}${url.pathname}${url.search}`, {
      headers: { host: url.host, accept, "accept-encoding": "identity", "user-agent": CLIENT },
      tls: { serverName: url.hostname },
      redirect: "manual",
      decompress: false,
      keepalive: false,
      signal: stop,
    });
    const moved = res.status >= 300 && res.status < 400 && res.headers.get("location");
    if (!moved) {
      if (!res.ok || (res.headers.get("content-encoding") ?? "identity") !== "identity") throw new Error("no usable answer");
      return { url, res };
    }
    void res.body?.cancel().catch(() => {});
    next = new URL(moved, url).href;
  }
  throw new Error("too many redirects");
}

async function read(res: Response, max: number) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    chunks.push(chunk);
    size += chunk.length;
    if (size > max) break;
  }
  return Buffer.concat(chunks);
}

async function askPicture(link: string, base: URL, types: [string, RegExp][], max: number, stop: AbortSignal): Promise<Picture | undefined> {
  try {
    const { res } = await ask(new URL(link, base).href, "image/*", stop);
    const bytes = await read(res, max);
    const start = bytes.toString("latin1", 0, 16);
    const type = types.find(([, signature]) => signature.test(start))?.[0];
    return type && bytes.length <= max ? { type, bytes } : undefined;
  } catch {
    return undefined;
  }
}

function decode(text: string) {
  return text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (whole, hex?: string, decimal?: string, name?: string) => {
    if (name) return decodeNamedCharacterReference(name) || whole;
    const code = hex ? parseInt(hex, 16) : Number(decimal);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

const plain = (text: string | undefined, max: number) => decode(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);

function pageText(bytes: Buffer, contentType: string) {
  const charset = /charset\s*=\s*["']?([\w-]+)/i.exec(`${contentType} ${bytes.toString("latin1", 0, 1024)}`)?.[1];
  try {
    return new TextDecoder(charset as Bun.Encoding).decode(bytes);
  } catch {
    return bytes.toString("utf8");
  }
}

export function readPage(html: string) {
  const meta = new Map<string, string>();
  const icons: string[] = [];
  let title = "";
  let titleRead = false;
  new HTMLRewriter()
    .on("title", {
      text(piece) {
        if (!titleRead) title += piece.text;
        titleRead ||= piece.lastInTextNode;
      },
    })
    .on("meta[content]", {
      element(tag) {
        const name = (tag.getAttribute("property") ?? tag.getAttribute("name") ?? "").toLowerCase();
        if (!meta.has(name)) meta.set(name, tag.getAttribute("content") ?? "");
      },
    })
    .on("link[rel][href]", {
      element(tag) {
        const isIcon = tag.getAttribute("rel")!.toLowerCase().split(/\s+/).includes("icon");
        const isSvg = /svg/i.test(`${tag.getAttribute("type")} ${tag.getAttribute("href")}`);
        if (isIcon && !isSvg) icons.push(decode(tag.getAttribute("href")!));
      },
    })
    .transform(html);
  return {
    title: plain(meta.get("og:title") || title, TITLE_MAX),
    text: plain(meta.get("og:description") || meta.get("description"), TEXT_MAX),
    picture: decode(meta.get("og:image") || meta.get("twitter:image") || ""),
    icon: icons[0],
  };
}

async function look(link: string): Promise<Found | null> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), LOOKUP_MS);
  try {
    const { url, res } = await ask(link, "text/html", stop.signal);
    const type = res.headers.get("content-type") ?? "";
    if (!/^(text\/html|application\/xhtml\+xml)\b/i.test(type)) return null;
    const page = readPage(pageText((await read(res, PAGE_MAX_BYTES)).subarray(0, PAGE_MAX_BYTES), type));
    if (!page.title) return null;
    const askIcon = (address: string) => askPicture(address, url, ICON_TYPES, ICON_MAX_BYTES, stop.signal);
    const siteIcon = async () => (page.icon && (await askIcon(page.icon))) || askIcon("/favicon.ico");
    const [icon, picture] = await Promise.all([
      siteIcon(),
      page.picture ? askPicture(page.picture, url, PICTURE_TYPES, PICTURE_MAX_BYTES, stop.signal) : undefined,
    ]);
    return {
      title: page.title,
      text: page.text,
      site: url.host,
      path: url.pathname === "/" ? "" : url.pathname,
      icon: icon && `data:${icon.type};base64,${icon.bytes.toString("base64")}`,
      picture,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
}

const kept = new Map<string, { until: number; bytes: number; found: Promise<Found | null> }>();
const inTurn = atMost(RUNNING_MAX);

function dropOldest() {
  let bytes = 0;
  for (const entry of kept.values()) bytes += entry.bytes;
  for (const [link, entry] of kept) {
    if (kept.size <= KEPT_MAX && bytes <= KEPT_MAX_BYTES) return;
    kept.delete(link);
    bytes -= entry.bytes;
  }
}

export function lookUp(link: string): Promise<Found | null> {
  const before = kept.get(link);
  if (before && before.until > Date.now()) return before.found;
  const entry = { until: Infinity, bytes: 0, found: inTurn(() => look(link)) };
  kept.delete(link);
  kept.set(link, entry);
  void entry.found.then((found) => {
    entry.until = Date.now() + (found ? KEEP_MS : KEEP_FAILED_MS);
    entry.bytes = (found?.icon?.length ?? 0) + (found?.picture?.bytes.length ?? 0);
    dropOldest();
  });
  return entry.found;
}

const isLinkOf = (m: Message, link: string) =>
  m.author === "bot" && m.status !== "streaming" && m.parts.some((part) => part.type === "text" && linksIn(part.text).includes(link));

export async function linkPreview(m: Message | null, link: string, wantsPicture: boolean): Promise<Response> {
  if (!m || !webAddress(link) || !isLinkOf(m, link)) return Response.json({ error: "not found" }, { status: 404 });
  const found = await lookUp(link.split("#")[0]!);
  if (!wantsPicture) return Response.json(found && { ...found, picture: !!found.picture });
  if (!found?.picture) return Response.json({ error: "not found" }, { status: 404 });
  return new Response(found.picture.bytes, {
    headers: {
      "content-type": found.picture.type,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cache-Control": "private, max-age=3600",
    },
  });
}
