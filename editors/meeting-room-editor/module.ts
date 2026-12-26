/**
 * WARNING: DO NOT EDIT
 * This file is auto-generated and updated by codegen
 */
import type * as documentModelTypes from "document-model";
import { lazy } from "react";
import type { MeetingRoom as documentModel } from "../../document-models/meeting-room/index.js";

/** Document editor module for the "calendar/meeting-room" document type */
export const MeetingRoomEditor: documentModelTypes.EditorModule<
  documentModelTypes.DocumentOf<typeof documentModel>,
  documentModelTypes.ActionOf<typeof documentModel>
> = {
  Component: lazy(() => import("./editor.js")),
  documentTypes: ["calendar/meeting-room"],
  config: {
    id: "meeting-room-editor",
    name: "Meeting Room Editor",
  },
};
