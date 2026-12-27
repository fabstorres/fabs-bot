export const SCHEDULES: [string, string][] = [
  ["Every day at 8:00 AM", "0 8 * * *"],
  ["Weekdays at 8:00 AM", "0 8 * * 1-5"],
  ["Every day at 9:00 PM", "0 21 * * *"],
  ["Sundays at 8:41 AM", "41 8 * * 0"],
  ["Every hour", "0 * * * *"],
  ["Every 15 minutes", "*/15 * * * *"],
];

export const scheduleLabel = (cron: string) => SCHEDULES.find((s) => s[1] === cron)?.[0] ?? cron;
