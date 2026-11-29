import { describe, it, expect } from "vitest";
import {
  bundle,
  day,
  dealSchema,
  happyHour,
  itemSchema,
  reserveSchema,
  triage,
  type Item,
} from "./domain";
const product = (id: string, values: Partial<Item> = {}): Item => ({
  id,
  name: `Product ${id}`,
  sku: id,
  category: "Grocery",
  cost: 20,
  mrp: 40,
  stock: 12,
  expiry: day(20),
  velocity: 2,
  ...values,
});
describe("inventory triage", () => {
  it("prioritizes expiry within five days", () =>
    expect(
      triage(product("a", { expiry: day(5), stock: 30, velocity: 1 })),
    ).toBe("critical"));
  it("flags no stock and rapid depletion", () => {
    expect(triage(product("a", { stock: 0 }))).toBe("low");
    expect(triage(product("a", { stock: 2, velocity: 1 }))).toBe("low");
  });
  it("separates dead stock from healthy stock", () => {
    expect(triage(product("a", { velocity: 0 }))).toBe("dead");
    expect(triage(product("a", { stock: 100, velocity: 1 }))).toBe("dead");
    expect(triage(product("a"))).toBe("healthy");
  });
  it("uses exact date boundaries", () =>
    expect(triage(product("a", { expiry: day(6) }))).toBe("healthy"));
});
describe("bundle pricing", () => {
  it("keeps margin above the cost floor", () => {
    const v = bundle(
      product("a", { cost: 30, mrp: 60 }),
      product("b", { cost: 20, mrp: 50 }),
    );
    expect(v.price).toBeGreaterThanOrEqual(52.5);
    expect(v.savings).toBeGreaterThan(0);
    expect(v.margin).toBeGreaterThan(0);
  });
  it("rejects duplicate and unprofitable bundles", () => {
    expect(() => bundle(product("a"), product("a"))).toThrow();
    expect(() =>
      bundle(
        product("a", { cost: 50, mrp: 51 }),
        product("b", { cost: 50, mrp: 51 }),
      ),
    ).toThrow();
    expect(() =>
      bundle(
        product("a", { cost: 30, mrp: 40 }),
        product("b", { cost: 30, mrp: 40 }),
        50,
      ),
    ).toThrow();
  });
});
describe("Happy Hour", () => {
  it.each([
    [1079, 0],
    [1080, 15],
    [1199, 15],
    [1200, 30],
    [1289, 30],
    [1290, 45],
  ])("applies %i minute tier", (minutes, discount) =>
    expect(happyHour(100, 30, minutes).discount).toBe(discount),
  );
  it("keeps price above cost or restores MRP when a tier would erase margin", () => {
    expect(happyHour(100, 95, 1290).price).toBe(100);
    expect(happyHour(100, 55, 1290).price).toBe(100);
    expect(happyHour(100, 30, 1290).price).toBe(55);
  });
});
describe("request validation", () => {
  it("rejects invalid inventory money and calendar dates", () => {
    expect(itemSchema.safeParse(product("a", { cost: -1 })).success).toBe(
      false,
    );
    expect(
      itemSchema.safeParse(product("a", { expiry: "2026-02-31" })).success,
    ).toBe(false);
  });
  it("rejects invalid deals and Indian phone numbers", () => {
    expect(
      dealSchema.safeParse({ itemIds: [], title: "x", price: 0, hours: 99 })
        .success,
    ).toBe(false);
    expect(
      reserveSchema.safeParse({
        name: "A",
        phone: "123",
        quantity: 1,
        requestId: "bad",
      }).success,
    ).toBe(false);
  });
});
