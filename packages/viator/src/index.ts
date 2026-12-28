import {
  createConnectorProvider,
  type ProviderSettings,
} from "@travel-sdk/connector-kit";
import type { TravelProviderV1 } from "@travel-sdk/provider";
import { loadSetting } from "@travel-sdk/provider-utils";

import { createViatorConnector } from "./connector/viator-connector.ts";

export interface ViatorSettings extends ProviderSettings {
  /** Your partner key. `VIATOR_API_KEY` by default. */
  apiKey?: string;
}

/**
 * Tours and activities of Viator, with your own partner account. It searches;
 * the traveler buys on viator.com, at the offer's `redirect.url`, which
 * credits the sale to your account.
 */
export function viator(settings: ViatorSettings = {}): TravelProviderV1 {
  return createConnectorProvider({
    connector: createViatorConnector(),
    credential: () => ({
      apiKey: loadSetting({
        description: "Viator's API key",
        environmentVariableName: "VIATOR_API_KEY",
        settingName: "apiKey",
        settingValue: settings.apiKey,
      }),
    }),
    settings,
  });
}
