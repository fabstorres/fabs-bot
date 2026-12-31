import { useId } from "react";
import { SHAPES } from "../../../shared/templates";
import type { Bot, BotState, Shape } from "../../../shared/types";
import { botPaint, eyePaint } from "../botColor";
import { useStore } from "../store";
import { cn } from "@/lib/utils";

const BODIES: Record<Shape, { d: string; eyes: [number, number, number] }> = {
  blob: { d: "M50 8 C76 8 94 26 94 52 C94 76 76 94 50 94 C24 94 6 76 6 52 C6 26 24 8 50 8 Z", eyes: [51, 44, 1] },
  cloud: {
    d: "M27 84 C12 84 4 72 8 60 C0 50 6 34 20 34 C20 20 34 10 48 16 C58 6 78 10 82 26 C96 28 100 46 92 56 C100 68 92 84 76 84 Z",
    eyes: [50, 48, 1],
  },
  drop: { d: "M50 4 C56 10 86 40 86 64 C86 84 70 96 50 96 C30 96 14 84 14 64 C14 40 44 10 50 4 Z", eyes: [50, 64, 1.05] },
  hex: {
    d: "M42 6 Q50 2 58 6 L86 22 Q94 27 94 36 L94 64 Q94 73 86 78 L58 94 Q50 98 42 94 L14 78 Q6 73 6 64 L6 36 Q6 27 14 22 Z",
    eyes: [50, 50, 1],
  },
  square: { d: "M24 10 L76 14 Q92 15 91 32 L88 74 Q87 90 70 89 L22 86 Q8 85 9 68 L10 26 Q11 9 24 10 Z", eyes: [54, 44, 0.95] },
  egg: { d: "M52 6 C76 8 92 36 90 62 C88 84 70 96 48 94 C26 92 10 78 12 54 C14 28 30 4 52 6 Z", eyes: [50, 47, 1] },
  pill: { d: "M30 26 L70 26 Q94 26 94 50 Q94 74 70 74 L30 74 Q6 74 6 50 Q6 26 30 26 Z", eyes: [53, 49, 0.8] },
  triangle: { d: "M44 12 Q50 2 56 12 L94 78 Q98 90 86 90 L14 90 Q2 90 6 78 Z", eyes: [50, 65, 0.9] },
  flower: {
    d: "M50 6 C60 6 66 16 64 24 C72 18 86 22 88 34 C90 44 82 50 76 52 C84 56 90 66 84 76 C78 86 66 84 60 78 C60 88 54 96 46 94 C36 92 34 82 36 76 C28 84 14 82 12 70 C10 60 18 54 24 52 C16 48 10 38 16 30 C22 20 34 22 38 26 C36 16 40 6 50 6 Z",
    eyes: [50, 46, 0.85],
  },
  bean: { d: "M30 12 C48 4 62 20 70 18 C86 14 98 34 92 56 C86 80 66 94 42 92 C18 90 4 70 8 46 C10 28 18 16 30 12 Z", eyes: [52, 46, 1] },
  spark: {
    d: "M57 2 C68 4 69 21 76 30 C84 40 99 46 98 57 C96 68 79 69 70 76 C60 84 54 99 43 98 C32 96 31 79 24 70 C16 60 1 54 2 43 C4 32 21 31 30 24 C40 16 46 1 57 2 Z",
    eyes: [50, 49, 0.85],
  },
  clover: {
    d: "M83 17 C98 33 85 45 85 50 C85 55 98 67 83 83 C67 98 55 85 50 85 C45 85 33 98 17 83 C2 67 15 55 15 50 C15 45 2 33 17 17 C33 2 45 15 50 15 C55 15 67 2 83 17 Z",
    eyes: [50, 50, 0.95],
  },
  heart: {
    d: "M55 20 C59 21 68 11 81 13 C96 16 100 32 96 47 C90 68 69 82 53 91 C46 94 40 93 35 88 C22 75 7 55 7 33 C8 17 17 3 32 6 C45 8 51 20 55 20 Z",
    eyes: [50, 49, 0.95],
  },
  star: {
    d: "M57 2 C67 4 67 17 73 21 C78 25 91 23 95 32 C98 41 88 48 87 55 C86 62 94 72 88 80 C82 87 70 82 64 84 C57 87 53 99 43 98 C33 96 33 83 27 79 C22 75 9 77 5 68 C2 59 12 52 13 45 C14 38 6 28 12 20 C18 13 30 18 36 16 C43 13 47 1 57 2 Z",
    eyes: [50, 49, 0.95],
  },
};

const HAPPY_EYE = "M-6.5 5 C-6.5 -7 6.5 -7 6.5 5";
const CLOSED_EYE = "M-7 -1 Q0 5 7 -1";

const RIBBONS = [
  { angle: -28, start: "#6855FF", end: "#32E2A1" },
  { angle: -38, start: "#FF639C", end: "#FFBE35" },
  { angle: 26, start: "#30C6FF", end: "#B550EC" },
  { angle: 78, start: "#ED4783", end: "#FFC53D" },
];

/** Both layers trace the same ellipse. Only its lower arc passes in front of the face. */
function Ribbons({ id, front = false, done }: { id: string; front?: boolean; done: boolean }) {
  return (
    <g className="bot-ribbons" strokeWidth={front ? 4.5 : 3} strokeOpacity={front ? 1 : 0.55} fill="none" strokeLinecap="round">
      {RIBBONS.slice(0, done ? RIBBONS.length : 2).map(({ angle, start, end }, i) => (
        <g key={angle} transform={`rotate(${angle} 50 50)`}>
          {!front && (
            <linearGradient id={`${id}-${i}`}>
              <stop stopColor={start} />
              <stop offset="1" stopColor={end} />
            </linearGradient>
          )}
          <ellipse
            cx="50"
            cy="50"
            rx="51"
            ry="22"
            pathLength="1"
            stroke={`url(#${id}-${i})`}
            clipPath={front ? `url(#${id})` : undefined}
            style={{ animationDelay: `${-i * 0.18}s` }}
          />
        </g>
      ))}
    </g>
  );
}

interface Props {
  shape: Shape;
  color: string;
  size?: number;
  state?: BotState;
  /** What the bot is doing, shown on hover. */
  hint?: string;
  asleep?: boolean;
  outlined?: boolean;
  className?: string;
}

export function BotAvatar({ shape, color, size = 48, state = "idle", hint, asleep = false, outlined = false, className = "" }: Props) {
  const body = BODIES[shape] ?? BODIES.blob;
  const [ex, ey, es] = body.eyes;
  const clip = useId();
  const ribbons = state === "working" || state === "done";
  const paint = botPaint(color);
  const eyes = eyePaint(color);
  const curvedEye = asleep ? CLOSED_EYE : state === "done" ? HAPPY_EYE : undefined;
  const delay = `${-SHAPES.indexOf(shape) * 0.73}s`;
  return (
    <span
      className={cn("bot-avatar relative inline-block flex-none leading-none", asleep ? "bot-asleep" : `state-${state}`, className)}
      style={{ width: size, height: size, perspective: size * 3 }}
      data-shape={shape}
      title={hint || undefined}
    >
      <svg viewBox="0 0 100 100" width={size} height={size} className="block overflow-visible" aria-hidden>
        {ribbons && (
          <>
            <clipPath id={clip}>
              <rect x="-10" y="50" width="120" height="60" />
            </clipPath>
            <Ribbons id={clip} done={state === "done"} />
          </>
        )}
        <g className="bot-body">
          {outlined && (
            <g fill="none" strokeLinejoin="round">
              <path d={body.d} stroke="var(--muted-foreground)" strokeWidth="25" />
              <path d={body.d} stroke="var(--card)" strokeWidth="17" />
            </g>
          )}
          <path d={body.d} fill={paint} />
          <g transform={`translate(${ex} ${ey}) scale(${es})`}>
            {["left", "right"].map((side) => (
              <g className="bot-eye" key={side}>
                {curvedEye ? (
                  <path d={curvedEye} fill="none" stroke={eyes} strokeWidth="6.5" strokeLinecap="round" />
                ) : (
                  <rect x="-4.5" y="-11" width="9" height="22" rx="4.5" fill={eyes} style={{ animationDelay: delay }} />
                )}
              </g>
            ))}
          </g>
        </g>
        {ribbons && <Ribbons id={clip} front done={state === "done"} />}
        {!asleep && state === "thinking" && (
          <g className="bot-dots" fill={paint}>
            <circle cx="13" cy="50" r="11" />
            <circle cx="50" cy="50" r="21" />
            <circle cx="87" cy="50" r="11" />
          </g>
        )}
        {asleep && (
          <g className="bot-snore" fill="currentColor">
            <text x="90" y="10">z</text>
            <text x="106" y="-6">z</text>
          </g>
        )}
      </svg>
    </span>
  );
}

/** A bot's avatar that follows what the bot is doing right now. */
export function LiveAvatar({ bot, size, flagged, className }: { bot: Bot; size?: number; flagged?: boolean; className?: string }) {
  const status = useStore((s) => s.statuses[bot.id]);
  return <BotAvatar shape={bot.shape} color={bot.color} size={size} state={status?.state} hint={status?.text} className={cn(flagged && "has-flag", className)} />;
}

type Face = { shape: Shape; color: string; id: string };

function StackFace({ bot, size, marked }: { bot: Face; size: number; marked: boolean }) {
  const status = useStore((s) => (marked ? s.statuses[bot.id] : undefined));
  const shown = status?.state === "blocked" || status?.state === "error" ? status : undefined;
  return <BotAvatar shape={bot.shape} color={bot.color} size={size} state={shown?.state} hint={shown?.text} />;
}

/** Two or three overlapping avatars for group threads. */
export function AvatarStack({ bots, size = 48, marked = false }: { bots: Face[]; size?: number; marked?: boolean }) {
  if (bots.length <= 1) {
    const b = bots[0];
    return b ? <StackFace bot={b} size={size} marked={marked} /> : <span style={{ width: size, height: size }} />;
  }
  const small = Math.round(size * 0.58);
  const spots = [
    { left: size * 0.22, top: 0 },
    { left: 0, top: size * 0.42 },
    { left: size * 0.44, top: size * 0.42 },
  ];
  return (
    <span className="avatar-stack relative inline-block flex-none" style={{ width: size, height: size }}>
      {bots.slice(0, 3).map((b, i) => (
        <span key={b.id} style={{ position: "absolute", ...spots[i] }}>
          <StackFace bot={b} size={small} marked={marked} />
        </span>
      ))}
    </span>
  );
}
