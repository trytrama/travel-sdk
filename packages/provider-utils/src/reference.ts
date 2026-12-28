/**
 * Ids the SDK makes: a prefix, `_` and a UUIDv7 in Crockford base32, so they
 * sort by the time they were made.
 */
const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
const SUFFIX_LENGTH = 26;
const BASE = 32n;
const REFERENCE = /^bkg_[0-7][0-9a-hjkmnp-tv-z]{25}$/;

function randomBits(count: bigint): bigint {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  let value = 0n;
  for (const byte of bytes) {
    value = value * 256n + BigInt(byte);
  }
  return value % 2n ** count;
}

function createId(prefix: string): string {
  // UUIDv7: 48 bits of time, the version, 12 random bits, the variant and 62
  // random bits.
  let value =
    (BigInt(Date.now()) % 2n ** 48n) * 2n ** 80n +
    7n * 2n ** 76n +
    randomBits(12n) * 2n ** 64n +
    2n * 2n ** 62n +
    randomBits(62n);
  let suffix = "";
  for (let index = 0; index < SUFFIX_LENGTH; index += 1) {
    suffix = `${ALPHABET[Number(value % BASE)]}${suffix}`;
    value /= BASE;
  }
  return `${prefix}_${suffix}`;
}

/** An id for an offer. */
export function createOfferId(): string {
  return createId("off");
}

/** A reference for a booking. Make it and store it before you book. */
export function createBookingReference(): string {
  return createId("bkg");
}

export function isBookingReference(value: string): boolean {
  return REFERENCE.test(value);
}
