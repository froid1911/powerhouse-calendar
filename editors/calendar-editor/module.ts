/**
 * WARNING: DO NOT EDIT
 * This file is auto-generated and updated by codegen
 */
import type * as documentModelTypes from "document-model";
import { lazy } from "react";
import type { Calendar as documentModel } from "../../document-models/calendar/index.js";

/** Document editor module for the "calendar/calendar" document type */
export const CalendarEditor: documentModelTypes.EditorModule<
  documentModelTypes.DocumentOf<typeof documentModel>,
  documentModelTypes.ActionOf<typeof documentModel>
> = {
  Component: lazy(() => import("./editor.js")),
  documentTypes: ["calendar/calendar"],
  config: {
    id: "calendar-editor",
    name: "Calendar Editor",
  },
};
