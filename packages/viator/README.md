# @trytrama/viator

Viator for the [Travel SDK](https://travel-sdk.dev): tours and activities, with your own partner account. The traveller buys on viator.com, at a link that credits the sale to you.

```bash
npm install @trytrama/travel-sdk @trytrama/viator
```

```ts
import { createTravel } from "@trytrama/travel-sdk";
import { viator } from "@trytrama/viator";

const travel = createTravel({ providers: [viator()] }); // VIATOR_API_KEY

const { offers } = await travel.search({
  vertical: "activity",
  place: { name: "Lisbon", country: "PT" },
  dates: { start: "2027-03-05", end: "2027-03-06" },
  parties: [{ age: 34, type: "adult", residenceCountry: "ES" }],
});

for (const offer of offers) {
  console.log(offer.activity.title, offer.redirect?.url);
}
```

Settings and notes: https://travel-sdk.dev/docs/providers/viator

Apache-2.0
