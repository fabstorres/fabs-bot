#!/usr/bin/env node
/**
 * Browser half of control-fabs, invoked by `control-fabs browser <action>`.
 * Runs under Node because Playwright's CDP websocket hangs under Bun.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { createRequire } from "node:module";
import { PC_NAME, redact } from "./privacy.mjs";

const job = JSON.parse(process.env.FABS_BROWSER_JOB ?? "{}");
const require = createRequire(join(job.repo, "package.json"));
const { chromium } = require("playwright-core");

const { action, flags, positional } = job;
const flag = (k) => (typeof flags[k] === "string" ? flags[k] : undefined);
const die = (msg) => {
  console.error(`control-fabs browser: ${msg}`);
  process.exit(1);
};
const artifactPath = (p) => {
  const full = isAbsolute(p) ? p : join(job.artifacts, p);
  mkdirSync(dirname(full), { recursive: true });
  return full;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${job.cdpPort}`, { timeout: 10_000 });
try {
  const ctx = browser.contexts()[0];
  const tab = flag("tab") ? ctx.pages().find((p) => p.url().includes(flag("tab"))) ?? die(`no tab's address contains "${flag("tab")}"`) : ctx.pages()[0];
  const page = job.desktop ? ctx.pages().at(-1) ?? die("the desktop app has no window") : tab ?? (await ctx.newPage());
  page.setDefaultTimeout(Number(flag("timeout") ?? 15) * 1000);
  if (!job.desktop) {
    // Headless window size != viewport, so pin the viewport on every connection.
    const [vw, vh] = job.viewport.split("x").map(Number);
    await page.setViewportSize({ width: vw, height: vh });
  }
  page.on("dialog", (d) => (flags["accept-dialog"] === true ? d.accept(flag("dialog-text")) : d.dismiss()).catch(() => {}));
  const hasTarget = () => flag("role") || flag("label") || flag("text") || flag("selector");
  const target = () => {
    const name = flag("name");
    const exact = flags.exact === true;
    if (flag("role")) return page.getByRole(flag("role"), name ? { name, exact } : undefined);
    if (flag("label")) return page.getByLabel(flag("label"), { exact });
    if (flag("text")) return page.getByText(flag("text"), { exact });
    if (flag("selector")) return page.locator(flag("selector"));
    die("pick a target with --role R [--name N] | --label L | --text T | --selector S");
  };
  const pick = () => (flag("nth") ? target().nth(Number(flag("nth"))) : target().first());

  switch (action) {
    case "close": {
      if (job.desktop || !flag("tab")) die("close only closes an extra tab: pass --tab <part of its address>");
      await page.close();
      console.log("closed the tab");
      break;
    }
    case "open": {
      if (job.desktop) die("the desktop app navigates on its own; drive its launcher instead");
      const path = positional[0] ?? "/";
      const url = (flag("via") === "tailnet" ? job.tailnetBase ?? die("--via tailnet needs a --tailnet launch") : job.url) + path;
      await page.goto(url, { waitUntil: "load" });
      console.log(`opened ${redact(url)}`);
      break;
    }
    case "pair":
      if (!job.pairUrl) die("pairing needs a --tailnet launch with Tailscale running");
      await page.goto(job.pairUrl, { waitUntil: "load" });
      console.log("paired this browser over the tailnet");
      break;
    case "click": {
      const files = flag("choose-files")?.split(",").map((f) => (isAbsolute(f) ? f : join(job.repo, f)));
      const picker = files && page.waitForEvent("filechooser");
      const at = flag("at");
      if (at) {
        const box = (await pick().boundingBox()) ?? die("the target has no box to click in");
        const [x, y] = at.split(",").map(Number);
        await pick().click({ position: { x: x <= 1 ? x * box.width : x, y: y <= 1 ? y * box.height : y } });
      } else await pick().click();
      if (!picker) {
        console.log("clicked");
        break;
      }
      const chooser = await picker;
      await chooser.setFiles(files);
      console.log(`clicked, a file picker opened (accept=${(await chooser.element().getAttribute("accept")) ?? ""} multiple=${chooser.isMultiple()}) and got ${files.length} file(s)`);
      break;
    }
    case "fill":
      const secret = { "@pair-link": job.pairUrl, "@tailnet-url": job.tailnetBase };
      const value = flag("value") in secret ? secret[flag("value")] ?? die(`${flag("value")} needs a --tailnet launch`) : flag("value");
      await pick().fill(value ?? die("--value required"));
      console.log("filled");
      break;
    case "hover": {
      await pick().scrollIntoViewIfNeeded();
      const box = (await pick().boundingBox()) ?? die("the target has no box to hover");
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await page.mouse.move(x, y, { steps: 10 });
      await page.mouse.move(x + 1, y);
      await page.mouse.move(x, y);
      console.log("hovered");
      break;
    }
    case "press": {
      const key = flag("key") ?? die("--key required");
      if (hasTarget()) await pick().press(key);
      else await page.keyboard.press(key);
      console.log("pressed");
      break;
    }
    case "wait": {
      const state = flag("state") ?? "visible";
      await pick().waitFor({ state, timeout: Number(flag("timeout") ?? 30) * 1000 });
      console.log(`ok  ${state}`);
      break;
    }
    case "count":
      console.log(await target().count());
      break;
    case "text":
      console.log(redact(await pick().innerText()));
      break;
    case "snapshot": {
      const out = artifactPath(flag("path") ?? die("--path required (relative to the run's artifacts)"));
      const root = hasTarget() ? pick() : page.locator("body");
      writeFileSync(out, `# ${redact(page.url())}  viewport=${job.viewport}\n${redact(await root.ariaSnapshot())}\n`);
      console.log(`→ ${out}`);
      break;
    }
    case "screenshot": {
      await page.evaluate(() => document.fonts.ready);
      await sleep(Number(flag("settle") ?? 700));
      const out = artifactPath(flag("path") ?? die("--path required (relative to the run's artifacts)"));
      const mask =
        flags["no-mask"] === true
          ? []
          : [
              page.locator(".pair-qr, .mono-box, .host-line, .host-peers, .pc-name"),
              ...(PC_NAME ? [page.getByText(PC_NAME)] : []),
            ];
      await page.screenshot({ path: out, fullPage: flags["full-page"] === true, mask, maskColor: "#d9d9d4" });
      console.log(`→ ${out}`);
      break;
    }
    case "eval":
      console.log(redact(JSON.stringify(await page.evaluate(positional[0] ?? die("usage: browser eval '<js expression>'")), null, 2)));
      break;
    default:
      die(`unknown browser action ${action}`);
  }
} catch (err) {
  console.error(`control-fabs browser ${action}: ${redact(String(err?.message ?? err).split("\n")[0])}`);
  process.exitCode = 1;
} finally {
  // Disconnect only: the headless browser keeps its page, cookies and window size for the next command.
  await browser.close().catch(() => {});
}
