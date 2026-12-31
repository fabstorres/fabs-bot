import { Server } from "lucide-react";
import github from "@/assets/plugins/github.svg";
import gmail from "@/assets/plugins/gmail.svg";
import googleCalendar from "@/assets/plugins/google-calendar.svg";
import googleDocs from "@/assets/plugins/google-docs.svg";
import googleDrive from "@/assets/plugins/google-drive.svg";
import linear from "@/assets/plugins/linear.svg";
import notion from "@/assets/plugins/notion.svg";
import playwright from "@/assets/plugins/playwright.svg";
import sentry from "@/assets/plugins/sentry.svg";
import vercel from "@/assets/plugins/vercel.svg";
import { cn } from "@/lib/utils";

const LOGOS = [
  { key: "notion", src: notion, match: /notion/ },
  { key: "gdrive", src: googleDrive, match: /gdrive|google drive/ },
  { key: "gmail", src: gmail, match: /gmail/ },
  { key: "gcal", src: googleCalendar, match: /gcal|google calendar/ },
  { key: "gdocs", src: googleDocs, match: /google docs/ },
  { key: "github", src: github, match: /github/ },
  { key: "playwright", src: playwright, match: /playwright/ },
  { key: "linear", src: linear, match: /linear/ },
  { key: "vercel", src: vercel, match: /vercel/ },
  { key: "sentry", src: sentry, match: /sentry/ },
];

const DARK_LOGOS = new Set(["github", "linear", "vercel", "sentry"]);

export function pluginLogo(name: string) {
  const text = name.toLowerCase();
  return LOGOS.find((l) => l.match.test(text))?.key;
}

export const pluginLogoSrc = (logo: string) => LOGOS.find((l) => l.key === logo)?.src;

export function PluginIcon({ logo, className }: { logo?: string; className?: string }) {
  const src = logo && pluginLogoSrc(logo);
  return (
    <span className={cn("flex size-8 flex-none items-center justify-center rounded-lg border bg-background", className)}>
      {src ? (
        <img src={src} alt="" className={cn("size-[18px] object-contain", logo && DARK_LOGOS.has(logo) && "dark:brightness-0 dark:invert")} />
      ) : (
        <Server className="size-4 text-muted-foreground" />
      )}
    </span>
  );
}
