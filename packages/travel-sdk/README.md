# @trytrama/travel-sdk

One TypeScript interface to search and book hotels, flights, activities, packages, cars and travel insurance, from your app or your AI agent. You choose the providers and use your own account with each one.

```bash
npm install @trytrama/travel-sdk @trytrama/viator
```

```ts
import { createTravel, formatMoney, offerPrice } from "@trytrama/travel-sdk";
import { viator } from "@trytrama/viator";

const travel = createTravel({ providers: [viator()] }); // VIATOR_API_KEY

const { offers, providers } = await travel.search({
  vertical: "activity",
  place: { name: "Lisbon", country: "PT" },
  dates: { start: "2027-03-05", end: "2027-03-06" },
  parties: [{ age: 34, type: "adult", residenceCountry: "ES" }],
});

for (const offer of offers) {
  console.log(offer.activity.title, formatMoney(offerPrice(offer)));
}
```

- Every provider is asked at once, and one that fails doesn't fail the search: `providers` says what each one answered.
- `book` takes a `maxTotal`, so nothing is booked over the price you agreed to.
- When a supplier doesn't say whether it booked, you get an `OutcomeUnknownError` and a reference to check it with.
- `@trytrama/travel-sdk/agent` has tools for an AI agent, and `@trytrama/travel-sdk/ai` the same ones for the AI SDK (`ai` version 6).
- `@trytrama/travel-sdk/test` has a provider for your tests, with no network.

Documentation and providers: https://travel-sdk.dev/docs

Apache-2.0
