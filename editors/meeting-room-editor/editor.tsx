/** Opening a meeting room document opens the meeting. */
import { useCloseNode } from "@powerhousedao/reactor-browser";
import type { ActionOf, DocumentOf, EditorProps } from "document-model";
import type { MeetingRoom as documentModel } from "../../document-models/meeting-room/index.js";
import { Meeting } from "../calendar/components/meeting/Meeting.js";
import { useCalendar } from "../calendar/lib/use-calendar.js";

export default function Editor({
  document,
}: EditorProps<
  DocumentOf<typeof documentModel>,
  ActionOf<typeof documentModel>
>) {
  const calendar = useCalendar();
  const close = useCloseNode(document.header.id);
  return (
    <div className="cal-app cal-stage fixed inset-0 z-100">
      <Meeting
        key={document.header.id}
        calendar={calendar}
        roomId={document.header.id}
        onClose={close}
        onMinimize={close}
      />
    </div>
  );
}
