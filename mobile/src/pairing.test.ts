import { expect, mock, test } from "bun:test";

mock.module("./http", () => ({ request: () => Promise.reject(new Error("no network in tests")) }));
const { isTailnetIpv4, readPairingLink } = await import("./pairing");

test("only 100.64.0.0/10 counts as a Tailscale address", () => {
  expect(["100.64.0.0", "100.64.0.10", "100.127.255.255"].map(isTailnetIpv4)).toEqual([true, true, true]);
  expect(["100.63.255.255", "100.128.0.0", "100.64.0", "100.64.0.256", "10.64.0.1"].map(isTailnetIpv4)).toEqual([false, false, false, false, false]);
});

test("plain HTTP to an IP outside Tailscale is refused here, while names are left to App Transport Security", () => {
  expect(readPairingLink("http://192.0.2.10:4800/pair?code=abc")).toBe("outside-tailscale");
  expect(readPairingLink("http://[::1]:4800/pair?code=abc")).toBe("outside-tailscale");
  expect(readPairingLink("https://192.0.2.10/pair?code=abc")).toEqual({ origin: "https://192.0.2.10", code: "abc" });
  expect(readPairingLink(" http://100.64.0.10:4800/pair?code=abc\n")).toEqual({ origin: "http://100.64.0.10:4800", code: "abc" });
  expect(readPairingLink("http://pc.example.test:4800/pair?code=abc")).toEqual({ origin: "http://pc.example.test:4800", code: "abc" });
});
