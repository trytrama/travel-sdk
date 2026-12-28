# Travel SDK

One TypeScript interface to search and book travel with any supplier, from your app or your AI agent. Each supplier is a package you install, and you use your own account with it.

It is free and open source, under the Apache License 2.0.

Documentation: https://travel-sdk.dev/docs

## Install

```bash
npm install @trytrama/travel-sdk @trytrama/viator
```

It runs on Node 20.3 or later, Bun, Deno and Cloudflare Workers. Keep your keys on your server.

## Search

```ts
import { createTravel, describeOffer } from "@trytrama/travel-sdk";
import { viator } from "@trytrama/viator";

// The key of your Viator partner account, or VIATOR_API_KEY.
const travel = createTravel({
  providers: [viator({ apiKey: process.env.VIATOR_API_KEY })],
});

const { offers, providers } = await travel.search({
  vertical: "activity",
  place: { country: "GB", name: "Edinburgh" },
  dates: { start: "2027-02-10", end: "2027-02-11" },
  parties: [{ type: "adult", age: 34, residenceCountry: "AR" }],
});

for (const offer of offers) {
  console.log(describeOffer(offer), offer.redirect?.url);
}
```

`providers` says what each supplier answered, so one that fails does not hide the offers of the others.

Viator sells its activities on its own site: send the traveler to `offer.redirect.url`. With the suppliers that take bookings, `travel.book` books the offer, up to the price you set in `maxTotal`.

## Packages

| Package | What it is |
| --- | --- |
| [`@trytrama/travel-sdk`](packages/travel-sdk) | One interface to search and book travel with any provider, from your app or your AI agent. |
| [`@trytrama/provider`](packages/provider) | The interface a provider of the Travel SDK implements. |
| [`@trytrama/provider-utils`](packages/provider-utils) | What providers of the Travel SDK share: settings, references and fetch. |
| [`@trytrama/connector-kit`](packages/connector-kit) | The runtime behind the Travel SDK's own providers. |
| [`@trytrama/opentravel`](packages/opentravel) | OpenTravel for the Travel SDK: every supplier Trama has an agreement with, on one key. |
| [`@trytrama/viator`](packages/viator) | Viator for the Travel SDK: tours and activities. |

## AI agents

`@trytrama/travel-sdk/agent` has the tools for an agent, and `@trytrama/travel-sdk/ai` gives them in the shape of the AI SDK. The model picks the offer. Your code approves the price and supplies the travelers' data.

## Tests

`@trytrama/travel-sdk/test` has a provider with no supplier behind it. See [examples/mock-provider.ts](examples/mock-provider.ts).

## Write a provider

A provider is an object that implements `TravelProviderV1`, from `@trytrama/provider`. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to publish yours and have it listed in the documentation.

## License

[Apache License 2.0](LICENSE)
