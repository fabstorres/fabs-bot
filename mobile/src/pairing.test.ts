import { expect, mock, test } from "bun:test";

mock.module("./http", () => ({ request: () => Promise.reject(new Error("no network in tests")) }));
const { isTailnetIpv4, readPairingLink } = await import("./pairing");

test("only 100.64.0.0/10 counts as a Tailscale address", () => {
  expect(["100.64.0.0", "100.64.0.10", "100.127.255.255"].map(isTailnetIpv4)).toEqual([true, true, true]);
  expect(["100.63.255.255", "100.128.0.0", "100.64.0", "100.64.0.256", "10.64.0.1"].map(isTailnetIpv4)).toEqual([false, false, false, false, false]);
});

test("plain HTTP only reaches Tailscale names and addresses, HTTPS reaches any PC", () => {
  const outside = ["http://192.0.2.10:4800", "http://[::1]:4800", "http://localhost:4800", "http://pc.local:4800", "http://pc:4800", "http://ts.net:4800", "http://pc.ts.net.:4800", "http://pc.example.test:4800"];
  expect(outside.map((origin) => readPairingLink(`${origin}/pair?code=abc`))).toEqual(outside.map(() => "outside-tailscale"));
  expect(readPairingLink(" http://100.64.0.10:4800/pair?code=abc\n")).toEqual({ origin: "http://100.64.0.10:4800", code: "abc" });
  expect(readPairingLink("http://pc.tail-1.ts.net:4800/pair?code=abc")).toEqual({ origin: "http://pc.tail-1.ts.net:4800", code: "abc" });
  expect(readPairingLink("https://192.0.2.10/pair?code=abc")).toEqual({ origin: "https://192.0.2.10", code: "abc" });
});

test("a blank code or a link with a user name isn't a pairing link", () => {
  expect(readPairingLink("http://100.64.0.10:4800/pair?code=%20")).toBe("not-fabs");
  expect(readPairingLink("http://user:pass@100.64.0.10:4800/pair?code=abc")).toBe("not-fabs");
});
