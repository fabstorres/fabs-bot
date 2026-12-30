import { memo, useState } from "react";
import { FileText } from "lucide-react";
import { openPage } from "../store";
import { type ProbeStatus, VisualCanvas } from "./Visual";

export const PageCard = memo(function PageCard({ fileId, title }: { fileId: string; title: string }) {
  const [status, setStatus] = useState<ProbeStatus | null>(null);
  return (
    <section role="group" aria-label={`Page: ${title}`} className="relative w-full overflow-hidden rounded-3xl border bg-background transition-colors hover:border-ring/60 md:max-w-[88%]">
      <VisualCanvas fileId={fileId} title={title} frame="preview" onStatus={setStatus} />
      <div className="flex items-center gap-3 border-t p-3.5">
        <span className="grid size-10 flex-none place-items-center rounded-lg bg-muted text-muted-foreground">
          <FileText className="size-5" />
        </span>
        <span className="min-w-0">
          <span className="block truncate font-medium">{title}</span>
          <span className="block text-[13px] text-muted-foreground">Page</span>
        </span>
      </div>
      <button
        type="button"
        className="absolute inset-0 rounded-[inherit] ring-inset outline-none focus-visible:ring-[3px] focus-visible:ring-ring disabled:pointer-events-none"
        disabled={status === "missing" || status === "offline"}
        aria-label={`Open ${title}`}
        onClick={() => openPage({ fileId, title })}
      />
    </section>
  );
});
