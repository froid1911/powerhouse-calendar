/**
 * The calendar drive app. It shows the drive's calendar, and the editor of a
 * document that is opened from elsewhere, such as a meeting room.
 */
import { useSetPHAppConfig } from "@powerhousedao/reactor-browser";
import type { EditorProps } from "document-model";
import { memo } from "react";
import { CalendarApp } from "./components/CalendarApp.js";
import { Toaster } from "./components/Toaster.js";
import { editorConfig } from "./config.js";

/**
 * Connect draws its editor anew with each change in its own copies of the
 * drives, hundreds of times while they arrive.
 *
 * The app itself isn't wrapped: in a wrapped component React (19.2.6) leaves
 * `useEffectEvent` with the first state for good, and no reminder ever came.
 */
const App = memo(() => (
  <>
    <CalendarApp />
    <Toaster />
  </>
));

/** Editor component for the app */
export default function Editor({ children }: EditorProps) {
  useSetPHAppConfig(editorConfig);
  return children ?? <App />;
}
