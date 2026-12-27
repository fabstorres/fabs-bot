import type { Input } from "./live-screen";

export type Point = { x: number; y: number };
export type Size = { width: number; height: number };

type Touch = { start: Point; sent: Point; now: Point; sentAt: number; scrolling: boolean; spot(point: Point): Point };

const SLOP = 8;
const SCROLL_EVERY_MS = 30;
const LONG_PRESS_MS = 500;

export function spotOn(page: Size, shown: Size, turned: boolean, { x, y }: Point): Point {
  const pixel = (at: number, length: number, pixels: number) => Math.min(Math.max(Math.floor((at / length) * pixels), 0), pixels - 1);
  if (turned) return { x: pixel(y, shown.height, page.width), y: pixel(shown.width - x, shown.width, page.height) };
  return { x: pixel(x, shown.width, page.width), y: pixel(y, shown.height, page.height) };
}

export function createFinger(send: (input: Input) => void) {
  let touch: Touch | null = null;
  let hold: ReturnType<typeof setTimeout> | undefined;

  function click(button: "left" | "right", at: Point) {
    send({ type: "mouse", action: "down", button, ...at });
    send({ type: "mouse", action: "up", button, ...at });
  }

  function lift() {
    clearTimeout(hold);
    touch = null;
  }

  function scroll(t: Touch) {
    const from = t.spot(t.sent);
    const to = t.spot(t.now);
    t.sent = t.now;
    t.sentAt = Date.now();
    if (from.x !== to.x || from.y !== to.y) send({ type: "wheel", ...to, dx: from.x - to.x, dy: from.y - to.y });
  }

  return {
    lift,

    down(point: Point, spot: Touch["spot"]) {
      lift();
      touch = { start: point, sent: point, now: point, sentAt: 0, scrolling: false, spot };
      hold = setTimeout(() => {
        lift();
        click("right", spot(point));
      }, LONG_PRESS_MS);
    },

    move(point: Point) {
      if (!touch) return;
      touch.now = point;
      if (!touch.scrolling && Math.hypot(point.x - touch.start.x, point.y - touch.start.y) < SLOP) return;
      clearTimeout(hold);
      touch.scrolling = true;
      if (Date.now() - touch.sentAt >= SCROLL_EVERY_MS) scroll(touch);
    },

    up() {
      if (!touch) return;
      if (touch.scrolling) scroll(touch);
      else click("left", touch.spot(touch.start));
      lift();
    },
  };
}
