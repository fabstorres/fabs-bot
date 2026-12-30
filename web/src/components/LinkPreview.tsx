import { useCallback, useState, type ComponentPropsWithoutRef, type SyntheticEvent } from "react";
import type { ExtraProps } from "react-markdown";
import { ArrowUpRight, Globe } from "lucide-react";
import { toast } from "sonner";
import { create } from "zustand";
import { atMost } from "../../../shared/atMost";
import { linkNodes, webAddress } from "../../../shared/links";
import type { MdNode } from "../../../shared/mentions";
import type { LinkPreview, Message } from "../../../shared/types";
import { api } from "../api";
import { isConnected, useStore } from "../store";
import { touch } from "./MessageActions";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

const usePreviews = create<Record<string, LinkPreview | null>>(() => ({}));
const asking = new Set<string>();
const inTurn = atMost(3);

const previewUrl = (messageId: string, link: string) => `/api/messages/${messageId}/link-preview?url=${encodeURIComponent(link)}`;

async function ask(messageId: string, link: string) {
  if (usePreviews.getState()[link] || asking.has(link)) return;
  asking.add(link);
  const preview = await inTurn(() => api.get<LinkPreview | null>(previewUrl(messageId, link))).catch(() => null);
  asking.delete(link);
  usePreviews.setState({ [link]: preview });
}

export function remarkLinkPreviews(message: Message) {
  return () => (tree: MdNode) => {
    if (message.author !== "bot" || message.status === "streaming") return;
    for (const node of linkNodes(tree)) {
      if (webAddress(node.url)) node.data = { hProperties: { dataMessage: message.id, dataLink: node.url } };
    }
  };
}

type AnchorProps = ComponentPropsWithoutRef<"a">;

export function MarkdownLink({
  node: _node,
  "data-message": messageId,
  "data-link": link,
  ...props
}: AnchorProps & ExtraProps & { "data-message"?: string; "data-link"?: string }) {
  const on = useStore((s) => s.linkPreviews);
  if (!on || !messageId || !link) return <a {...props} target="_blank" rel="noreferrer" />;
  return <PreviewedLink {...props} messageId={messageId} link={link} />;
}

function PreviewedLink({ messageId, link, children, ...props }: AnchorProps & { messageId: string; link: string }) {
  const preview = usePreviews((s) => s[link]);
  const [open, setOpen] = useState(false);
  const askOnceSeen = useCallback(
    (anchor: HTMLAnchorElement) => {
      const seen = new IntersectionObserver((entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        seen.disconnect();
        void ask(messageId, link);
      });
      seen.observe(anchor);
      return () => seen.disconnect();
    },
    [messageId, link],
  );
  const anchor = (
    <a {...props} ref={askOnceSeen} target="_blank" rel="noreferrer" className={cn(preview !== null && "relative pl-[18px]")}>
      {preview !== null && <SiteIcon icon={preview?.icon} className="absolute top-[0.18em] left-0 max-w-none select-none" />}
      {children}
    </a>
  );
  if (touch.matches) return anchor;
  return (
    <HoverCard open={open} onOpenChange={setOpen} openDelay={300} closeDelay={150}>
      <HoverCardTrigger asChild onFocus={(e) => !e.currentTarget.matches(":focus-visible") && e.preventDefault()}>
        {anchor}
      </HoverCardTrigger>
      {preview && (
        <HoverCardContent
          side="top"
          align="start"
          collisionPadding={8}
          className="w-75 overflow-hidden rounded-xl p-0"
          onContextMenu={(e) => e.stopPropagation()}
        >
          <a href={props.href} target="_blank" rel="noreferrer" aria-label={`Preview: ${preview.title}`} className="block">
            {preview.picture && <img src={`${previewUrl(messageId, link)}&picture`} alt="" onError={hide} className="aspect-[1.91/1] w-full bg-muted object-cover" />}
            <span className="flex flex-col gap-0.5 p-3 text-sm wrap-anywhere">
              <span className="line-clamp-2 font-medium">{preview.title}</span>
              {preview.text && <span className="line-clamp-3 text-muted-foreground">{preview.text}</span>}
              <span className="mt-1.5 flex items-center gap-1.5 text-xs">
                <SiteIcon icon={preview.icon} className="flex-none" />
                <span className="min-w-0 flex-1 truncate">
                  {preview.site}
                  <span className="text-muted-foreground">{preview.path}</span>
                </span>
                <ArrowUpRight className="size-3.5 flex-none text-muted-foreground" aria-hidden />
              </span>
            </span>
          </a>
        </HoverCardContent>
      )}
    </HoverCard>
  );
}

function hide(e: SyntheticEvent<HTMLImageElement>) {
  e.currentTarget.hidden = true;
}

function SiteIcon({ icon, className }: { icon?: string; className: string }) {
  const [broken, setBroken] = useState(false);
  if (!icon || broken) return <Globe className={cn("size-3.5 text-muted-foreground", className)} aria-hidden />;
  return <img src={icon} alt="" onError={() => setBroken(true)} className={cn("size-3.5 rounded-[3px]", className)} />;
}

export function LinkPreviewsSwitch() {
  const on = useStore((s) => s.linkPreviews);
  const online = useStore(isConnected);
  const toggle = (enabled: boolean) => {
    api.put("/api/link-previews", { enabled }).catch((e: Error) => toast.error("Couldn't change link previews", { description: e.message }));
  };
  return (
    <div className="flex items-center justify-between gap-4 rounded-2xl border p-4">
      <div className="flex flex-col">
        <Label htmlFor="link-previews" className="text-[15px] leading-normal">
          Show link previews
        </Label>
        <span id="link-previews-note" className="text-sm text-muted-foreground">
          Fabs Bot asks each website for its icon, title and picture.
        </span>
      </div>
      <Switch id="link-previews" aria-describedby="link-previews-note" checked={on} disabled={!online} onCheckedChange={toggle} />
    </div>
  );
}
