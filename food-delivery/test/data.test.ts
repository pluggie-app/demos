import { describe, expect, it } from "vitest";
import {
  ALL_DISHES,
  DELIVERY_FEE,
  RESTAURANTS,
  formatMoney,
  nextStatus,
  orderTotal,
  stepToward,
} from "../src/data.js";

describe("sample data", () => {
  it("has unique SKUs and slugs", () => {
    expect(new Set(ALL_DISHES.map((d) => d.sku)).size).toBe(ALL_DISHES.length);
    expect(new Set(RESTAURANTS.map((r) => r.slug)).size).toBe(RESTAURANTS.length);
  });

  it("prices every dish in whole cents", () => {
    for (const d of ALL_DISHES) expect(Number.isInteger(d.price) && d.price > 0).toBe(true);
  });
});

describe("orderTotal", () => {
  const prices = new Map([
    ["A", 1000],
    ["B", 250],
  ]);

  it("sums lines and adds the delivery fee", () => {
    expect(
      orderTotal(
        [
          { sku: "A", qty: 2 },
          { sku: "B", qty: 1 },
        ],
        prices,
      ),
    ).toBe(2250 + DELIVERY_FEE);
  });

  it("refuses an unpriced SKU and a bad quantity", () => {
    expect(() => orderTotal([{ sku: "Z", qty: 1 }], prices)).toThrow(/no price for Z/);
    expect(() => orderTotal([{ sku: "A", qty: 0 }], prices)).toThrow(/bad quantity/);
  });
});

describe("workflow and movement", () => {
  it("walks the order states and stops at the end", () => {
    expect(nextStatus("placed")).toBe("accepted");
    expect(nextStatus("picked_up")).toBe("delivered");
    expect(nextStatus("delivered")).toBeNull();
    expect(nextStatus("cancelled")).toBeNull();
  });

  it("steps toward a target", () => {
    const a = { lat: 52.37, lng: 4.89 };
    const b = { lat: 52.38, lng: 4.9 };
    expect(stepToward(a, b, 0.5)).toEqual({ lat: 52.375, lng: 4.895 });
  });

  it("formats money", () => {
    expect(formatMoney(1249)).toBe("12.49 USD");
  });
});
