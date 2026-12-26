/**
 * The errors the Calendar operations declare. An error's code derives from
 * its name: InvalidEvent has the code INVALID_EVENT.
 */
import { ph } from "document-model";

export const InvalidName = ph.error("InvalidName", {
  description: "The calendar name is empty or too long.",
});

export const InvalidTimezone = ph.error("InvalidTimezone", {
  description: "The calendar timezone is not a valid IANA timezone.",
});

export const DuplicateMember = ph.error("DuplicateMember", {
  description: "A member with this id already exists.",
});

export const MissingMember = ph.error("MissingMember", {
  description: "No member has the given id.",
});

export const InvalidEvent = ph.error("InvalidEvent", {
  description:
    "The event is missing its title, has an invalid time range, or has an invalid room.",
});

export const DuplicateEvent = ph.error("DuplicateEvent", {
  description: "An event with this id already exists.",
});

export const MissingEvent = ph.error("MissingEvent", {
  description: "No event has the given id.",
});

export const EventConflict = ph.error("EventConflict", {
  description: "Another planned event overlaps this time range.",
});

export const InvalidAvailability = ph.error("InvalidAvailability", {
  description: "An availability rule has invalid minutes or duplicates an id.",
});

export const MissingAvailability = ph.error("MissingAvailability", {
  description: "No availability rule has the given id.",
});

export const InvalidAttendees = ph.error("InvalidAttendees", {
  description: "The event has too many attendees.",
});

export const OwnerRequired = ph.error("OwnerRequired", {
  description: "A calendar needs at least one owner.",
});
