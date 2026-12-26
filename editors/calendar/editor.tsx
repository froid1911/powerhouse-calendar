/**
 * The calendar drive app. It shows the drive's calendar, and the editor of a
 * document that is opened from elsewhere, such as a meeting room.
 */
import { useSetPHAppConfig } from "@powerhousedao/reactor-browser";
import type { EditorProps } from "document-model";
import { CalendarApp } from "./components/CalendarApp.js";
import { editorConfig } from "./config.js";

/** Editor component for the app */
export default function Editor({ children }: EditorProps) {
  useSetPHAppConfig(editorConfig);
  return children ?? <CalendarApp />;
}
