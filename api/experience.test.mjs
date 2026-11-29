import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { rm } from "node:fs/promises";

process.env.EXPERIENCE_DB = "/tmp/shopsense-vitest-vercel-experience.json";

const { default: app } = await import("./experience.js");

describe("Vercel experience handler", () => {
  beforeEach(async () => {
    await rm(process.env.EXPERIENCE_DB, { force: true });
  });

  it("serves scanner requests on the public API path", async () => {
    const agent = request.agent(app);
    await agent.get("/api/experience/state").expect(200);

    const result = await agent
      .post("/api/ai/scan-bill")
      .send({ sample: true })
      .expect(200);

    expect(result.body.source).toBe("sample");
    expect(result.body.rows.length).toBeGreaterThan(0);
  });

  it("keeps Happy Hour deal prices above item cost", async () => {
    const agent = request.agent(app);
    await agent.get("/api/experience/state").expect(200);

    const deal = await agent
      .post("/api/experience/deals")
      .send({ itemIds: ["item-1"], title: "Margin floor", price: 17, hours: 2 })
      .expect(200);
    const publicDeal = await agent
      .get(`/api/experience/deals/${deal.body.id}`)
      .expect(200);

    expect(publicDeal.body.price).toBeGreaterThanOrEqual(16);
  });
});
