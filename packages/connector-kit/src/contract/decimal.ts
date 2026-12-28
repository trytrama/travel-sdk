import { z } from "zod";

const DECIMAL = /^\d+(?:\.\d+)?$/;

export const decimalStringSchema = z.string().regex(DECIMAL);

function divideRounded(numerator: bigint, denominator: bigint): bigint {
  const negative = numerator < 0n;
  const magnitude = negative ? -numerator : numerator;
  const rounded = (magnitude * 2n + denominator) / (denominator * 2n);
  return negative ? -rounded : rounded;
}

export function multiplyByDecimal(
  amount: number,
  rate: string,
  shift = 0
): number {
  if (!DECIMAL.test(rate)) {
    throw new TypeError(`Not a decimal string: ${rate}`);
  }
  const [whole = "0", fraction = ""] = rate.split(".");
  let numerator = BigInt(amount) * BigInt(`${whole}${fraction}`);
  let denominator = 10n ** BigInt(fraction.length);
  if (shift >= 0) {
    numerator *= 10n ** BigInt(shift);
  } else {
    denominator *= 10n ** BigInt(-shift);
  }
  return Number(divideRounded(numerator, denominator));
}
