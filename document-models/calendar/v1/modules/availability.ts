/**
 * Weekly availability rules, in minutes from midnight (0 to 1440).
 */
import { ph } from "document-model";
import {
  calendarModel,
  CalendarWeekday,
  AvailabilityKind,
} from "../definition.js";
import { InvalidAvailability, MissingAvailability } from "../errors.js";

const MINUTES = 24 * 60;

export const calendarAvailability = calendarModel.module("availability", {
  operations: ({ global }) => ({
    addAvailability: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          weekday: ph.ref(CalendarWeekday, { required: true }),
          startMinutes: ph.Int({ required: true }),
          endMinutes: ph.Int({ required: true }),
          kind: ph.ref(AvailabilityKind, { required: true }),
        },
      }),
      errors: [InvalidAvailability],
      reduce(state, input, { errors }) {
        if (state.availability.some((rule) => rule.id === input.id)) {
          throw new errors.InvalidAvailability(
            `Availability ${input.id} already exists.`,
          );
        }
        if (
          input.startMinutes < 0 ||
          input.endMinutes > MINUTES ||
          input.startMinutes >= input.endMinutes
        ) {
          throw new errors.InvalidAvailability(
            "Availability needs a time range within a day.",
          );
        }
        state.availability.push({
          id: input.id,
          weekday: input.weekday,
          startMinutes: input.startMinutes,
          endMinutes: input.endMinutes,
          kind: input.kind,
        });
      },
    }),

    removeAvailability: global({
      input: ph.input({ fields: { id: ph.OID({ required: true }) } }),
      errors: [MissingAvailability],
      reduce(state, input, { errors }) {
        const index = state.availability.findIndex(
          (rule) => rule.id === input.id,
        );
        if (index === -1) {
          throw new errors.MissingAvailability(
            `No availability has id ${input.id}.`,
          );
        }
        state.availability.splice(index, 1);
      },
    }),
  }),
});
