/**
 * Calendar settings: name, timezone, default event duration.
 */
import { ph } from "document-model";
import { calendarModel } from "../definition.js";
import { InvalidName, InvalidTimezone } from "../errors.js";

const clean = (value: string): string => value.trim().replace(/\s+/g, " ");

export const calendarSettings = calendarModel.module("settings", {
  operations: ({ global }) => ({
    setCalendar: global({
      input: ph.input({
        fields: {
          name: ph.String({ required: true }),
          description: ph.String(),
          timezone: ph.String({ required: true }),
          defaultDurationMinutes: ph.Int({ required: true }),
        },
      }),
      errors: [InvalidName, InvalidTimezone],
      reduce(state, input, { errors }) {
        const name = clean(input.name);
        if (name.length === 0 || name.length > 120) {
          throw new errors.InvalidName(
            "A calendar needs a name of at most 120 characters.",
          );
        }
        const timezone = input.timezone.trim();
        if (!timezone || timezone.length > 64) {
          throw new errors.InvalidTimezone("A calendar needs a timezone.");
        }
        state.name = name;
        state.description = input.description?.trim() || null;
        state.timezone = timezone;
        state.defaultDurationMinutes = Math.min(
          480,
          Math.max(5, Math.round(input.defaultDurationMinutes)),
        );
      },
    }),
  }),
});
