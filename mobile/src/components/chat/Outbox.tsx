import { Image, View } from "react-native";
import { discard, isSending, outboxOf, retry, useChat, useReady, type Outgoing, type Photo } from "@/chat";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { isPhoto } from "@/photos";
import { Bubble, FileBox } from "./MessageView";

const ratioOf = (p: Photo) => Math.min(2, Math.max(0.5, p.width / p.height || 1));

function Photos({ photos }: { photos: Photo[] }) {
  const one = photos.length === 1;
  return (
    <View className={cn("flex-row flex-wrap items-start gap-1", !one && "w-[244px]")}>
      {photos.map((p) => (
        <Image key={p.key} source={{ uri: p.uri }} style={{ width: one ? 240 : 120, aspectRatio: one ? ratioOf(p) : 1 }} className="rounded-2xl border border-border bg-muted" />
      ))}
    </View>
  );
}

function OutgoingView({ threadId, out }: { threadId: string; out: Outgoing }) {
  const ready = useReady(threadId);
  const sending = useChat((s) => isSending(s, threadId));
  const photos = out.photos.filter(isPhoto);
  const files = out.photos.filter((p) => !isPhoto(p));
  const what = [photos.length ? `${photos.length} ${photos.length === 1 ? "photo" : "photos"}` : "", ...files.map((f) => f.name), out.text].filter(Boolean).join(", ");
  return (
    <View className="items-end gap-1.5 px-4 pt-2">
      <View accessible accessibilityLabel={out.problem ? `Not sent: ${what}. ${out.problem}` : `Sending: ${what}`} className="items-end gap-1.5">
        <View className={cn("items-end gap-1.5", !out.problem && "opacity-50")}>
          {photos.length > 0 && <Photos photos={photos} />}
          {files.map((f) => (
            <FileBox key={f.key} name={f.name} />
          ))}
          {!!out.text && <Bubble text={out.text} mine />}
        </View>
        <Text className={cn("text-right", out.problem ? "text-sm text-failing" : "text-xs text-muted-foreground")}>{out.problem ? `Not sent. ${out.problem}` : "Sending…"}</Text>
      </View>
      {out.problem && (
        <View className="flex-row flex-wrap justify-end gap-2">
          <Button variant="ghost" size="sm" onPress={() => discard(threadId, out.id)} className="rounded-full">
            <Text>Delete</Text>
          </Button>
          <Button variant="outline" size="sm" disabled={sending || !ready} onPress={() => retry(threadId, out.id)} className="rounded-full">
            <Text>Try again</Text>
          </Button>
        </View>
      )}
    </View>
  );
}

export function Outbox({ threadId }: { threadId: string }) {
  const outbox = useChat((s) => outboxOf(s, threadId));
  return (
    <>
      {outbox.map((o) => (
        <OutgoingView key={o.id} threadId={threadId} out={o} />
      ))}
    </>
  );
}
