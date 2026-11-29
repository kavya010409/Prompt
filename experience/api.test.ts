import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { rm } from "node:fs/promises";
import type { Item } from "../shared/domain";

process.env.EXPERIENCE_DB = "/tmp/shopsense-vitest-experience.json";

const { default: app } = await import("./api");
const idempotency = "0ebeb3f1-63fb-459c-94f9-2157dbec6a10";

type DemoState = {
  shop: string;
  role: "owner" | "staff";
  items: Item[];
  contacts: { id: string }[];
};

describe("ShopSense demo API", () => {
  beforeEach(async () => {
    await rm(process.env.EXPERIENCE_DB!, { force: true });
  });

  it("starts a demo workspace and hides owner data in Staff Mode", async () => {
    const agent = request.agent(app);
    const owner = (await agent.get("/api/experience/state").expect(200))
      .body as DemoState;

    expect(owner.shop).toBe("Mahalaxmi Kirana & Bakery");
    expect(owner.items.some((item) => item.cost > 0)).toBe(true);

    await agent
      .post("/api/experience/mode")
      .send({ role: "staff" })
      .expect(200);
    const staff = (await agent.get("/api/experience/state").expect(200))
      .body as DemoState;

    expect(staff.role).toBe("staff");
    expect(staff.contacts).toHaveLength(0);
    expect(staff.items.every((item) => item.cost === 0)).toBe(true);
  });

  it("reserves stock atomically and makes retries idempotent", async () => {
    const agent = request.agent(app);
    const state = (await agent.get("/api/experience/state").expect(200))
      .body as DemoState;
    const item = state.items.find((product) => product.stock > 1)!;
    const originalStock = item.stock;
    const deal = (
      await agent
        .post("/api/experience/deals")
        .send({
          itemIds: [item.id],
          title: "Test local offer",
          price: item.mrp - 1,
          hours: 2,
        })
        .expect(200)
    ).body as { id: string };
    const payload = {
      name: "Demo Buyer",
      phone: "9876543210",
      quantity: 1,
      requestId: idempotency,
    };

    const reservation = await agent
      .post(`/api/experience/deals/${deal.id}/reserve`)
      .send(payload)
      .expect(200);
    const retry = await agent
      .post(`/api/experience/deals/${deal.id}/reserve`)
      .send(payload)
      .expect(200);

    expect(retry.body.reference).toBe(reservation.body.reference);
    const updated = (await agent.get("/api/experience/state").expect(200))
      .body as DemoState;
    expect(updated.items.find((product) => product.id === item.id)?.stock).toBe(
      originalStock - 1,
    );
  });

  it("rejects oversized and malformed scanner payloads", async () => {
    const agent = request.agent(app);
    await agent.get("/api/experience/state").expect(200);

    await agent
      .post("/api/ai/scan-bill")
      .send({ image: "x".repeat(3_200_000), mime: "image/png" })
      .expect(413);
    await agent
      .post("/api/ai/scan-bill")
      .send({ image: "bad", mime: "text/plain" })
      .expect(400);
  });
});
