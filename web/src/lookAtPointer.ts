import type { PointerEvent } from "react";

const HOLDERS = ":is(button, [role=menuitem], [role=option], [data-slot=table-row], .avatar-stack):has(.bot-avatar), li:has(> .bot-avatar)";
const FACES = ".bot-avatar:not(.bot-asleep) > svg";
const DEGREES_PER_RADIAN = 24;

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const turns = new WeakMap<Element, Animation>();
let looking: Element[] = [];
let pointer = { x: 0, y: 0 };

function facesAt(target: Element) {
  const holder = target.closest(HOLDERS);
  if (holder) return [...holder.querySelectorAll(FACES)];
  const face = target.closest(".bot-avatar")?.querySelector(FACES);
  return face ? [face] : [];
}

const degrees = (offset: number, size: number) => `${Math.atan((2 * offset) / size) * DEGREES_PER_RADIAN}deg`;

function turn(face: Element, to: Keyframe, timing: KeyframeAnimationOptions) {
  const now = getComputedStyle(face);
  const from = { "--bot-yaw": now.getPropertyValue("--bot-yaw"), "--bot-pitch": now.getPropertyValue("--bot-pitch") };
  turns.get(face)?.cancel();
  turns.set(face, face.animate([from, to], timing));
}

function lookAt(face: Element, { x, y }: typeof pointer) {
  const { left, top, width, height } = face.parentElement!.getBoundingClientRect();
  const to = { "--bot-yaw": degrees(x - left - width / 2, width), "--bot-pitch": degrees(top + height / 2 - y, height) };
  turn(face, to, { duration: 180, easing: "ease-out", fill: "forwards" });
}

function watch(faces: Element[]) {
  for (const face of looking) if (!faces.includes(face)) turn(face, {}, { duration: 500, easing: "ease-in-out" });
  looking = faces;
}

function aim() {
  for (const face of looking) lookAt(face, pointer);
}

function onPointerMove(e: PointerEvent) {
  watch(e.pointerType === "mouse" && !reducedMotion.matches ? facesAt(e.target as Element) : []);
  pointer = { x: e.clientX, y: e.clientY };
  aim();
}

function stopTurning() {
  for (const face of document.querySelectorAll(FACES)) turns.get(face)?.cancel();
  looking = [];
}

reducedMotion.addEventListener("change", stopTurning);

export const lookAtPointer = { onPointerMove, onPointerOver: onPointerMove, onPointerLeave: () => watch([]), onScrollCapture: aim };
