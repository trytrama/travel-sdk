# @travel-sdk/provider

The interface that a provider of the [Travel SDK](https://travel-sdk.dev) implements, and the errors it throws. Install it to write a provider. An app only needs `travel-sdk`, which exports the same types.

```bash
npm install @travel-sdk/provider @travel-sdk/provider-utils
```

```ts
import type { TravelProviderV1 } from "@travel-sdk/provider";

export function myProvider(): TravelProviderV1 {
  return {
    specificationVersion: "v1",
    provider: "my-provider",
    verticals: ["stay"],
    async *doSearch({ request }) {
      console.log("Searching in", request.place.name);
      yield { type: "offers", offers: [] };
    },
  };
}
```

How to write one, step by step: https://travel-sdk.dev/docs/providers/custom

Apache-2.0
