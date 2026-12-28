# Contributing

## Add a provider

Providers work like the ones of the AI SDK. Yours lives in your own repository and you publish it as your own package. Nobody has to approve it before people can use it.

1. Create a package that depends on `@travel-sdk/provider`. Add `@travel-sdk/provider-utils` if you want its helpers for settings, booking references and `fetch`.
2. Export a function that returns a `TravelProviderV1`:

   ```ts
   import {
     ProviderError,
     type SearchPart,
     type TravelProviderV1,
   } from "@travel-sdk/provider";
   import { loadSetting } from "@travel-sdk/provider-utils";

   export interface AcmeSettings {
     /** Your key. `ACME_API_KEY` by default. */
     apiKey?: string;
   }

   export function acme(settings: AcmeSettings = {}): TravelProviderV1 {
     return {
       specificationVersion: "v1",
       provider: "acme",
       verticals: ["stay"],
       async *doSearch({ request, abortSignal }): AsyncGenerator<SearchPart> {
         const apiKey = loadSetting({
           description: "Acme's API key",
           environmentVariableName: "ACME_API_KEY",
           settingName: "apiKey",
           settingValue: settings.apiKey,
         });
         const response = await fetch("https://api.acme.example/hotels", {
           body: JSON.stringify(request),
           headers: { authorization: `Bearer ${apiKey}` },
           method: "POST",
           signal: abortSignal,
         });
         if (!response.ok) {
           throw new ProviderError({ provider: "acme", reason: "unavailable" });
         }
         yield { type: "offers", offers: toOffers(await response.json()) };
       },
     };
   }
   ```

3. Leave out the methods the supplier can't do. Only `doSearch` is required.
4. In `doBook` and `doCancel`, throw `OutcomeUnknownError` when the answer got lost and the supplier may have acted. The SDK never repeats those calls.
5. Publish the package under your own name.
6. Open a pull request here that adds a page about your provider to the documentation: what it sells, how to get an account, its settings and what it can't do.

`@travel-sdk/connector-kit` is the runtime of the providers in this repository. It changes without notice, so don't build yours on it.

## Change something here

```bash
bun install
bun run build
bun run typecheck
bun run test
```

The packages import each other's build: run `bun run build` again after a change in one that another uses.

This repository is generated from the one where Trama develops the SDK. A pull request is reviewed here, applied there, and comes back with the next export, so its commit won't be the one you wrote.

Report a bug with the provider, the request without any traveler's data, and the error you got.

## License

Your contribution is licensed under the [Apache License 2.0](LICENSE).
