import {
  coveredCountriesOf,
  type ProductContent,
} from "./runtime/connector.ts";
import type {
  StoredProducts,
  StoredProductNearPoint,
} from "./runtime/context.ts";

const EARTH_RADIUS_KM = 6371;
const MAX_RADIUS_KM = 50;

const radians = (degrees: number) => (degrees * Math.PI) / 180;

function distanceKm(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number }
): number {
  const lat = radians(to.lat - from.lat) / 2;
  const lng = radians(to.lng - from.lng) / 2;
  const half =
    Math.sin(lat) ** 2 +
    Math.cos(radians(from.lat)) *
      Math.cos(radians(to.lat)) *
      Math.sin(lng) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(half)));
}

/** A supplier's list of offices, hotels or packages, as a search reads it. */
export function catalogOf(
  connectorId: string,
  items: readonly ProductContent[]
): Required<StoredProducts> {
  const byCountry = new Map<string, ProductContent[]>();
  for (const item of items) {
    for (const country of coveredCountriesOf(item)) {
      const listed = byCountry.get(country) ?? [];
      listed.push(item);
      byCountry.set(country, listed);
    }
  }
  const stored = (item: ProductContent) => ({
    content: item.content,
    name: item.name,
    productId: item.supplierProductRef,
    supplierProductRef: item.supplierProductRef,
  });
  return {
    inSupplierPlace: async ({ country, limit, supplierPlaceId }) =>
      (byCountry.get(country) ?? [])
        .filter(
          ({ place }) =>
            supplierPlaceId === undefined ||
            place?.supplierPlaceIds?.[connectorId] === supplierPlaceId
        )
        .slice(0, limit)
        .map(stored),
    nearPoint: async ({ country, lat, limit, lng, radiusKm }) => {
      const found: StoredProductNearPoint[] = [];
      for (const item of byCountry.get(country) ?? []) {
        if (item.place?.geo) {
          const distance = distanceKm({ lat, lng }, item.place.geo);
          if (distance <= Math.min(radiusKm, MAX_RADIUS_KM)) {
            found.push({
              ...stored(item),
              distanceKm: distance,
              place: item.place,
            });
          }
        }
      }
      return found.sort((a, b) => a.distanceKm - b.distanceKm).slice(0, limit);
    },
  };
}

/**
 * Keeps what `load` answers for `ttlMs`. Searches that arrive while it loads
 * share the load, and one that fails is not kept.
 */
export function cachedLoad<T>(
  load: () => Promise<T>,
  ttlMs: number
): () => Promise<T> {
  let kept: { expiresAt: number; value: Promise<T> } | undefined;
  return () => {
    if (kept === undefined || kept.expiresAt <= Date.now()) {
      const entry = { expiresAt: Date.now() + ttlMs, value: load() };
      kept = entry;
      entry.value.catch(() => {
        if (kept === entry) {
          kept = undefined;
        }
      });
    }
    return kept.value;
  };
}
