import { appendFileSync } from "node:fs";
import dns from "node:dns/promises";
import { Resvg } from "@resvg/resvg-js";

const ADDRESS = "192.31.196.1";
const png = (svg: string, width: number) => new Response(new Resvg(svg, { fitTo: { mode: "width", value: width } }).render().asPng(), { headers: { "content-type": "image/png" } });
const html = (head: string) => new Response(`<!doctype html><html><head>${head}</head><body></body></html>`, { headers: { "content-type": "text/html; charset=utf-8" } });

const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#0f766e"/><path d="M4 25 13 9l6 10 3-5 6 11z" fill="#fff"/></svg>`;
const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="#fcd9a8"/><circle cx="900" cy="190" r="80" fill="#f97316"/><path d="M0 470 280 210l210 210 170-140 260 230 280-170v290H0z" fill="#0f766e"/><path d="M0 560 320 400l340 150 260-110 280 120v70H0z" fill="#134e4a"/></svg>`;

const sites: Record<string, () => Response | Promise<Response>> = {
  "ridgeline.test/coastal-walk": () =>
    html(`<title>Ridgeline</title><link rel="icon" href="/icon.png">
<meta property="og:title" content="The coastal walk &amp; where to stop">
<meta property="og:description" content="Three days along the cliffs, with the bus times, the two campsites that take bookings, and the one stretch to skip when the tide is in. Written after walking it twice, once in spring and once in a very wet October.">
<meta property="og:image" content="/coast.png">`),
  "ridgeline.test/icon.png": () => png(ICON, 64),
  "ridgeline.test/coast.png": () => png(PICTURE, 1200),
  "tides.test/": () => html(`<title>Tide tables for this week</title><meta name="description" content="High and low water, updated every morning.">`),
  "slow.test/": () => Bun.sleep(30_000).then(() => html("<title>Too late</title>")),
  "broken.test/": () => new Response("oops", { status: 500 }),
  "inside.test/": () => new Response(null, { status: 302, headers: { location: "http://192.168.1.1/" } }),
};

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  idleTimeout: 60,
  fetch(req) {
    const asked = req.headers.get("host") + new URL(req.url).pathname;
    appendFileSync(process.env.FABS_LINK_SITES_LOG!, JSON.stringify({ asked, headers: Object.fromEntries(req.headers) }) + "\n");
    return sites[asked]?.() ?? new Response("", { status: 404 });
  },
});

const realLookup = dns.lookup;
const realFetch = globalThis.fetch;
dns.lookup = ((name: string, options: object) => (name.endsWith(".test") ? Promise.resolve([{ address: ADDRESS, family: 4 }]) : realLookup(name, options))) as typeof dns.lookup;
globalThis.fetch = Object.assign((to: string | URL | Request, init?: RequestInit) => {
  const url = new URL(to instanceof Request ? to.url : to);
  if (url.hostname !== ADDRESS) return realFetch(to, init);
  return realFetch(`http://127.0.0.1:${server.port}${url.pathname}${url.search}`, { ...init, tls: undefined });
}, realFetch);
