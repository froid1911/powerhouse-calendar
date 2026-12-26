/**
 * Version 1 of the Meeting Room model. To add version 2, copy this
 * directory to `v2`, set `version: 2` in its `definition.ts`, and list the
 * new version in `../index.ts` and in `../upgrades/index.ts`.
 */
import { meetingRoomModel } from "./definition.js";
import { meetingRoomItems } from "./modules/items.js";

export const meetingRoomV1 = meetingRoomModel.version({
  modules: [meetingRoomItems],
});
