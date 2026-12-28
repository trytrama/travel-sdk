import { z } from "zod";

import { moneySchema } from "./money.ts";

export const supplierPriceSchema = z
  .strictObject({
    commission: moneySchema.optional(),
    gross: moneySchema.optional(),
    net: moneySchema.optional(),
  })
  .superRefine((price, ctx) => {
    const issue = (message: string, path: string[]) =>
      ctx.addIssue({ code: "custom", message, path });

    const reference = price.gross ?? price.net;
    if (!reference) {
      issue("net or gross is required", ["net"]);
      return;
    }
    let consistent = true;
    for (const field of ["net", "commission", "gross"] as const) {
      const money = price[field];
      if (!money) {
        continue;
      }
      if (money.currency !== reference.currency) {
        issue(`every amount must be in ${reference.currency}`, [field]);
        consistent = false;
      }
      if (money.amount < 0) {
        issue("amounts in a price cannot be negative", [field]);
        consistent = false;
      }
    }
    if (
      consistent &&
      price.net &&
      price.commission &&
      price.gross &&
      price.gross.amount !== price.net.amount + price.commission.amount
    ) {
      issue("gross must equal net + commission", ["gross"]);
    }
  });
