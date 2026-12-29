export const NEUTRAL = "#111111";

export const botPaint = (color: string) => (color === NEUTRAL ? "var(--bot-neutral)" : color);

export const eyePaint = (color: string) => (color === NEUTRAL ? "var(--bot-neutral-eyes)" : "white");
