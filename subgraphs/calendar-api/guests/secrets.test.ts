import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  hashKey,
  isGuestId,
  newKey,
  newLinkId,
  newVisitId,
  openLink,
  sealLink,
} from "./secrets.js";

describe("a seal", () => {
  beforeEach(() => {
    vi.stubEnv("LIVEKIT_URL", "wss://meet.test");
    vi.stubEnv("LIVEKIT_API_KEY", "key");
    vi.stubEnv("LIVEKIT_API_SECRET", "secret");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("opens with the same secret only", () => {
    const id = newLinkId();
    const link = sealLink(id)!;
    expect(link).toMatch(/^[\w-]{16}\.[\w-]{24}$/);
    expect(openLink(link)).toBe(id);
    vi.stubEnv("LIVEKIT_API_SECRET", "another");
    expect(openLink(link)).toBeNull();
    vi.stubEnv("LIVEKIT_API_SECRET", "");
    expect(openLink(link)).toBeNull();
    expect(sealLink(id)).toBeNull();
  });

  it("refuses everything else", () => {
    const [id, seal] = sealLink(newLinkId())!.split(".");
    for (const wrong of [
      ...[`${newLinkId()}.${seal}`, `${id}.${"A".repeat(24)}`, id, `${id}.`],
      ...[`${id}.${seal}x`, "", null, 7, {}, [`${id}.${seal}`]],
    ])
      expect(openLink(wrong)).toBeNull();
  });

  it("isn't needed for a visit's key, which is stored as a hash", () => {
    const key = newKey();
    expect(hashKey(key)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashKey(`${key}x`)).toBeNull();
    expect(hashKey({ key })).toBeNull();
    expect(isGuestId(newVisitId())).toBe(true);
    expect(isGuestId(`m_${"a".repeat(22)}`)).toBe(false);
  });
});
