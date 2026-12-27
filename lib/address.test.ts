import { describe, expect, it } from "vitest";
import { findById, sameId, storedId } from "./address.js";

// The examples of EIP-55 itself.
const ADDRESSES = [
  "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
  "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
  "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB",
  "0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb",
  "0x52908400098527886E0F7030069857D2E4169EE7",
  "0xde709f2102306220921060314715629080e2fb77",
];

describe("storedId", () => {
  it("writes an address in its EIP-55 form, whatever its case", () => {
    for (const address of ADDRESSES) {
      expect(storedId(address)).toBe(address);
      expect(storedId(address.toLowerCase())).toBe(address);
      expect(storedId(`0x${address.slice(2).toUpperCase()}`)).toBe(address);
    }
  });

  it("leaves other ids as they are", () => {
    for (const id of ["guest-ABC", "mailto:a@b.co", "0x12", ""])
      expect(storedId(id)).toBe(id);
  });
});

describe("sameId", () => {
  const [address] = ADDRESSES;

  it("ignores the case of an address only", () => {
    expect(sameId(address, address.toLowerCase())).toBe(true);
    expect(sameId(address, ADDRESSES[1])).toBe(false);
    expect(sameId("guest-a", "guest-a")).toBe(true);
    expect(sameId("guest-a", "guest-A")).toBe(false);
    expect(sameId("", "")).toBe(false);
    expect(sameId(null, address)).toBe(false);
  });

  it("finds the exact id first", () => {
    const items = [{ id: address.toLowerCase() }, { id: address }];
    expect(findById(items, address)).toBe(items[1]);
    expect(findById(items.slice(0, 1), address)).toBe(items[0]);
    expect(findById(items, "guest-a")).toBeNull();
  });
});
