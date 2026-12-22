import { useSyncExternalStore, type ReactNode } from "react";
import { pcBridge } from "../pcBridge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const controls = pcBridge?.windowControls;
let maximized = false;
const getMaximized = () => maximized;
const subscribe = (onChange: () => void) => controls?.onMaximizedChange((value) => {
  maximized = value;
  onChange();
}) ?? (() => {});

function ControlIcon({ compact, children }: { compact: boolean; children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={compact ? "size-3" : "size-4"}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function WindowControls({ className, compact = false }: { className?: string; compact?: boolean }) {
  const isMaximized = useSyncExternalStore(subscribe, getMaximized);
  if (!controls) return null;
  const size = compact ? "icon-xs" : "icon-sm";
  const buttonClass = compact ? "size-5 rounded-full" : undefined;

  return (
    <div role="group" aria-label="Window controls" className={cn("flex shrink-0 items-center", compact ? "gap-0.5" : "gap-1", className)}>
      <Button variant="ghost" size={size} className={buttonClass} onClick={() => void controls.minimize()} aria-label="Minimize" title="Minimize">
        <ControlIcon compact={compact}>
          <path d="M2.5 8.5h11" />
        </ControlIcon>
      </Button>
      <Button variant="ghost" size={size} className={buttonClass} onClick={() => void controls.toggleMaximize()} aria-label={isMaximized ? "Restore" : "Maximize"} title={isMaximized ? "Restore" : "Maximize"}>
        <ControlIcon compact={compact}>
          {isMaximized ? (
            <>
              <rect x="2.5" y="5.5" width="8" height="8" rx="1.5" />
              <path d="M5.5 5.5V4a1.5 1.5 0 0 1 1.5-1.5h5A1.5 1.5 0 0 1 13.5 4v5a1.5 1.5 0 0 1-1.5 1.5h-1.5" />
            </>
          ) : (
            <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" />
          )}
        </ControlIcon>
      </Button>
      <Button variant="ghost" size={size} className={buttonClass} onClick={() => void controls.close()} aria-label="Close" title="Close">
        <ControlIcon compact={compact}>
          <path d="M2.5 2.5l11 11M13.5 2.5l-11 11" />
        </ControlIcon>
      </Button>
    </div>
  );
}
