import { useCalendars } from "expo-localization";
import type { HourCycle } from "../../shared/clock";

export const useHourCycle = (): HourCycle => (useCalendars()[0].uses24hourClock ? "h23" : "h12");
