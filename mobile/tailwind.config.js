const TOKENS = [
  "background",
  "foreground",
  "sheet",
  "card",
  "primary",
  "primary-foreground",
  "bubble",
  "bubble-foreground",
  "secondary",
  "secondary-foreground",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "sidebar",
  "sidebar-accent",
  "destructive",
  "border",
  "input",
  "ring",
  "working",
  "waiting",
  "failing",
  "blocked",
];

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./app/**/*.{ts,tsx}", "./src/**/*.{ts,tsx}"],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      colors: Object.fromEntries(TOKENS.map((name) => [name, `rgb(var(--${name}) / <alpha-value>)`])),
    },
  },
  plugins: [],
};
