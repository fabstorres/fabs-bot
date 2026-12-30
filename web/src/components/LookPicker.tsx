import type { Shape } from "../../../shared/types";
import { COLORS, SHAPES } from "../../../shared/templates";
import { botPaint, NEUTRAL } from "../botColor";
import { BotAvatar } from "./BotAvatar";
import { onRadioGroupKeyDown, radioTabIndex } from "@/lib/radio";
import { cn } from "@/lib/utils";

const COLOR_NAMES: Record<string, string> = {
  "#FF5A00": "Orange",
  "#FF9500": "Amber",
  "#FF2238": "Red",
  "#FF2E93": "Pink",
  "#7B3FF2": "Purple",
  "#1478FF": "Blue",
  "#00B39A": "Teal",
  "#00C060": "Green",
  "#8A5530": "Brown",
  "#7A7A7A": "Gray",
  [NEUTRAL]: "Black or white",
};

const CELL = "grid place-items-center rounded-xl transition-transform hover:scale-110 motion-reduce:transition-none";

interface Props {
  shape: Shape;
  color: string;
  size: number;
  onShape(shape: Shape): void;
  onColor(color: string): void;
}

export function LookPicker({ shape, color, size, onShape, onColor }: Props) {
  const swatch = Math.round(size * 0.58);
  return (
    <div className="w-full rounded-2xl border bg-card p-2.5">
      <div className="grid grid-cols-7" role="radiogroup" aria-label="Shape" onKeyDown={onRadioGroupKeyDown}>
        {SHAPES.map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={shape === s}
            tabIndex={radioTabIndex(s, shape, SHAPES)}
            aria-label={s}
            className={cn(CELL, "py-2")}
            onClick={() => onShape(s)}
          >
            <BotAvatar shape={s} color={color} size={size} outlined={shape === s} />
          </button>
        ))}
      </div>
      <div className="my-2 border-t" />
      <div className="grid grid-cols-11" role="radiogroup" aria-label="Color" onKeyDown={onRadioGroupKeyDown}>
        {COLORS.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={color === c}
            tabIndex={radioTabIndex(c, color, COLORS)}
            aria-label={COLOR_NAMES[c] ?? c}
            className={cn(CELL, "py-2")}
            onClick={() => onColor(c)}
          >
            <span
              className={cn("rounded-full ring-offset-2 ring-offset-card", color === c && "ring-2 ring-(--ring-color)")}
              style={{ width: swatch, height: swatch, background: botPaint(c), ["--ring-color" as string]: botPaint(c) }}
            />
          </button>
        ))}
      </div>
    </div>
  );
}
