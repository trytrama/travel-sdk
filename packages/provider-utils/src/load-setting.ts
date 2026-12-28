import { LoadSettingError } from "@travel-sdk/provider";

export interface LoadSettingOptions {
  /** Read when the app passed nothing, such as `VIATOR_API_KEY`. */
  environmentVariableName: string;
  /** The option's name in the provider, such as `apiKey`. */
  settingName: string;
  /** Who needs it, for the message. */
  description: string;
  /** What the app passed. */
  settingValue: string | undefined;
}

function environmentVariable(name: string): string | undefined {
  // Not every runtime has a `process`.
  const env = (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process?.env;
  return env?.[name];
}

/** The setting the app passed, or the one of its environment variable. */
export function loadOptionalSetting(
  options: Pick<LoadSettingOptions, "environmentVariableName" | "settingValue">
): string | undefined {
  const value =
    options.settingValue ??
    environmentVariable(options.environmentVariableName);
  return value === "" ? undefined : value;
}

/** Like `loadOptionalSetting`, and says how to set it when there is none. */
export function loadSetting(options: LoadSettingOptions): string {
  const value = loadOptionalSetting(options);
  if (value === undefined) {
    throw new LoadSettingError(
      `${options.description} is missing. Pass \`${options.settingName}\` or set ${options.environmentVariableName}.`
    );
  }
  return value;
}
