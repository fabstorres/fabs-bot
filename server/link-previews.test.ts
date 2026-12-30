import { afterEach, beforeEach, expect, jest, spyOn, test } from "bun:test";
import dns from "node:dns/promises";
import os from "node:os";
import type { Message } from "../shared/types";
import { isPublicAddress, linkPreview, readPage } from "./link-previews";

const SITE = "93.184.215.14";
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const HOME = "<title>Home router</title>";

let names: Record<string, string[]>;
let pages: Record<string, () => Response>;
let connected: string[];
let asked: Headers[];
let spies: { mockRestore(): void }[];

const page = (body: string, headers = {}) => () => new Response(body, { headers: { "content-type": "text/html", ...headers } });
const moved = (location: string) => () => new Response(null, { status: 302, headers: { location } });

beforeEach(() => {
  names = {};
  pages = {};
  connected = [];
  asked = [];
  spies = [
    spyOn(dns, "lookup").mockImplementation((async (name: string) => {
      const next = names[name]?.shift();
      if (!next) throw new Error("ENOTFOUND");
      return [{ address: next, family: next.includes(":") ? 6 : 4 }];
    }) as unknown as typeof dns.lookup),
    spyOn(globalThis, "fetch").mockImplementation((async (to: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      const { host, pathname } = new URL(to);
      connected.push(host);
      asked.push(headers);
      return (pages[headers.get("host") + pathname] ?? (() => new Response("", { status: 404 })))();
    }) as unknown as typeof fetch),
  ];
});
afterEach(() => spies.forEach((spy) => spy.mockRestore()));

const always = (address: string) => Array<string>(20).fill(address);
const said = (text: string, change: Partial<Message> = {}) =>
  ({ id: "m", threadId: "t", seq: 1, author: "bot", botId: "b", fromBotId: null, status: "done", createdAt: 0, parts: [{ type: "text", text }], ...change }) as Message;
const preview = async (link: string) => (await linkPreview(said(`<${link}>`), link, false)).json();

test("only addresses on the public internet are allowed", () => {
  const refused = [
    "0.0.0.0", "10.0.0.1", "100.64.0.1", "100.100.100.100", "100.127.255.254", "127.0.0.1", "127.255.255.254", "169.254.169.254",
    "172.16.0.1", "172.31.255.255", "192.0.0.8", "192.0.2.1", "192.88.99.1", "192.168.1.1", "198.18.0.1", "198.19.255.255",
    "198.51.100.1", "203.0.113.1", "224.0.0.251", "240.0.0.1", "255.255.255.255",
    "::", "::1", "::127.0.0.1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:192.168.1.1", "::ffff:100.100.100.100", "::ffff:8.8.8.8",
    "64:ff9b::a00:1", "64:ff9b:1::1", "100::1", "2001::1", "2001:db8::1", "2002:7f00:1::", "2002:c0a8:101::1", "3fff::1",
    "fc00::1", "fd12:3456::1", "fd7a:115c:a1e0::1", "fe80::1", "fe80::1%eth0", "fec0::1", "ff02::1",
    "", "localhost", "example.com",
  ];
  expect(refused.filter(isPublicAddress)).toEqual([]);
  const allowed = ["8.8.8.8", SITE, "100.63.255.255", "100.128.0.1", "172.32.0.1", "192.169.0.1", "223.255.255.255", "2606:4700::1111", "2a00:1450:4001::1"];
  expect(allowed.filter((address) => !isPublicAddress(address))).toEqual([]);
});

test("a public address on this PC's own network is refused", () => {
  const card = { address: "2a02:1234:5678:1::20", netmask: "ffff:ffff:ffff:ffff::", family: "IPv6", mac: "", internal: false, cidr: "2a02:1234:5678:1::20/64", scopeid: 0 } as const;
  const networks = spyOn(os, "networkInterfaces").mockReturnValue({ eth0: [card] });
  expect(isPublicAddress("2a02:1234:5678:1::20")).toBe(false);
  expect(isPublicAddress("2a02:1234:5678:1::1")).toBe(false);
  expect(isPublicAddress("2a02:1234:5678:2::1")).toBe(true);
  networks.mockRestore();
});

test("numbers, short forms and names that mean this PC or the home network never connect", async () => {
  Object.assign(names, { "127.0.0.1": always("127.0.0.1"), "::1": always("::1"), "::ffff:7f00:1": always("::ffff:7f00:1"), "router.test": always("192.168.1.1"), localhost: always("127.0.0.1") });
  for (const link of ["http://127.0.0.1/", "http://2130706433/", "http://0x7f.1/", "http://127.1/", "http://[::1]/", "http://[::ffff:127.0.0.1]/", "http://localhost/", "https://router.test/"]) {
    expect(await preview(link)).toBeNull();
  }
  expect(connected).toEqual([]);
});

test("a redirect to the home network is not followed, and neither are its icon or picture", async () => {
  Object.assign(names, { "moves.test": always(SITE), "points.test": always(SITE), "192.168.1.1": always("192.168.1.1") });
  Object.assign(pages, {
    "moves.test/": moved("http://192.168.1.1/admin"),
    "points.test/": page(`<title>Points</title><link rel=icon href="http://192.168.1.1/i.png"><meta property="og:image" content="//192.168.1.1/p.png">`),
    "192.168.1.1/admin": page(HOME),
  });
  expect(await preview("http://moves.test/")).toBeNull();
  expect(await preview("http://points.test/")).toMatchObject({ title: "Points", picture: false });
  expect(new Set(connected)).toEqual(new Set([SITE]));
});

test("three redirects are followed and a fourth is not", async () => {
  names["hops.test"] = always(SITE);
  for (const hop of [4, 3, 2, 1]) pages[`hops.test/${hop}`] = moved(`/${hop - 1}`);
  pages["hops.test/0"] = page("<title>Arrived</title>");
  expect(await preview("https://hops.test/3")).toMatchObject({ title: "Arrived", path: "/0" });
  expect(await preview("https://hops.test/4")).toBeNull();
});

test("a name that changes its address is connected to only where it was checked", async () => {
  names["turns.test"] = [SITE, "127.0.0.1", "127.0.0.1"];
  pages["turns.test/"] = page(`<title>Turns</title><meta property="og:image" content="/p.png">`);
  pages["turns.test/p.png"] = () => new Response(PNG);
  expect(await preview("http://turns.test/")).toMatchObject({ title: "Turns", picture: false });
  expect(connected).toEqual([SITE]);
});

test("a name is not looked up once the six seconds are over", async () => {
  jest.useFakeTimers();
  names["late.test"] = always(SITE);
  pages["late.test/"] = () => {
    jest.advanceTimersByTime(6000);
    return page("<title>Late</title>")();
  };
  await preview("https://late.test/");
  jest.useRealTimers();
  expect(names["late.test"]).toHaveLength(19);
});

test("only a whole link of a finished bot message is looked up, and never with a login or an odd port", async () => {
  names["site.test"] = always(SITE);
  pages["site.test/a"] = page("<title>A</title>");
  const status = async (m: Message, link: string) => (await linkPreview(m, link, false)).status;
  const text = "[a](https://site.test/a[]?b=1|2) https://site.test/private";
  expect(await status(said(text), "https://site.test/a[]?b=1|2")).toBe(200);
  asked = [];
  expect(await status(said(text), "https://site.test/")).toBe(404);
  expect(await status(said("`https://site.test/private`"), "https://site.test/private")).toBe(404);
  expect(await status(said(text, { status: "streaming" }), "https://site.test/private")).toBe(404);
  expect(await status(said(text, { author: "user" }), "https://site.test/private")).toBe(404);
  for (const link of ["https://me:pw@site.test/a", "http://site.test:8080/a", "https://site.test:80/a", "ftp://site.test/a", "file:///etc/passwd"]) {
    expect(await status(said(`<${link}>`), link)).toBe(404);
  }
  expect(asked).toEqual([]);
});

test("a picture counts by its bytes, so an SVG or a page named .png is dropped", async () => {
  names["art.test"] = always(SITE);
  const withPicture = (name: string) => page(`<title>${name}</title><meta property="og:image" content="/${name}.png">`);
  for (const name of ["svg", "html", "huge", "good"]) pages[`art.test/${name}`] = withPicture(name);
  const asPng = { headers: { "content-type": "image/png" } };
  pages["art.test/svg.png"] = () => new Response("<svg xmlns='http://www.w3.org/2000/svg'/>", asPng);
  pages["art.test/html.png"] = () => new Response("<html>", asPng);
  pages["art.test/huge.png"] = () => new Response(Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]), asPng);
  pages["art.test/good.png"] = () => new Response(PNG, { headers: { "content-type": "text/plain" } });
  const pictures = [];
  for (const name of ["svg", "html", "huge", "good"]) pictures.push((await preview(`https://art.test/${name}`)).picture);
  expect(pictures).toEqual([false, false, false, true]);
});

test("a request says nothing about who is asking", async () => {
  names["quiet.test"] = always(SITE);
  pages["quiet.test/"] = page("<title>Quiet</title>", { "set-cookie": "id=1" });
  await preview("https://quiet.test/");
  expect(asked.length).toBe(2);
  for (const headers of asked) {
    expect([...headers.keys()].sort()).toEqual(["accept", "accept-encoding", "host", "user-agent"]);
    expect(headers.get("user-agent")).not.toMatch(/fabs|bun|linux/i);
  }
});

test("a page's words come out as plain text", () => {
  const read = readPage(`<title>Tom &amp; Zo&euml; &#8211;\n &lt;b&gt;hi&lt;/b&gt;</title><svg><title>Logo</title></svg><meta name=description content="It&#x27;s &unknown; &#99999999;">`);
  expect(read).toMatchObject({ title: "Tom & Zoë – <b>hi</b>", text: "It's &unknown; &#99999999;" });
});
