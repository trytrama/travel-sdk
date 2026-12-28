/**
 * Searches and books with a provider that has no supplier behind it. It needs
 * no account and no network: `bun examples/mock-provider.ts`.
 */
import { createBookingReference, createTravel } from "@trytrama/travel-sdk";
import { createMockProvider } from "@trytrama/travel-sdk/test";

const travel = createTravel({ providers: [createMockProvider()] });

const { offers } = await travel.search({
  dates: { end: "2027-03-07", start: "2027-03-03" },
  parties: [{ age: 34, residenceCountry: "AR", type: "adult" }],
  place: { country: "PT", name: "Lisbon" },
  vertical: "stay",
});

const [offer] = offers;
if (!offer) {
  throw new Error("The mock provider had no offers.");
}

const booking = await travel.book({
  maxTotal: { amount: 48_200, currency: "USD" },
  offer,
  parties: [
    {
      age: 34,
      familyName: "Sample",
      givenName: "Ada",
      residenceCountry: "AR",
      type: "adult",
    },
  ],
  // Save it before you book: it finds the booking if the answer gets lost.
  reference: createBookingReference(),
});

console.log(booking.status, booking.supplierReference);
