import type { ScheduleView } from "../lib/schedule.js";

export const VIEWS: Array<{ value: ScheduleView; label: string }> = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "agenda", label: "Agenda" },
];
