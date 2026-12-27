import { afterAll, beforeEach, expect, jest, test } from "bun:test";
import { createFinger, spotOn } from "./finger";
import type { Input } from "./live-screen";

const PAGE = { width: 1280, height: 800 };
const UPRIGHT = { width: 320, height: 200 };
const TURNED = { width: 200, height: 320 };

beforeEach(() => {
  jest.useFakeTimers();
});

afterAll(() => {
  jest.useRealTimers();
});

test("a tap lands on the pixel under it, also when the picture is turned, and never outside the page", () => {
  expect(spotOn(PAGE, UPRIGHT, false, { x: 80, y: 50 })).toEqual({ x: 320, y: 200 });
  expect(spotOn(PAGE, UPRIGHT, false, { x: 320, y: 200 })).toEqual({ x: 1279, y: 799 });
  expect(spotOn(PAGE, UPRIGHT, false, { x: -3, y: 500 })).toEqual({ x: 0, y: 799 });
  expect(spotOn(PAGE, TURNED, true, { x: 200, y: 0 })).toEqual({ x: 0, y: 0 });
  expect(spotOn(PAGE, TURNED, true, { x: 150, y: 80 })).toEqual({ x: 320, y: 200 });
  expect(spotOn(PAGE, TURNED, true, { x: -5, y: 330 })).toEqual({ x: 1279, y: 799 });
});

test("a finger that moved scrolls by the whole way it went and never clicks", () => {
  const sent: Input[] = [];
  const finger = createFinger((input) => sent.push(input));
  finger.down({ x: 100, y: 150 }, (at) => spotOn(PAGE, UPRIGHT, false, at));
  for (let y = 149; y >= 50; y--) {
    finger.move({ x: 100, y });
    jest.advanceTimersByTime(4);
  }
  finger.up();
  jest.advanceTimersByTime(1_000);
  const wheels = sent.filter((input) => input.type === "wheel");
  expect(wheels).toHaveLength(sent.length);
  expect(wheels.length).toBeLessThan(20);
  expect(wheels.reduce((sum, wheel) => sum + wheel.dy, 0)).toBe(400);
});

test("a long press is one right click, and lifting after it adds no left click", () => {
  const sent: Input[] = [];
  const finger = createFinger((input) => sent.push(input));
  finger.down({ x: 10, y: 10 }, (at) => at);
  finger.move({ x: 13, y: 12 });
  jest.advanceTimersByTime(600);
  finger.up();
  expect(sent).toEqual([
    { type: "mouse", action: "down", button: "right", x: 10, y: 10 },
    { type: "mouse", action: "up", button: "right", x: 10, y: 10 },
  ]);
});
