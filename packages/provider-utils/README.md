# @travel-sdk/provider-utils

What most providers of the [Travel SDK](https://travel-sdk.dev) need: reading a key, moving requests to another address and making booking references. Install it to write a provider.

```bash
npm install @travel-sdk/provider @travel-sdk/provider-utils
```

```ts
import { loadSetting } from "@travel-sdk/provider-utils";

// The setting the app passed, or its environment variable. With neither, it
// throws an error that names both.
export function apiKeyOf(settings: { apiKey?: string }): string {
  return loadSetting({
    description: "Acme Hotels' API key",
    environmentVariableName: "ACME_HOTELS_API_KEY",
    settingName: "apiKey",
    settingValue: settings.apiKey,
  });
}
```

Every function: https://travel-sdk.dev/docs/provider-reference#utilities

Apache-2.0
