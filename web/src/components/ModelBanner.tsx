import { Cpu } from "lucide-react";
import type { Bot, ProviderInfo } from "../../../shared/types";
import { api } from "../api";
import { useLoad } from "../hooks";
import { openModal } from "../store";
import { providerName } from "./Providers";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export function ModelBanner({ members }: { members: Bot[] }) {
  const providers = useLoad(() => api.get<ProviderInfo[]>("/api/providers"), []).data ?? [];
  const waiting = members.flatMap((bot) => {
    const provider = providers.find((p) => p.id === bot.provider);
    return provider?.requiresModel && !bot.model ? [{ bot, provider }] : [];
  });
  return waiting.map(({ bot, provider }) => (
    <Alert key={bot.id} className="mx-auto mb-2 flex max-w-3xl items-center gap-3 rounded-2xl [&>svg]:translate-y-0">
      <Cpu />
      <div className="min-w-0 flex-1">
        <AlertTitle>Pick a model for {bot.name}</AlertTitle>
        <AlertDescription>
          {bot.name} runs on {providerName(provider)}, which names its models differently. It answers once you pick one.
        </AlertDescription>
      </div>
      <Button size="xs" variant="outline" onClick={() => openModal({ kind: "bot", botId: bot.id })}>
        Pick model
      </Button>
    </Alert>
  ));
}
