/**
 * The Calendar document model. Each version is a named export, and
 * `Calendar` is the latest one.
 */
import { defineDocumentModelFamily, materialize } from "document-model";
import { calendarUpgradeManifest as declaredUpgradeManifest } from "./upgrades/index.js";
import { calendarV1 } from "./v1/index.js";

const family = materialize(
  defineDocumentModelFamily({
    versions: [calendarV1],
    upgradeManifest: declaredUpgradeManifest,
  }),
);

export const CalendarV1 = family.at(1);

export const Calendar = CalendarV1;

export const calendarUpgradeManifest = family.upgradeManifest;
