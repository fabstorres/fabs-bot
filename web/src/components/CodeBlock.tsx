import { isValidElement, useCallback, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { Check, Copy, WrapText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

type CodeBlockProps = ComponentPropsWithoutRef<"pre"> & { node?: unknown };

const LANGUAGE_CLASS = /(?:^|\s)language-([^\s]+)/;

export function extractCodeLanguage(children: ReactNode): string | undefined {
  if (Array.isArray(children)) {
    for (const child of children) {
      const lang = extractCodeLanguage(child);
      if (lang) return lang;
    }
    return undefined;
  }
  if (!isValidElement<{ className?: string }>(children)) return undefined;
  const match = typeof children.props.className === "string" ? LANGUAGE_CLASS.exec(children.props.className) : null;
  return match?.[1];
}

function collectText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(collectText).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return collectText(node.props.children);
  return "";
}

export function extractCodeText(children: ReactNode): string {
  return collectText(children).replace(/\r?\n$/, "");
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below for non-secure origins (e.g. Tailscale HTTP) or restricted clipboard contexts.
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  (document.activeElement?.closest("[role=menu], [role=dialog]") ?? document.body).append(area);
  try {
    area.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}

export function CodeBlock({ children, className, node: _node, ...props }: CodeBlockProps) {
  const [wrapped, setWrapped] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(true);
  const attachCleanup = useCallback(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(copyTimer.current);
    };
  }, []);

  const language = extractCodeLanguage(children);
  const rawCode = extractCodeText(children);

  const onCopy = async () => {
    if (!(await copyToClipboard(rawCode)) || !mounted.current) return;
    setCopied(true);
    clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div ref={attachCleanup} className="code-block" role="group" aria-label={language ? `${language} code` : "Code block"}>
      <div className="code-block-header flex items-center justify-between gap-2 px-3 py-1">
        <span className="min-w-0 truncate font-mono text-[11px] font-medium text-muted-foreground select-none">
          {language ?? ""}
        </span>
        <TooltipProvider delayDuration={300}>
          <div className="flex flex-none items-center gap-0.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className={cn(
                    "size-6 text-muted-foreground hover:bg-black/6 hover:text-foreground dark:hover:bg-white/10",
                    wrapped && "bg-black/10 text-foreground dark:bg-white/14",
                  )}
                  aria-label="Wrap lines"
                  aria-pressed={wrapped}
                  onClick={() => setWrapped((v) => !v)}
                >
                  <WrapText className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top">{wrapped ? "Unwrap lines" : "Wrap lines"}</TooltipContent>
            </Tooltip>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="h-6 gap-1 px-1.5 text-xs text-muted-foreground hover:bg-black/6 hover:text-foreground dark:hover:bg-white/10"
              onClick={() => void onCopy()}
            >
              {copied ? <Check className="size-3.5 text-working" /> : <Copy className="size-3.5" />}
              <span>{copied ? "Copied" : "Copy"}</span>
            </Button>
          </div>
        </TooltipProvider>
      </div>
      <pre
        {...props}
        className={cn(
          "code-block-pre overflow-x-auto px-3.5 py-3 font-mono text-[13px] leading-[1.55]",
          wrapped ? "whitespace-pre-wrap wrap-anywhere" : "whitespace-pre",
          className,
        )}
      >
        {children}
      </pre>
    </div>
  );
}
