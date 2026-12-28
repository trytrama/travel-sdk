import { z } from "zod";

export const currencyCodeSchema = z.string().regex(/^[A-Z]{3}$/);

export const countryCodeSchema = z.string().regex(/^[A-Z]{2}$/);

export type CountryCode = z.infer<typeof countryCodeSchema>;

export const isoDateSchema = z.iso.date();

export const isoDateTimeSchema = z.iso.datetime({ offset: true });
