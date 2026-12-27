/**
 * Wallet addresses as member ids. A signed-in person's id is their address in
 * the mixed case of EIP-55, whose capitals are a checksum. People type the
 * same address in any case, so ids are compared without it.
 */

const WALLET = /^0x[0-9a-f]{40}$/i;

export const isWallet = (id: string) => WALLET.test(id);

/** Whether two ids mean the same person. Ids that aren't addresses compare exactly. */
export function sameId(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  if (!a || !b) return false;
  return (
    a === b ||
    (isWallet(a) && isWallet(b) && a.toLowerCase() === b.toLowerCase())
  );
}

/** The item with this id. An exact match wins over one in another case. */
export function findById<T extends { id: string }>(
  items: readonly T[],
  id: string,
): T | null {
  return (
    items.find((item) => item.id === id) ??
    items.find((item) => sameId(item.id, id)) ??
    null
  );
}

/** How an id is stored: an address in EIP-55 form, any other id unchanged. */
export function storedId(id: string): string {
  if (!isWallet(id)) return id;
  const digits = id.slice(2).toLowerCase();
  const hash = keccak256(digits);
  let address = "0x";
  for (let index = 0; index < digits.length; index += 1) {
    const byte = hash[index >> 1];
    const nibble = index % 2 ? byte & 15 : byte >> 4;
    address += nibble > 7 ? digits[index].toUpperCase() : digits[index];
  }
  return address;
}

const MASK = (1n << 64n) - 1n;
const RATE = 136;

const rotate = (lane: bigint, by: bigint) =>
  ((lane << by) | (lane >> (64n - by))) & MASK;

/**
 * Keccak-256 of a short ASCII text (one block). Written out here because
 * Switchboard installs this package without dependencies, and SHA3-256, which
 * the platform has, pads differently.
 */
function keccak256(text: string): Uint8Array {
  const block = new Uint8Array(RATE);
  block.set(new TextEncoder().encode(text));
  block[text.length] ^= 0x01;
  block[RATE - 1] ^= 0x80;
  // The state is 5 × 5 lanes of 64 bits, lane (x, y) at x + 5y.
  const state = Array.from({ length: 25 }, () => 0n);
  block.forEach((byte, index) => {
    state[index >> 3] |= BigInt(byte) << BigInt(8 * (index % 8));
  });
  let register = 1;
  for (let round = 0; round < 24; round += 1) {
    const columns = [0, 1, 2, 3, 4].map(
      (x) =>
        state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20],
    );
    for (let index = 0; index < 25; index += 1) {
      const x = index % 5;
      state[index] ^= columns[(x + 4) % 5] ^ rotate(columns[(x + 1) % 5], 1n);
    }
    let [x, y] = [1, 0];
    let moved = state[1];
    for (let step = 1; step <= 24; step += 1) {
      [x, y] = [y, (2 * x + 3 * y) % 5];
      const kept = state[x + 5 * y];
      state[x + 5 * y] = rotate(moved, BigInt(((step * (step + 1)) / 2) % 64));
      moved = kept;
    }
    for (let row = 0; row < 25; row += 5) {
      const lanes = state.slice(row, row + 5);
      for (let column = 0; column < 5; column += 1) {
        state[row + column] =
          lanes[column] ^
          (~lanes[(column + 1) % 5] & MASK & lanes[(column + 2) % 5]);
      }
    }
    // The round constant's bits come from a shift register.
    for (let bit = 0; bit < 7; bit += 1) {
      if (register & 1) state[0] ^= 1n << BigInt((1 << bit) - 1);
      register = (register << 1) ^ (register & 0x80 ? 0x171 : 0);
    }
  }
  return Uint8Array.from({ length: 32 }, (_, index) =>
    Number((state[index >> 3] >> BigInt(8 * (index % 8))) & 0xffn),
  );
}
