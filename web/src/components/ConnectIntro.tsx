import { LockKeyhole, ShieldCheck, SlidersHorizontal } from "lucide-react";
import { openSettings } from "../store";
import { PluginIcon } from "./PluginIcon";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

type Props = { name: string; logo?: string; who: string; busy: boolean; onContinue(): void; onClose(): void };

export function ConnectIntro({ name, logo, who, busy, onContinue, onClose }: Props) {
  const openPlugins = () => {
    onClose();
    openSettings("plugins");
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] gap-5 overflow-y-auto rounded-3xl p-6 sm:max-w-md">
        <div className="flex items-center gap-4 pr-8">
          <PluginIcon logo={logo} className="size-12 rounded-xl [&>img]:size-7" />
          <div className="flex min-w-0 flex-col gap-1">
            <DialogTitle className="text-xl font-semibold wrap-anywhere">Connect {name}</DialogTitle>
            <DialogDescription>
              Let {who} use {name} for you
            </DialogDescription>
          </div>
        </div>
        <ul className="flex flex-col gap-3 text-sm [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:flex-none [&_svg]:text-muted-foreground [&>li]:flex [&>li]:gap-3">
          <li>
            <LockKeyhole aria-hidden /> {who} never sees your {name} password
          </li>
          <li>
            <SlidersHorizontal aria-hidden /> {who} can only use what you allow
          </li>
          <li>
            <ShieldCheck aria-hidden />
            <span>
              Disconnect at any time in{" "}
              <button className="underline underline-offset-2 hover:text-muted-foreground" onClick={openPlugins}>
                Settings → Plugins
              </button>
            </span>
          </li>
        </ul>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button className="rounded-full px-6" disabled={busy} onClick={onContinue}>
            Continue
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
