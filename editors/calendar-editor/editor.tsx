/**
 * The editor of a calendar document. Changes go through the calendar API,
 * which checks roles and creates rooms, so this is the calendar app itself.
 */
import { CalendarApp } from "../calendar/components/CalendarApp.js";

export default function Editor() {
  return (
    <div className="h-full">
      <CalendarApp />
    </div>
  );
}
