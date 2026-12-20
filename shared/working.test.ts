import { expect, test } from "bun:test";
import { workingLabel } from "./working";

test("connector tools name the plugin even when the tool looks built in", () => {
  expect(workingLabel("github · read_file")).toBe("Using github");
  expect(workingLabel("Google Calendar · list_events")).toBe("Using Google Calendar");
});

test("fabsbot tools map by tool name and never leak the server name", () => {
  expect(workingLabel("fabsbot · screen_click")).toBe("Browsing the web");
  expect(workingLabel("fabsbot · set_topic")).toBe("Working");
});
