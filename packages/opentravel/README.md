# @trytrama/opentravel

[OpenTravel](https://opentravel.sh) for the [Travel SDK](https://travel-sdk.dev): several travel suppliers behind one key.

OpenTravel is in private beta. How to ask for a key is in the [documentation](https://travel-sdk.dev/docs/providers/opentravel).

```bash
npm install @trytrama/travel-sdk @trytrama/opentravel
```

```ts
import { opentravel } from "@trytrama/opentravel";
import { createTravel } from "@trytrama/travel-sdk";

const travel = createTravel({ providers: [opentravel()] }); // OPENTRAVEL_API_KEY

const { offers } = await travel.search({
  vertical: "stay",
  place: { name: "Lisbon", country: "PT" },
  dates: { start: "2027-03-03", end: "2027-03-07" },
  parties: [{ age: 34, type: "adult", residenceCountry: "ES" }],
});
```

Apache-2.0
