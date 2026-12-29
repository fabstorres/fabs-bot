import { memo, useCallback, useState } from "react";
import { Maximize2, RefreshCw } from "lucide-react";
import { useLoad } from "../hooks";
import { closePage, isConnected, openPage, reconnect, useStore } from "../store";
import { useTheme } from "../theme";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const MIN_HEIGHT = 80;
const MAX_HEIGHT = 900;
const DEFAULT_HEIGHT = 220;
const LINES = ["mb-3 h-4 w-2/5", "w-11/12", "w-3/5", "mt-5 w-full", "w-11/12", "w-3/4", "mt-5 w-full", "w-1/2"];

function keepFocusOut(preview: HTMLIFrameElement) {
  let left: HTMLElement | null = null;
  const onFocusOut = (e: FocusEvent) => {
    left = e.target as HTMLElement;
    setTimeout(() => (left = null));
  };
  const onBlur = () => {
    if (document.activeElement !== preview) return;
    const back = left;
    setTimeout(() => {
      preview.blur();
      back?.focus({ preventScroll: true });
    });
  };
  window.addEventListener("focusout", onFocusOut);
  window.addEventListener("blur", onBlur);
  return () => {
    window.removeEventListener("focusout", onFocusOut);
    window.removeEventListener("blur", onBlur);
  };
}

export type ProbeStatus = "ready" | "missing" | "offline";

export function VisualCanvas({
  fileId,
  title,
  frame = "inline",
  room,
  onStatus,
}: {
  fileId: string;
  title: string;
  frame?: "inline" | "preview" | "viewer";
  room?: number;
  onStatus?: (status: ProbeStatus) => void;
}) {
  const online = useStore(isConnected);
  const [loaded, setLoaded] = useState(false);
  const [initialTheme] = useState(() => (useTheme.getState().dark ? "dark" : "light"));
  const [height, setHeight] = useState(DEFAULT_HEIGHT);
  const [drawn, setDrawn] = useState(false);
  const noun = frame === "inline" ? "visual" : "page";

  const probe = useLoad(async (): Promise<ProbeStatus> => {
    if (!isConnected(useStore.getState())) {
      onStatus?.("offline");
      return "offline";
    }
    try {
      const res = await fetch(`/files/${fileId}?visual=1`, { method: "HEAD", credentials: "same-origin" });
      if (res.ok) {
        setLoaded(true);
        onStatus?.("ready");
        return "ready";
      }
      const next: ProbeStatus = res.status === 404 || res.status === 410 || res.status === 413 || res.status === 415 ? "missing" : "offline";
      onStatus?.(next);
      return next;
    } catch {
      onStatus?.("offline");
      return "offline";
    }
  }, [fileId, loaded || online ? 1 : 0]);

  const bindFrame = useCallback(
    (el: HTMLIFrameElement | null) => {
      if (!el) return;
      const postTheme = (dark: boolean) => {
        el.contentWindow?.postMessage({ type: "fabs-visual-theme", theme: dark ? "dark" : "light" }, "*");
      };
      const postRoom = () => {
        if (room !== undefined) el.contentWindow?.postMessage({ type: "fabs-visual-room", height: room }, "*");
      };
      const onMessage = (e: MessageEvent) => {
        if (e.source !== el.contentWindow || !e.data || typeof e.data !== "object") return;
        const data = e.data as { type?: unknown; height?: unknown };
        if (data.type === "fabs-visual-ready") {
          postTheme(useTheme.getState().dark);
          postRoom();
          setDrawn(true);
          return;
        }
        if (frame === "viewer" && data.type === "fabs-visual-escape") {
          closePage();
          return;
        }
        if (frame === "inline" && data.type === "fabs-visual-height" && typeof data.height === "number" && Number.isFinite(data.height)) {
          const next = Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, data.height)));
          setHeight((prev) => (prev === next ? prev : next));
        }
      };
      window.addEventListener("message", onMessage);
      const unsub = useTheme.subscribe((s, prev) => {
        if (s.dark !== prev.dark) postTheme(s.dark);
      });
      postRoom();
      const stopGuard = frame === "preview" ? keepFocusOut(el) : undefined;
      return () => {
        window.removeEventListener("message", onMessage);
        unsub();
        stopGuard?.();
      };
    },
    [frame, room],
  );

  const status = probe.data;
  if (!status && frame !== "preview") {
    return (
      <div className={cn("grid place-items-center text-muted-foreground", frame === "viewer" ? "flex-1" : "h-28")} role="status" aria-label={`Loading ${title}`}>
        <span className="typing">
          <i />
          <i />
          <i />
        </span>
      </div>
    );
  }
  if (status === "missing") {
    return (
      <div className="px-4 py-4 text-sm text-muted-foreground" role="status">
        This {noun} is no longer available.
      </div>
    );
  }
  if (status === "offline") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 text-sm text-muted-foreground" role="status">
        <span>This {noun} can't load while offline.</span>
        <Button
          variant="outline"
          size="xs"
          className="rounded-full"
          onClick={() => {
            reconnect();
            probe.reload();
          }}
        >
          <RefreshCw className="size-3.5" /> Retry
        </Button>
      </div>
    );
  }

  const visual = status && (
    <iframe
      ref={bindFrame}
      src={`/files/${fileId}?visual=1&theme=${initialTheme}`}
      title={title}
      sandbox="allow-scripts"
      style={frame === "inline" ? { height } : undefined}
      inert={frame === "preview"}
      onLoad={(e) => {
        e.currentTarget.contentWindow?.postMessage({ type: "fabs-visual-theme", theme: useTheme.getState().dark ? "dark" : "light" }, "*");
      }}
      className={cn(
        "block w-full border-0 bg-transparent",
        frame === "viewer" && "min-h-0 flex-1",
        frame === "preview" && "pointer-events-none h-[160%] w-[160%] origin-top-left scale-[0.625]",
      )}
    />
  );
  if (frame !== "preview") return visual;
  return (
    <div className="relative h-72 overflow-hidden mask-b-from-55%">
      {visual}
      {!drawn && (
        <div className="absolute inset-0 flex flex-col gap-3 bg-background px-8 py-9" role="status" aria-label={`Loading ${title}`}>
          {LINES.map((width, i) => (
            <Skeleton key={i} className={cn("h-2", width)} />
          ))}
        </div>
      )}
    </div>
  );
}

export const VisualCard = memo(function VisualCard({ fileId, title, wide }: { fileId: string; title: string; wide?: boolean }) {
  const [status, setStatus] = useState<ProbeStatus | null>(null);
  const label = title || "Visual";
  return (
    <section
      role="group"
      aria-label={`Visual: ${label}`}
      data-visual-wide={wide ? "true" : undefined}
      className={cn("min-w-0 overflow-hidden rounded-2xl border bg-background", wide ? "w-full" : "w-full md:max-w-[88%]")}
    >
      <div className="flex items-center justify-between gap-2 border-b px-3.5 py-2">
        <span className="min-w-0 truncate text-xs font-medium text-muted-foreground">{label}</span>
        <Button
          variant="ghost"
          size="xs"
          className="flex-none rounded-full text-muted-foreground"
          disabled={status === "missing" || status === "offline"}
          aria-label={`Open ${label}`}
          onClick={() => openPage({ fileId, title: label })}
        >
          <Maximize2 className="size-3.5" /> Open
        </Button>
      </div>
      <VisualCanvas fileId={fileId} title={label} onStatus={setStatus} />
    </section>
  );
});
