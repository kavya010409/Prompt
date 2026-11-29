import express, {
  type Request,
  type Response,
  type NextFunction,
} from "express";
import { randomUUID, randomBytes } from "node:crypto";
import { z } from "zod";
import nodemailer from "nodemailer";
import {
  transact,
  type Store,
  type Database,
  type Deal,
  type Delivery,
} from "./store";
import { seedItems, seedContacts } from "../shared/seed";
import {
  itemSchema,
  idSchema,
  bundleSchema,
  dealSchema,
  reserveSchema,
  scanSchema,
  campaignSchema,
  bundle,
  happyHour,
  day,
  escapeHtml,
  personalize,
  money,
  triage,
} from "../shared/domain";
import { scan, askAI } from "./ai";
const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "3mb" }));
app.use((req, res, next) => {
  res.set({
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  });
  if (
    req.method !== "GET" &&
    req.headers.origin &&
    req.headers.origin !==
      `${req.headers["x-forwarded-proto"] || req.protocol}://${req.headers.host}`
  )
    return res.status(403).json({ error: "Invalid origin" });
  next();
});
class Problem extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
function cookie(req: Request) {
  return req.headers.cookie
    ?.split(";")
    .map((v) => v.trim().split("="))
    .find(([k]) => k === "ss_demo")?.[1];
}
function storeId(req: Request) {
  const id = cookie(req);
  if (!id || !/^[a-f0-9]{48}$/.test(id))
    throw new Problem(401, "Open the dashboard to start your demo session.");
  return id;
}
function current(db: Database, req: Request, owner = false) {
  const s = db.stores[storeId(req)];
  if (!s) throw new Problem(401, "Demo session expired. Reload the dashboard.");
  if (owner && s.role !== "owner")
    throw new Problem(403, "Switch to Owner Mode to use this tool.");
  return s;
}
const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);
app.get(
  "/state",
  wrap(async (req, res) =>
    res.json(
      await transact((db) => {
        const s = current(db, req);
        return {
          ...s,
          items: s.items.map((p) =>
            s.role === "owner" ? p : { ...p, cost: 0 },
          ),
          contacts: s.role === "owner" ? s.contacts : [],
          history: s.role === "owner" ? s.history : [],
          deals: Object.values(db.deals)
            .filter((d) => d.storeId === storeId(req))
            .map((d) => ({
              ...publicDeal(db, d),
              views: d.views,
              itemIds: d.itemIds,
            })),
          emailConfigured: !!(
            process.env.SHOPSENSE_GMAIL_USER &&
            process.env.SHOPSENSE_GMAIL_APP_PASSWORD
          ),
        };
      }),
    ),
  ),
);
const query = z.object({ path: z.unknown().optional() }).passthrough();
function publicDeal(db: Database, d: Deal) {
  const s = db.stores[d.storeId];
  const items = d.itemIds.map((id) => s.items.find((p) => p.id === id));
  const active =
    items.every((p) => p && p.expiry >= day()) && d.expires > Date.now();
  const cost = items.reduce((n, p) => n + (p?.cost || 0), 0);
  const mins = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "numeric",
      minute: "numeric",
      hour12: false,
    })
      .format(new Date())
      .split(":")
      .reduce((n, v, i) => n + Number(v) * (i ? 1 : 60), 0),
  );
  return {
    id: d.id,
    title: d.title,
    shop: s.shop,
    area: s.area,
    demo: s.demo,
    expires: d.expires,
    stock: active ? Math.min(...items.map((p) => p?.stock || 0)) : 0,
    price: happyHour(d.price, cost, mins).price,
    originalPrice: items.reduce((n, p) => n + (p?.mrp || 0), 0),
    products: items.map((p) => p?.name || "Unavailable product"),
  };
}
app.get(
  "/api/experience/state",
  wrap(async (req, res) => {
    query.parse(req.query);
    let id = cookie(req);
    const result = await transact((db) => {
      if (!id || !db.stores[id]) {
        id = randomBytes(24).toString("hex");
        db.stores[id] = {
          shop: "Mahalaxmi Kirana & Bakery",
          area: "Andheri West, Mumbai",
          demo: true,
          role: "owner",
          items: seedItems(),
          contacts: seedContacts(),
          history: [],
          reservations: [],
          created: Date.now(),
        };
        res.cookie("ss_demo", id, {
          httpOnly: true,
          sameSite: "lax",
          secure: !!process.env.VERCEL,
          maxAge: 7 * 864e5,
        });
      }
      const s = db.stores[id];
      const owner = s.role === "owner";
      return {
        ...s,
        items: s.items.map((p) => (owner ? p : { ...p, cost: 0 })),
        contacts: owner ? s.contacts : [],
        history: owner ? s.history : [],
        deals: Object.values(db.deals)
          .filter((d) => d.storeId === id)
          .map((d) => ({
            ...publicDeal(db, d),
            views: d.views,
            itemIds: d.itemIds,
          })),
        emailConfigured: !!(
          process.env.SHOPSENSE_GMAIL_USER &&
          process.env.SHOPSENSE_GMAIL_APP_PASSWORD
        ),
      };
    });
    res.json(result);
  }),
);
app.post(
  "/api/experience/mode",
  wrap(async (req, res) => {
    const d = z
      .object({ role: z.enum(["owner", "staff"]) })
      .strict()
      .parse(req.body);
    await transact((db) => {
      current(db, req).role = d.role;
    });
    res.json({ ok: true });
  }),
);
app.post(
  "/api/experience/items",
  wrap(async (req, res) => {
    const d = z
      .object({ items: z.array(itemSchema).min(1).max(100) })
      .strict()
      .parse(req.body);
    await transact((db) => {
      const s = current(db, req, true);
      if (s.items.length + d.items.length > 1000)
        throw new Problem(400, "Store limit is 1,000 products.");
      for (const p of d.items) {
        if (s.items.some((x) => x.sku === p.sku && x.id !== p.id))
          throw new Problem(400, "SKU already exists.");
        const idx = s.items.findIndex((x) => x.id === p.id);
        if (idx < 0) s.items.push(p);
        else s.items[idx] = p;
      }
    });
    res.json({ ok: true });
  }),
);
app.delete(
  "/api/experience/items/:id",
  wrap(async (req, res) => {
    const id = idSchema.parse(req.params.id);
    await transact((db) => {
      const s = current(db, req, true);
      if (
        Object.values(db.deals).some(
          (d) =>
            d.storeId === storeId(req) &&
            d.expires > Date.now() &&
            d.itemIds.includes(id),
        )
      )
        throw new Problem(
          409,
          "This product has an active deal. Let the deal expire before deleting.",
        );
      s.items = s.items.filter((p) => p.id !== id);
    });
    res.json({ ok: true });
  }),
);
app.post(
  "/api/ai/scan-bill",
  wrap(async (req, res) => {
    const d = scanSchema.parse(req.body);
    await transact((db) => current(db, req, true));
    res.json(await scan(d));
  }),
);
app.post(
  "/api/experience/bundle",
  wrap(async (req, res) => {
    const d = bundleSchema.parse(req.body);
    const value = await transact((db) => {
      const s = current(db, req, true);
      const [a, b] = d.itemIds.map((id) => s.items.find((x) => x.id === id));
      if (!a || !b) throw new Problem(404, "Product not found.");
      if (!["critical", "dead"].includes(triage(a)) || b.velocity <= 0)
        throw new Problem(
          400,
          "Pair an at-risk product with a selling product.",
        );
      return {
        ...bundle(a, b, d.price),
        names: [a.name, b.name],
        itemIds: d.itemIds,
      };
    });
    let title = value.names.join(" + "),
      source = "rules";
    try {
      const answer = z
        .object({ title: z.string().min(1).max(100) })
        .parse(
          await askAI(
            `Suggest a positive, honest local shop bundle title for ${value.names.join(" and ")}. Never hide expiry or invent benefits. JSON {title}.`,
          ),
        );
      title = answer.title;
      source = "ai-assisted";
    } catch {}
    res.json({ ...value, title, source });
  }),
);
app.post(
  "/api/experience/deals",
  wrap(async (req, res) => {
    const d = dealSchema.parse(req.body);
    const result = await transact((db) => {
      const s = current(db, req, true);
      const items = d.itemIds.map((id) => s.items.find((p) => p.id === id));
      if (items.some((p) => !p || p.stock < 1 || p.expiry < day()))
        throw new Problem(400, "Products must be in stock and unexpired.");
      if (d.itemIds.length === 2) bundle(items[0]!, items[1]!, d.price);
      else if (d.price < items[0]!.cost * 1.05 || d.price > items[0]!.mrp)
        throw new Problem(
          400,
          "Price must preserve a 5% cost buffer and not exceed MRP.",
        );
      const id = randomUUID();
      const expires = Math.min(
        Date.now() + d.hours * 3600000,
        ...items.map((p) => Date.parse(p!.expiry + "T23:59:59+05:30")),
      );
      db.deals[id] = {
        ...d,
        id,
        storeId: storeId(req),
        expires,
        created: Date.now(),
        views: 0,
      };
      return publicDeal(db, db.deals[id]);
    });
    res.json(result);
  }),
);
app.get(
  "/api/experience/deals/:id",
  wrap(async (req, res) => {
    const id = idSchema.parse(req.params.id);
    query.parse(req.query);
    res.json(
      await transact((db) => {
        const d = db.deals[id];
        if (!d) throw new Problem(404, "Deal not found.");
        return publicDeal(db, d);
      }),
    );
  }),
);
app.post(
  "/api/experience/deals/:id/view",
  wrap(async (req, res) => {
    const id = idSchema.parse(req.params.id);
    z.object({}).strict().parse(req.body);
    await transact((db) => {
      if (db.deals[id]) db.deals[id].views++;
    });
    res.json({ ok: true });
  }),
);
app.post(
  "/api/experience/deals/:id/reserve",
  wrap(async (req, res) => {
    const id = idSchema.parse(req.params.id),
      d = reserveSchema.parse(req.body);
    res.json(
      await transact((db) => {
        const deal = db.deals[id];
        if (!deal) throw new Problem(404, "Deal not found.");
        const s = db.stores[deal.storeId];
        const prior = s.reservations.find((r) => r.requestId === d.requestId);
        if (prior) return { reference: prior.id, total: prior.total };
        const view = publicDeal(db, deal);
        if (view.stock < d.quantity)
          throw new Problem(409, "Not enough stock or this deal has ended.");
        if (
          s.reservations
            .filter((r) => r.phone === d.phone && r.dealId === id)
            .reduce((n, r) => n + r.quantity, 0) +
            d.quantity >
          5
        )
          throw new Problem(429, "Pickup limit is five per customer.");
        let cost = 0;
        for (const itemId of deal.itemIds) {
          const p = s.items.find((p) => p.id === itemId)!;
          p.stock -= d.quantity;
          cost += p.cost * d.quantity;
        }
        const record = {
          ...d,
          id: randomUUID(),
          dealId: id,
          total: Math.round(view.price * d.quantity * 100) / 100,
          cost,
          at: new Date().toISOString(),
        };
        s.reservations.unshift(record);
        return { reference: record.id, total: record.total };
      }),
    );
  }),
);
app.post(
  "/api/experience/contacts/:id",
  wrap(async (req, res) => {
    const id = idSchema.parse(req.params.id),
      d = z.object({ optedIn: z.boolean() }).strict().parse(req.body);
    await transact((db) => {
      const c = current(db, req, true).contacts.find((c) => c.id === id);
      if (!c) throw new Problem(404, "Customer not found");
      c.optedIn = d.optedIn;
    });
    res.json({ ok: true });
  }),
);
app.post(
  "/api/campaigns/send",
  wrap(async (req, res) => {
    const d = campaignSchema.parse(req.body);
    const result = await transact(async (db) => {
      const s = current(db, req, true);
      const prior = s.history.find((h) => h.requestId === d.requestId);
      if (prior) return prior;
      const c = s.contacts.find((c) => c.id === d.recipientId);
      if (!c?.optedIn) throw new Problem(400, "Choose an opted-in customer.");
      const items = d.itemIds.map((id) => s.items.find((p) => p.id === id));
      if (items.some((p) => !p || p.stock < 1 || p.expiry < day()))
        throw new Problem(
          400,
          "Cannot advertise unavailable or expired items.",
        );
      const mrp = items.reduce((n, p) => n + p!.mrp, 0),
        cost = items.reduce((n, p) => n + p!.cost, 0);
      if (d.price < cost || d.price > mrp)
        throw new Problem(400, "Offer price must be between cost and MRP.");
      const body = personalize(d.body, c);
      const record: Delivery = {
        id: randomUUID(),
        requestId: d.requestId,
        recipientId: c.id,
        name: c.name,
        title: d.title,
        body,
        status: "SIMULATED",
        at: new Date().toISOString(),
      };
      if (!d.simulate) {
        if (s.demo)
          throw new Problem(
            403,
            "Demo customers are fictional. Use your signed-in account workspace for real email.",
          );
        try {
          if (
            !process.env.SHOPSENSE_GMAIL_USER ||
            !process.env.SHOPSENSE_GMAIL_APP_PASSWORD
          )
            throw new Error("Email not configured");
          const transport = nodemailer.createTransport({
            host: "smtp.gmail.com",
            port: 465,
            secure: true,
            auth: {
              user: process.env.SHOPSENSE_GMAIL_USER,
              pass: process.env.SHOPSENSE_GMAIL_APP_PASSWORD.replaceAll(
                " ",
                "",
              ),
            },
            connectionTimeout: 10000,
            socketTimeout: 10000,
          });
          await transport.sendMail({
            from: process.env.SHOPSENSE_GMAIL_USER,
            to: c.email,
            subject: d.title,
            text: body,
            html: `<div style="background:#F6F4EF;padding:32px;color:#0F4C5C;font-family:Arial"><p>${escapeHtml(s.shop)}</p><h1>${escapeHtml(d.title)}</h1><p style="white-space:pre-wrap">${escapeHtml(body)}</p><h2>${escapeHtml(money(d.price))} <del>${escapeHtml(money(mrp))}</del></h2><p>Reply to opt out of future offers.</p></div>`,
          });
          record.status = "SENT";
        } catch {
          record.status = "FAILED";
          record.error =
            "Delivery failed. Check server email configuration and retry.";
        }
      }
      s.history.unshift(record);
      return record;
    });
    res.json(result);
  }),
);
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof z.ZodError)
    return res.status(400).json({
      error: err.issues
        .map((x) => `${x.path.join(".")}: ${x.message}`)
        .join("; "),
    });
  if (err instanceof Problem)
    return res.status(err.status).json({ error: err.message });
  if ((err as { type?: string })?.type === "entity.too.large")
    return res.status(413).json({
      error: "Image is too large. Choose a smaller image under 2 MB.",
    });
  if (err instanceof SyntaxError)
    return res.status(400).json({ error: "Invalid JSON body." });
  console.error(
    "ShopSense request failed:",
    err instanceof Error ? err.name : "unknown",
  );
  return res
    .status(503)
    .json({ error: "Service temporarily unavailable. Please retry." });
});
export default app;
