import type { CSSProperties } from "react";
import { create } from "zustand";
import { botPaint, NEUTRAL } from "./botColor";

export type Theme = "light" | "dark" | "system";
export type Accent = "neutral" | "bot";

const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

function savedTheme(): Theme {
  const theme = localStorage.getItem("theme");
  return theme === "light" || theme === "dark" ? theme : "system";
}

function savedAccent(): Accent {
  return localStorage.getItem("accent") === "bot" ? "bot" : "neutral";
}

const isDark = (theme: Theme) => theme === "dark" || (theme === "system" && systemDark.matches);

export const useTheme = create(() => {
  const theme = savedTheme();
  return { theme, accent: savedAccent(), dark: isDark(theme) };
});

function applyTheme() {
  const dark = isDark(useTheme.getState().theme);
  document.documentElement.classList.toggle("dark", dark);
  if (useTheme.getState().dark !== dark) useTheme.setState({ dark });
}

export function setTheme(theme: Theme) {
  if (theme === "system") localStorage.removeItem("theme");
  else localStorage.setItem("theme", theme);
  useTheme.setState({ theme });
  applyTheme();
}

export function setAccent(accent: Accent) {
  if (accent === "neutral") localStorage.removeItem("accent");
  else localStorage.setItem("accent", accent);
  useTheme.setState({ accent });
}

const isHex = (color: string) => /^#[0-9a-f]{6}$/i.test(color);

const toRgb = (color: string) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));

const linear = (channel: number) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);

function luminanceOf(rgb: number[]) {
  const [r, g, b] = rgb.map((channel) => linear(channel / 255));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

export function nameColor(color: string, dark: boolean) {
  if (color === NEUTRAL) return botPaint(color);
  if (!isHex(color)) return;
  const background = luminanceOf(dark ? [19, 19, 19] : [255, 255, 255]);
  const contrast = (rgb: number[]) => {
    const luminance = luminanceOf(rgb);
    return (Math.max(luminance, background) + 0.05) / (Math.min(luminance, background) + 0.05);
  };
  const readable = dark ? 255 : 0;
  let rgb = toRgb(color);
  while (contrast(rgb) < 4.5) rgb = rgb.map((channel) => Math.round(channel + (readable - channel) * 0.1));
  return `rgb(${rgb.join(" ")})`;
}

export function accentStyle(color: string): CSSProperties | undefined {
  if (!isHex(color)) return;
  const rgb = toRgb(color).map((channel) => Math.round(channel * 0.8));
  const luminance = luminanceOf(rgb);
  const nearBlack = luminance < 0.01;
  if (nearBlack) return;
  const whiteContrast = 1.05 / (luminance + 0.05);
  const darkContrast = (luminance + 0.05) / (linear(17 / 255) + 0.05);
  const darkText = darkContrast > whiteContrast;
  return { "--bubble-user": `rgb(${rgb.join(" ")})`, "--bubble-user-foreground": darkText ? "#111111" : "#ffffff" } as CSSProperties;
}

systemDark.addEventListener("change", applyTheme);
applyTheme();
