import { useSyncExternalStore } from "react";
import { ActivityIndicator, View } from "react-native";
import { LIMITS_PROVIDERS, percentLeft, timeSpan } from "../../../../shared/limits";
import type { LimitsProviderId, ProviderLimits, UsageWindow } from "../../../../shared/types";
import { Group, LoadNote, Note, Section, useUnreachable } from "@/components/settings/Section";
import { Text } from "@/components/ui/text";
import { limitsProviders, useSettings } from "@/settings";

const TICK_MS = 30_000;

function onTick(update: () => void) {
  const timer = setInterval(update, TICK_MS);
  return () => clearInterval(timer);
}

const useNow = () => useSyncExternalStore(onTick, () => Math.floor(Date.now() / TICK_MS) * TICK_MS);

function WindowRow({ window: w }: { window: UsageWindow }) {
  const now = useNow();
  const label = w.group ? `${w.group} · ${w.label}` : w.label;
  const left = percentLeft(w.usedPercent);
  return (
    <View accessible className="gap-1.5 px-4 py-3">
      <View className="flex-row flex-wrap justify-between gap-x-3">
        <Text className="shrink text-base">{label}</Text>
        <Text className="text-base text-muted-foreground">{left}% left</Text>
      </View>
      <View className="h-1.5 overflow-hidden rounded-full bg-secondary">
        <View className="h-full rounded-full bg-foreground" style={{ width: `${left}%` }} />
      </View>
      {w.resetsAt ? (
        <Text className="text-[13px] text-muted-foreground">{w.resetsAt > now ? `Resets in ${timeSpan(w.resetsAt - now)}` : "Already reset. Pull down to refresh."}</Text>
      ) : null}
    </View>
  );
}

function explain(id: LimitsProviderId, limits: ProviderLimits | undefined, problem: string | undefined) {
  const { label, unavailable } = LIMITS_PROVIDERS[id];
  if (!limits) return problem ? `Couldn't load. ${problem}` : null;
  if (limits.status === "unavailable") return unavailable;
  if (limits.status === "error") return problem ?? null;
  if (problem) return `Couldn't refresh: ${problem.replace(/\.$/, "")}. Showing the last result.`;
  return limits.windows.length ? null : `${label} didn't report any usage windows.`;
}

function ProviderUsage({ id }: { id: LimitsProviderId }) {
  const { data: limits, problem } = useSettings((s) => s[id]);
  const unreachable = useUnreachable();
  const windows = limits?.windows.filter((w) => w.id !== "extra_usage");
  const extra = limits?.windows.find((w) => w.id === "extra_usage");
  const note = explain(id, limits, unreachable ? limits?.error : (problem ?? limits?.error));
  if (limits?.status === "not-installed" || (unreachable && !limits)) return null;
  return (
    <Group>
      <View accessible className="flex-row flex-wrap items-baseline gap-x-2 px-4 py-3">
        <Text className="text-base font-semibold">{LIMITS_PROVIDERS[id].label}</Text>
        {limits?.plan && <Text className="text-sm text-muted-foreground">{limits.plan}</Text>}
      </View>
      {windows?.map((w) => <WindowRow key={w.id} window={w} />)}
      {extra && <Text className="px-4 py-3 text-sm text-muted-foreground">Extra usage · {Math.round(extra.usedPercent)}% used</Text>}
      {note && <Text className="px-4 py-3 text-sm text-muted-foreground">{note}</Text>}
      {!limits && !problem && <ActivityIndicator accessibilityLabel={`Loading ${LIMITS_PROVIDERS[id].label}`} className="py-3" />}
    </Group>
  );
}

export function LimitsSection() {
  const providers = useSettings((s) => s.providers);
  const ids = limitsProviders(providers.data ?? []);
  return (
    <Section title="Usage limits">
      {ids.map((id) => (
        <ProviderUsage key={id} id={id} />
      ))}
      {providers.data && !ids.length && <Note>Claude Code, Codex and Antigravity CLI show their limits here once they're set up on your PC.</Note>}
      <LoadNote loaded={providers} what="the usage limits" />
    </Section>
  );
}
