import type { GeoPoint, Place } from "@travel-sdk/connector-kit/contract/place";

import { isRecord, parseJson, recordsOf, textOf } from "./viator-api.ts";

export const VIATOR_PLACE_KEY = "viator";

const NEAREST_RADIUS_KM = 60;

const EARTH_RADIUS_KM = 6371;

const COMBINING_MARKS_FIRST = 0x03_00;

const COMBINING_MARKS_LAST = 0x03_6f;

const COUNTRY_ALIASES: Readonly<Record<string, readonly string[]>> = {
  BA: ["Bosnia and Herzegovina"],
  BS: ["The Bahamas"],
  CD: ["Democratic Republic of the Congo"],
  CI: ["Ivory Coast"],
  CZ: ["Czech Republic"],
  GB: ["England", "Northern Ireland", "Scotland", "Wales"],
  GM: ["The Gambia"],
  HK: ["Hong Kong", "Hong Kong SAR"],
  MK: ["Macedonia"],
  MM: ["Myanmar", "Burma"],
  MO: ["Macau", "Macau SAR", "Macao"],
  PS: ["Palestine"],
  TR: ["Turkey"],
  US: ["USA", "United States of America"],
  VA: ["Vatican City"],
};

export interface CountryDestination {
  center?: GeoPoint;
  id: string;
  name: string;
  type?: string;
}

export interface ViatorDestination extends CountryDestination {
  lineage: readonly string[];
}

function fold(value: string): string {
  let folded = "";
  for (const char of value.normalize("NFD")) {
    const code = char.codePointAt(0) ?? 0;
    if (code < COMBINING_MARKS_FIRST || code > COMBINING_MARKS_LAST) {
      folded += char === "&" ? "and" : char;
    }
  }
  return folded.toLowerCase().split(" ").filter(Boolean).join(" ");
}

function geoOf(center: unknown): GeoPoint | undefined {
  if (!isRecord(center)) {
    return undefined;
  }
  const { latitude: lat, longitude: lng } = center;
  return typeof lat === "number" && typeof lng === "number"
    ? { lat, lng }
    : undefined;
}

export function destinationsOf(body: unknown): ViatorDestination[] | undefined {
  if (!(isRecord(body) && Array.isArray(body.destinations))) {
    return undefined;
  }
  return recordsOf(body.destinations).flatMap((item) => {
    const name = textOf(item.name);
    const id = item.destinationId;
    if (name === undefined || typeof id !== "number") {
      return [];
    }
    const center = geoOf(item.center);
    const type = textOf(item.type);
    return [
      {
        ...(center === undefined ? {} : { center }),
        id: String(id),
        lineage: (textOf(item.lookupId) ?? "").split("."),
        name,
        ...(type === undefined ? {} : { type }),
      },
    ];
  });
}

function countryNamesOf(country: string): ReadonlySet<string> {
  const english = new Intl.DisplayNames(["en"], { type: "region" }).of(country);
  return new Set(
    [english ?? [], COUNTRY_ALIASES[country] ?? []].flat().map(fold)
  );
}

export function destinationsIn(
  destinations: readonly ViatorDestination[],
  country: string
): ViatorDestination[] {
  const names = countryNamesOf(country);
  const roots = new Set(
    destinations
      .filter(({ name, type }) => type === "COUNTRY" && names.has(fold(name)))
      .map(({ id }) => id)
  );
  return destinations.filter(
    ({ id, lineage }) =>
      roots.has(id) || lineage.some((part) => roots.has(part))
  );
}

const radians = (degrees: number) => (degrees * Math.PI) / 180;

function distanceKm(a: GeoPoint, b: GeoPoint): number {
  const h =
    Math.sin(radians(b.lat - a.lat) / 2) ** 2 +
    Math.cos(radians(a.lat)) *
      Math.cos(radians(b.lat)) *
      Math.sin(radians(b.lng - a.lng) / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

function nearest(
  destinations: readonly CountryDestination[],
  geo: GeoPoint,
  radiusKm: number
): CountryDestination | undefined {
  let best: { distance: number; destination: CountryDestination } | undefined;
  for (const destination of destinations) {
    const distance =
      destination.center === undefined
        ? Number.POSITIVE_INFINITY
        : distanceKm(geo, destination.center);
    if (distance <= radiusKm && distance < (best?.distance ?? Infinity)) {
      best = { destination, distance };
    }
  }
  return best?.destination;
}

export function destinationFor(
  inCountry: readonly CountryDestination[],
  { geo, name }: Pick<Place, "geo" | "name">
): CountryDestination | undefined {
  const folded = fold(name);
  const named = inCountry.filter((item) => fold(item.name) === folded);
  if (named.length > 0) {
    return (
      (geo && nearest(named, geo, Number.POSITIVE_INFINITY)) ??
      named.find(({ type }) => type === "CITY") ??
      named[0]
    );
  }
  return geo && nearest(inCountry, geo, NEAREST_RADIUS_KM);
}

type CachedDestination = readonly [
  id: string,
  name: string,
  type: string | null,
  lat: number | null,
  lng: number | null,
];

export const cacheKeyOf = (country: string): string =>
  `destinations:${country}`;

export function encodeDestinations(
  destinations: readonly CountryDestination[]
): string {
  const decimals = (value: number | undefined) =>
    value === undefined ? null : Number(value.toFixed(4));
  return JSON.stringify(
    destinations.map(({ center, id, name, type }): CachedDestination => [
      id,
      name,
      type ?? null,
      decimals(center?.lat),
      decimals(center?.lng),
    ])
  );
}

export function decodeDestinations(
  text: string | undefined
): CountryDestination[] | undefined {
  const entries = parseJson(text ?? "");
  if (!Array.isArray(entries)) {
    return undefined;
  }
  return entries.flatMap((entry: unknown) => {
    if (!Array.isArray(entry)) {
      return [];
    }
    const [id, name, type, lat, lng] = entry as unknown[];
    if (typeof id !== "string" || typeof name !== "string") {
      return [];
    }
    const center = geoOf({ latitude: lat, longitude: lng });
    return [
      {
        ...(center === undefined ? {} : { center }),
        id,
        name,
        ...(typeof type === "string" ? { type } : {}),
      },
    ];
  });
}
