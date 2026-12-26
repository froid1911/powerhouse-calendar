/**
 * The Meeting Room document model. Each version is a named export, and
 * `MeetingRoom` is the latest one.
 */
import { defineDocumentModelFamily, materialize } from "document-model";
import { meetingRoomUpgradeManifest as declaredUpgradeManifest } from "./upgrades/index.js";
import { meetingRoomV1 } from "./v1/index.js";

const family = materialize(
  defineDocumentModelFamily({
    versions: [meetingRoomV1],
    upgradeManifest: declaredUpgradeManifest,
  }),
);

export const MeetingRoomV1 = family.at(1);

export const MeetingRoom = MeetingRoomV1;

export const meetingRoomUpgradeManifest = family.upgradeManifest;
