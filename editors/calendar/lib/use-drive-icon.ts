/**
 * Gives the calendar's drive its icon when somebody opens it, signed by that
 * person. This happens before the calendar is set up, too, so a new drive has
 * its icon from the first visit on. An icon that someone chose stays.
 */
import {
  baseDocumentModels,
  useSelectedDriveSafe,
} from "@powerhousedao/reactor-browser";
import { useEffect, useRef } from "react";
import { driveIconToSet } from "../../../lib/app-icon.js";

const DRIVE = "powerhouse/document-drive";

type ActionCreators = Record<string, ((input: unknown) => unknown) | undefined>;
type Dispatch = (action: unknown, onErrors?: (errors: Error[]) => void) => void;

const driveActions = (
  baseDocumentModels as unknown as Array<{
    documentModel: { global: { id: string } };
    actions: ActionCreators;
  }>
).find((model) => model.documentModel.global.id === DRIVE)?.actions;

export function useDriveIcon(): void {
  const [drive, dispatch] = useSelectedDriveSafe();
  const tried = useRef<string | null>(null);

  // Once a visit. Someone who can't change the drive is refused quietly.
  useEffect(() => {
    if (!drive || !dispatch || tried.current === drive.header.id) return;
    tried.current = drive.header.id;
    if (drive.header.documentType !== DRIVE) return;
    const state = drive.state as { global?: { icon?: string | null } };
    const icon = driveIconToSet(state.global?.icon);
    const action = icon && driveActions?.setDriveIcon?.({ icon });
    if (!action) return;
    try {
      (dispatch as unknown as Dispatch)(action, () => undefined);
    } catch {
      // Decoration only: somebody else who opens the drive sets it.
    }
  }, [drive, dispatch]);
}
