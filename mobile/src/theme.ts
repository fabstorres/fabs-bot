import { vars } from "nativewind";
import { Appearance, Settings, useColorScheme } from "react-native";
import { create } from "zustand";

export type Theme = "system" | "light" | "dark";

const light = {
  background: "#ffffff",
  foreground: "#111111",
  sheet: "#f2f2f7",
  card: "#ffffff",
  primary: "#111111",
  "primary-foreground": "#ffffff",
  bubble: "#111111",
  "bubble-foreground": "#ffffff",
  secondary: "#f1f1f1",
  "secondary-foreground": "#111111",
  muted: "#f3f3f3",
  "muted-foreground": "#737373",
  accent: "#ececec",
  "accent-foreground": "#111111",
  sidebar: "#f6f6f6",
  "sidebar-accent": "#e5e5e7",
  destructive: "#e5372b",
  border: "#e8e8e8",
  input: "#e2e2e2",
  ring: "#a3a3a3",
  working: "#22b55e",
  waiting: "#ffa41b",
  failing: "#ff3b30",
  blocked: "#d97706",
};

export type Palette = typeof light;

const dark: Palette = {
  background: "#161616",
  foreground: "#ececec",
  sheet: "#1e1e1e",
  card: "#2c2c2e",
  primary: "#f0f0f0",
  "primary-foreground": "#161616",
  bubble: "#5c5c5c",
  "bubble-foreground": "#ffffff",
  secondary: "#222222",
  "secondary-foreground": "#ececec",
  muted: "#262626",
  "muted-foreground": "#8f8f8f",
  accent: "#262626",
  "accent-foreground": "#ececec",
  sidebar: "#0e0e0e",
  "sidebar-accent": "#303032",
  destructive: "#ff5c50",
  border: "#2a2a2a",
  input: "#303030",
  ring: "#6b6b6b",
  working: "#22b55e",
  waiting: "#ffa41b",
  failing: "#ff3b30",
  blocked: "#d97706",
};

const TOKENS = Object.keys(light) as (keyof Palette)[];

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(" ");

const cssVars = (palette: Palette) => vars(Object.fromEntries(TOKENS.map((name) => [`--${name}`, channels(palette[name])])));

const themes = {
  light: { colors: light, vars: cssVars(light), dark: false },
  dark: { colors: dark, vars: cssVars(dark), dark: true },
};

function savedTheme(): Theme {
  const theme: unknown = Settings.get("theme");
  return theme === "light" || theme === "dark" ? theme : "system";
}

const apply = (theme: Theme) => Appearance.setColorScheme(theme === "system" ? "auto" : theme);

export const useChosenTheme = create(() => ({ theme: savedTheme() }));

export function chooseTheme(theme: Theme) {
  Settings.set({ theme });
  useChosenTheme.setState({ theme });
  apply(theme);
}

apply(useChosenTheme.getState().theme);

export function useTheme() {
  return themes[useColorScheme() === "dark" ? "dark" : "light"];
}
