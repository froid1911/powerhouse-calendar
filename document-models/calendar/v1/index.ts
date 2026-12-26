/**
 * Version 1 of the Calendar model.
 */
import { calendarModel } from "./definition.js";
import { calendarSettings } from "./modules/settings.js";
import { calendarMembers } from "./modules/members.js";
import { calendarAvailability } from "./modules/availability.js";
import { calendarEvents } from "./modules/events.js";

export const calendarV1 = calendarModel.version({
  modules: [
    calendarSettings,
    calendarMembers,
    calendarAvailability,
    calendarEvents,
  ],
});
