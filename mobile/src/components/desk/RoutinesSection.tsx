import { useState } from "react";
import { Switch, View } from "react-native";
import { clockTime, type HourCycle } from "../../../../shared/clock";
import { scheduleLabel } from "../../../../shared/routines";
import type { Bot, Routine } from "../../../../shared/types";
import { Group, LoadNote, Note } from "@/components/settings/Section";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import type { Desk } from "@/desk";
import { useHourCycle } from "@/hour-cycle";
import { useStore } from "@/store";
import { useAccessibilityText } from "@/text-size";
import { cn } from "@/lib/utils";

const SIX_DAYS_MS = 6 * 86_400_000;
const STARTED_MS = 3_000;

function when({ cron, enabled, nextRunAt }: Routine, hourCycle: HourCycle) {
  if (!enabled) return "Paused";
  if (!nextRunAt) return scheduleLabel(cron);
  const next = nextRunAt - Date.now() < SIX_DAYS_MS ? clockTime(nextRunAt, hourCycle) : new Date(nextRunAt).toLocaleDateString([], { month: "short", day: "numeric" });
  return `${scheduleLabel(cron)} · next ${next}`;
}

function RoutineRow({ routine, desk }: { routine: Routine; desk: Desk }) {
  const hourCycle = useHourCycle();
  const connected = useStore((s) => s.connection === "connected");
  const stacked = useAccessibilityText();
  const switching = desk.useContents((s) => s.switching[routine.id]);
  const [run, setRun] = useState<"starting" | "started" | null>(null);

  const runNow = async () => {
    setRun("starting");
    const started = await desk.runRoutine(routine);
    setRun(started ? "started" : null);
    if (started) setTimeout(() => setRun(null), STARTED_MS);
  };

  return (
    <View className={cn("gap-x-3 gap-y-2 px-4 py-3", !stacked && "flex-row items-center")}>
      <View accessible className={cn("min-w-0", !stacked && "flex-1")}>
        <Text className="text-base">{routine.name}</Text>
        <Text className="text-[13px] text-muted-foreground">{when(routine, hourCycle)}</Text>
      </View>
      <View className="flex-row items-center gap-3">
        <Button
          variant="secondary"
          accessibilityLabel={run === "started" ? `${routine.name} started` : `Run ${routine.name} now`}
          disabled={!!run || !connected}
          onPress={() => void runNow()}
          className="min-h-11 rounded-full bg-foreground/10 px-4"
        >
          <Text>{run === "started" ? "Started" : "Run now"}</Text>
        </Button>
        <Switch
          accessibilityLabel={routine.name}
          testID={`routine-${routine.name}`}
          value={switching ?? routine.enabled}
          disabled={switching !== undefined || !connected}
          onValueChange={(enabled) => void desk.switchRoutine(routine, enabled)}
          className="self-center"
        />
      </View>
    </View>
  );
}

export function RoutinesSection({ bot, desk }: { bot: Bot; desk: Desk }) {
  const routines = desk.useContents((s) => s.routines);
  return (
    <View className="gap-2">
      {routines.data?.length ? (
        <Group>
          {routines.data.map((r) => (
            <RoutineRow key={r.id} routine={r} desk={desk} />
          ))}
        </Group>
      ) : null}
      {routines.data?.length === 0 && <Note>None yet. Ask {bot.name} to do something on a schedule.</Note>}
      <LoadNote loaded={routines} what="the routines" />
    </View>
  );
}
