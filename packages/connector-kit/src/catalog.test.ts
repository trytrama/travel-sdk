import { expect, test, vi } from "vitest";

import { cachedLoad, catalogOf } from "./catalog.ts";
import type { ProductContent } from "./runtime/connector.ts";

const office = (
  supplierProductRef: string,
  geo?: { lat: number; lng: number },
  city = "MIA"
) =>
  ({
    content: {},
    name: supplierProductRef,
    place: {
      country: "US",
      ...(geo && { geo }),
      name: "Miami",
      supplierPlaceIds: { acme: city },
    },
    supplierProductRef,
  }) as unknown as ProductContent;

const MIAMI = { lat: 25.7617, lng: -80.1918 };
const items = [
  office("beach", { lat: 25.7907, lng: -80.13 }),
  office("center", { lat: 25.7743, lng: -80.1937 }),
  office("orlando", { lat: 28.5383, lng: -81.3792 }, "ORL"),
  office("no-geo"),
];

test("what is near comes nearest first, inside the radius", async () => {
  const found = await catalogOf("acme", items).nearPoint({
    ...MIAMI,
    country: "US",
    limit: 10,
    radiusKm: 25,
  });

  expect(found.map(({ supplierProductRef }) => supplierProductRef)).toEqual([
    "center",
    "beach",
  ]);
  expect(found[0]?.distanceKm).toBeCloseTo(1.4, 1);
});

test("a supplier's place brings only what is in it", async () => {
  const catalog = catalogOf("acme", items);

  await expect(
    catalog.inSupplierPlace({
      country: "US",
      limit: 10,
      supplierPlaceId: "ORL",
    })
  ).resolves.toMatchObject([{ supplierProductRef: "orlando" }]);
  await expect(
    catalog.inSupplierPlace({ country: "AR", limit: 10 })
  ).resolves.toEqual([]);
});

test("searches at the same time share one load, and a failed one is not kept", async () => {
  const load = vi
    .fn<() => Promise<number>>()
    .mockRejectedValueOnce(new Error("down"))
    .mockResolvedValue(7);
  const read = cachedLoad(load, 60_000);

  const failed = await Promise.allSettled([read(), read()]);
  expect(failed.map(({ status }) => status)).toEqual(["rejected", "rejected"]);
  expect(load).toHaveBeenCalledTimes(1);
  await expect(Promise.all([read(), read()])).resolves.toEqual([7, 7]);
  expect(load).toHaveBeenCalledTimes(2);
});

test("a list past its time is read again", async () => {
  vi.useFakeTimers();
  try {
    const load = vi.fn(async () => 1);
    const read = cachedLoad(load, 1000);
    await read();
    vi.advanceTimersByTime(1001);
    await read();
    expect(load).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
