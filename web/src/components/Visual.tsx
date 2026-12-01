import { memo, useCallback, useState } from "react";
import { Maximize2, RefreshCw } from "lucide-react";
import { useLoad } from "../hooks";
import { closeModal, isConnected, openModal, reconnect, useStore } from "../store";
import { useTheme } from "../theme";
import { Modal } from "./Modal";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const MIN_HEIGHT = 80;
const MAX_HEIGHT = 900;
const DEFAULT_HEIGHT = 220;

type ProbeStatus = "ready" | "missing" | "offline";

function VisualCanvas({ fileId, title, expanded = false, onStatus }: { fileId: string; title: string; expanded?: boolean; onStatus?: (status: ProbeStatus) => void }) {
  const online = useStore(isConnected);
  const [loaded, setLoaded] = useState(false);
  const [initialTheme] = useState(() => (useTheme.getState().dark ? "dark" : "light"));
  const [height, setHeight] = useState(DEFAULT_HEIGHT);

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
      const onMessage = (e: MessageEvent) => {
        if (e.source !== el.contentWindow || !e.data || typeof e.data !== "object") return;
        const data = e.data as { type?: unknown; height?: unknown };
        if (data.type === "fabs-visual-ready") {
          postTheme(useTheme.getState().dark);
          return;
        }
        if (expanded && data.type === "fabs-visual-escape") {
          closeModal();
          return;
        }
        if (!expanded && data.type === "fabs-visual-height" && typeof data.height === "number" && Number.isFinite(data.height)) {
          const next = Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, data.height)));
          setHeight((prev) => (prev === next ? prev : next));
        }
      };
      window.addEventListener("message", onMessage);
      const unsub = useTheme.subscribe((s, prev) => {
        if (s.dark !== prev.dark) postTheme(s.dark);
      });
      return () => {
        window.removeEventListener("message", onMessage);
        unsub();
      };
    },
    [expanded],
  );

  const status = probe.data;
  if (!status) {
    return (
      <div className={cn("grid place-items-center text-muted-foreground", expanded ? "h-[70dvh]" : "h-28")} role="status" aria-label={`Loading ${title}`}>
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
        This visual is no longer available.
      </div>
    );
  }
  if (status === "offline") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 text-sm text-muted-foreground" role="status">
        <span>This visual can't load while offline.</span>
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

  return (
    <iframe
      ref={bindFrame}
      src={`/files/${fileId}?visual=1&theme=${initialTheme}`}
      title={title}
      sandbox="allow-scripts"
      style={expanded ? undefined : { height }}
      onLoad={(e) => {
        e.currentTarget.contentWindow?.postMessage({ type: "fabs-visual-theme", theme: useTheme.getState().dark ? "dark" : "light" }, "*");
      }}
      className={cn("block w-full border-0 bg-transparent", expanded && "h-[72dvh] rounded-xl border bg-background")}
    />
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
          onClick={() => openModal({ kind: "visual", fileId, title: label })}
        >
          <Maximize2 className="size-3.5" /> Open
        </Button>
      </div>
      <VisualCanvas fileId={fileId} title={label} onStatus={setStatus} />
    </section>
  );
});

export function VisualModal({ fileId, title }: { fileId: string; title: string }) {
  return (
    <Modal title={title} className="sm:max-w-5xl">
      <VisualCanvas fileId={fileId} title={title} expanded />
    </Modal>
  );
}
