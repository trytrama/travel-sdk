import type {
  Activity,
  ActivityRating,
} from "@travel-sdk/connector-kit/contract/activity";
import { ACTIVITY_PHOTO_LIMIT } from "@travel-sdk/connector-kit/contract/activity";
import { currencyCodeSchema } from "@travel-sdk/connector-kit/contract/codes";
import {
  decimalStringSchema,
  multiplyByDecimal,
} from "@travel-sdk/connector-kit/contract/decimal";
import { currencyMinorUnits } from "@travel-sdk/connector-kit/contract/fx";
import type { Money } from "@travel-sdk/connector-kit/contract/money";
import {
  type OfferRedirect,
  offerRedirectSchema,
} from "@travel-sdk/connector-kit/contract/offer";
import type { Policy } from "@travel-sdk/connector-kit/contract/policy";

const SELLER = "Viator";

const VIATOR_DOMAIN = "viator.com";

const PHOTO_MAX_WIDTH = 720;

const REVIEW_PROVIDERS: Readonly<Record<string, string>> = {
  TRIPADVISOR: "Tripadvisor",
  VIATOR: "Viator",
};

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const recordsOf = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter(isRecord) : [];

export function textOf(value: unknown): string | undefined {
  const text = typeof value === "string" ? value.trim() : "";
  return text === "" ? undefined : text;
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function moneyOf(value: unknown, currency: unknown): Money | undefined {
  const code = currencyCodeSchema.safeParse(currency);
  const decimal = decimalStringSchema.safeParse(
    typeof value === "number" ? String(value) : undefined
  );
  if (!(code.success && decimal.success)) {
    return undefined;
  }
  const units = currencyMinorUnits(code.data);
  const [, fraction = ""] = decimal.data.split(".");
  const amount = multiplyByDecimal(1, decimal.data, units);
  return amount > 0 &&
    Number(fraction.slice(units)) === 0 &&
    Number.isSafeInteger(amount)
    ? { amount, currency: code.data }
    : undefined;
}

function redirectOf(productUrl: unknown): OfferRedirect | undefined {
  if (typeof productUrl !== "string") {
    return undefined;
  }
  const redirect = offerRedirectSchema.safeParse({
    priceBasis: "from_per_person",
    seller: SELLER,
    url: productUrl,
  });
  if (!redirect.success) {
    return undefined;
  }
  const { hostname, password, username } = new URL(productUrl);
  const onViator =
    hostname === VIATOR_DOMAIN || hostname.endsWith(`.${VIATOR_DOMAIN}`);
  return onViator && username === "" && password === ""
    ? { ...redirect.data, url: productUrl }
    : undefined;
}

function photoOf(image: Record<string, unknown>): string | undefined {
  let best: { url: string; width: number } | undefined;
  for (const { url, width } of recordsOf(image.variants)) {
    if (
      typeof url === "string" &&
      url.startsWith("https://") &&
      URL.canParse(url) &&
      typeof width === "number" &&
      width <= PHOTO_MAX_WIDTH &&
      width > (best?.width ?? 0)
    ) {
      best = { url, width };
    }
  }
  return best?.url;
}

function photosOf(images: unknown): string[] {
  const all = recordsOf(images);
  const ordered = [
    ...all.filter(({ isCover }) => isCover === true),
    ...all.filter(({ isCover }) => isCover !== true),
  ];
  return [...new Set(ordered.flatMap((image) => photoOf(image) ?? []))].slice(
    0,
    ACTIVITY_PHOTO_LIMIT
  );
}

function ratingOf(reviews: unknown): ActivityRating | undefined {
  if (!isRecord(reviews)) {
    return undefined;
  }
  const { combinedAverageRating: average, totalReviews: reviewCount } = reviews;
  const providers = recordsOf(reviews.sources).flatMap(
    ({ provider, totalCount }) =>
      typeof provider === "string" && totalCount !== 0
        ? [REVIEW_PROVIDERS[provider] ?? provider]
        : []
  );
  return typeof average === "number" &&
    average > 0 &&
    average <= 5 &&
    typeof reviewCount === "number" &&
    Number.isInteger(reviewCount) &&
    reviewCount > 0 &&
    providers.length > 0
    ? {
        average: Math.round(average * 10) / 10,
        reviewCount,
        source: [...new Set(providers)].join(", "),
      }
    : undefined;
}

function durationOf(duration: unknown): number | undefined {
  const minutes = isRecord(duration)
    ? duration.fixedDurationInMinutes
    : undefined;
  return typeof minutes === "number" &&
    Number.isInteger(minutes) &&
    minutes >= 1
    ? minutes
    : undefined;
}

export type DropReason = "id" | "link" | "price" | "title";

export interface ViatorProduct {
  activity: Pick<
    Activity,
    "description" | "durationMinutes" | "photos" | "rating" | "title"
  >;
  code: string;
  policies: Policy[];

  price: Money;
  redirect: OfferRedirect;
}

export function viatorProductOf(
  product: Record<string, unknown>
): DropReason | ViatorProduct {
  const code = textOf(product.productCode);
  if (code === undefined) {
    return "id";
  }
  const title = textOf(product.title);
  if (title === undefined) {
    return "title";
  }
  const pricing = isRecord(product.pricing) ? product.pricing : {};
  const summary = isRecord(pricing.summary) ? pricing.summary : {};
  const price = moneyOf(summary.fromPrice, pricing.currency);
  if (price === undefined) {
    return "price";
  }
  const redirect = redirectOf(product.productUrl);
  if (redirect === undefined) {
    return "link";
  }
  const description = textOf(product.description);
  const durationMinutes = durationOf(product.duration);
  const photos = photosOf(product.images);
  const rating = ratingOf(product.reviews);
  const flags: unknown[] = Array.isArray(product.flags) ? product.flags : [];
  return {
    activity: {
      ...(description === undefined ? {} : { description }),
      ...(durationMinutes === undefined ? {} : { durationMinutes }),
      ...(photos.length === 0 ? {} : { photos }),
      ...(rating === undefined ? {} : { rating }),
      title,
    },
    code,

    policies: flags.includes("FREE_CANCELLATION")
      ? [{ refundable: true, type: "cancellation" }]
      : [],
    price,
    redirect,
  };
}
