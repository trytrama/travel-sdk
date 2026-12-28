import {
  InvalidArgumentError,
  type OfferDetails,
  type Price,
  ProviderError,
  type ProviderOffer,
} from "@travel-sdk/provider";
import { createOfferId } from "@travel-sdk/provider-utils";

import type { Activity } from "./contract/activity.ts";
import { type Party, pricingPartyOf } from "./contract/party.ts";
/** Between the offers of a connector and the ones of the SDK. */
import type {
  OfferDraft,
  RecheckedOffer,
  StoredOffer,
} from "./runtime/connector.ts";
import { frozenActivity, recheckedActivity } from "./runtime/units.ts";

/**
 * What goes in an offer's `providerState`: the connector's own, and who the
 * price is for, which some suppliers need to price the offer again.
 */
interface KitState {
  parties: readonly Party[];
  state: Readonly<Record<string, unknown>>;
}

function kitStateOf(offer: ProviderOffer): KitState {
  const { parties, state } = offer.providerState;
  if (typeof state !== "object" || state === null || !Array.isArray(parties)) {
    throw new InvalidArgumentError({
      argument: "offer.providerState",
      message: "The offer is not the one a search returned.",
    });
  }
  return offer.providerState as unknown as KitState;
}

type Priced = Pick<OfferDraft, "commission" | "gross" | "net" | "redirect">;

function priceOf({ commission, gross, net, redirect }: Priced): Price {
  if (redirect) {
    return { gross: gross ?? net };
  }
  return {
    ...(commission && { commission }),
    ...(gross && { gross }),
    net,
  };
}

/** The part of an offer that says what is sold, under its vertical's name. */
function detailsOf(
  source: {
    [K in OfferDetails["vertical"]]?: unknown;
  } & { vertical: OfferDetails["vertical"] }
): OfferDetails {
  const { vertical } = source;
  return { [vertical]: source[vertical], vertical } as unknown as OfferDetails;
}

export function toProviderOffer(
  draft: OfferDraft,
  parties: readonly Party[]
): ProviderOffer {
  const priced = parties.map(pricingPartyOf);
  const details =
    draft.vertical === "activity"
      ? detailsOf({
          ...draft,
          activity: frozenActivity(draft.activity, priced).activity,
        })
      : detailsOf(draft);
  return {
    ...details,
    expiresAt: draft.expiresAt,
    policies: draft.policies,
    price: priceOf(draft),
    providerState: { parties: priced, state: draft.providerState },
    ...(draft.redirect && { redirect: draft.redirect }),
    supplierReference: draft.supplierRef,
  };
}

/** The offer as a connector takes it to recheck it or to book it. */
export function toStoredOffer(
  offer: ProviderOffer,
  operation: "book" | "recheck"
): StoredOffer {
  const { parties, state } = kitStateOf(offer);
  const net = offer.price.net ?? offer.price.gross;
  if (!net) {
    throw new InvalidArgumentError({
      argument: "offer.price",
      message: "The offer has no price.",
    });
  }
  const partyUnits =
    offer.vertical === "activity" ? offer.activity.partyUnits : undefined;
  return {
    ...(offer.price.commission && { commission: offer.price.commission }),
    ...(offer.price.gross && { gross: offer.price.gross }),
    expiresAt: offer.expiresAt,
    // Connectors take an id of ours only to name the offer in their logs.
    id: createOfferId(),
    net,
    ...(partyUnits && { partyUnits }),
    providerState: state,
    supplierRef: offer.supplierReference,
    vertical: offer.vertical,
    ...(operation === "recheck" && {
      ...(detailsOf(offer) as unknown as Partial<StoredOffer>),
      parties,
    }),
  };
}

/** A supplier may book fewer travellers than it priced, and not say so. */
export function assertSameTravellers(
  offer: ProviderOffer,
  parties: readonly Party[]
): void {
  const priced = kitStateOf(offer).parties.length;
  if (priced !== parties.length) {
    throw new InvalidArgumentError({
      argument: "parties",
      message: `The offer is for ${priced} travellers and \`parties\` has ${parties.length}.`,
    });
  }
}

/** The offer with what the supplier said now over what it said before. */
export function recheckedOffer(
  offer: ProviderOffer,
  answer: RecheckedOffer,
  provider: string
): ProviderOffer {
  if (answer.vertical !== offer.vertical) {
    throw new ProviderError({
      message: `${provider} answered another kind of offer.`,
      provider,
      reason: "invalid_response",
    });
  }
  const restated = answer[answer.vertical];
  let details: OfferDetails = detailsOf(offer);
  if (restated !== undefined) {
    details = detailsOf({
      ...answer,
      ...(offer.vertical === "activity" && {
        activity: recheckedActivity(restated as Activity, offer.activity),
      }),
    });
  }
  return {
    ...details,
    expiresAt: answer.expiresAt,
    policies: answer.policies ?? offer.policies,
    price: priceOf(answer),
    providerState: { ...offer.providerState, state: answer.providerState },
    supplierReference: answer.supplierRef,
  };
}
