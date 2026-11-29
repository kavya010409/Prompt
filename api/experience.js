// experience/api.ts
import express from "express";
import { randomUUID, randomBytes } from "node:crypto";
import { z as z3 } from "zod";
import nodemailer from "nodemailer";

// experience/store.ts
import { Pool } from "pg";
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { dirname } from "node:path";
var dbUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL;
var pool = dbUrl ? new Pool({ connectionString: dbUrl, max: 3 }) : null;
var queue = Promise.resolve();
var path =
  process.env.EXPERIENCE_DB ||
  (process.env.VERCEL ? "/tmp/experience.json" : "data/experience.json");
async function transact(fn) {
  if (pool) {
    const c = await pool.connect();
    try {
      await c.query(
        "CREATE TABLE IF NOT EXISTS shopsense_experience (id INT PRIMARY KEY, data JSONB NOT NULL)",
      );
      await c.query(
        `INSERT INTO shopsense_experience VALUES (1, '{"stores":{},"deals":{}}') ON CONFLICT DO NOTHING`,
      );
      await c.query("BEGIN");
      const r = await c.query(
        "SELECT data FROM shopsense_experience WHERE id=1 FOR UPDATE",
      );
      const db = r.rows[0].data;
      const value = await fn(db);
      await c.query("UPDATE shopsense_experience SET data=$1 WHERE id=1", [
        JSON.stringify(db),
      ]);
      await c.query("COMMIT");
      return value;
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
  }
  const task = queue.then(async () => {
    let db;
    try {
      db = JSON.parse(await readFile(path, "utf8"));
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
      db = { stores: {}, deals: {} };
    }
    const value = await fn(db);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path + ".tmp", JSON.stringify(db), { mode: 384 });
    await rename(path + ".tmp", path);
    return value;
  });
  queue = task.then(
    () => {},
    () => {},
  );
  return task;
}

// shared/domain.ts
import { z } from "zod";
var money = (n) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(n);
var day = (offset = 0) =>
  new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
var amount = z.number().finite().min(0).max(1e7);
var itemSchema = z
  .object({
    id: z.string().max(80),
    name: z.string().trim().min(1).max(120),
    sku: z.string().trim().min(1).max(60),
    category: z.string().trim().min(1).max(60),
    cost: amount,
    mrp: amount.positive(),
    stock: z.number().int().min(0).max(1e5),
    expiry: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .refine(
        (v) => !isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v),
        "Invalid calendar date",
      ),
    velocity: z.number().finite().min(0).max(1e4),
  })
  .strict()
  .refine((v) => v.cost <= v.mrp, "Cost must not exceed MRP");
function triage(p, today = day()) {
  const days = (Date.parse(p.expiry) - Date.parse(today)) / 864e5;
  if (days <= 5) return "critical";
  if (p.stock === 0 || (p.velocity > 0 && p.stock / p.velocity <= 3))
    return "low";
  if (p.velocity === 0 || p.stock / p.velocity > 21) return "dead";
  return "healthy";
}
var round = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
function happyHour(mrp, cost, minutes) {
  const discount =
    minutes >= 1290 ? 0.45 : minutes >= 1200 ? 0.3 : minutes >= 1080 ? 0.15 : 0;
  const candidate = round(mrp * (1 - discount));
  const price = candidate > cost ? candidate : mrp;
  return {
    price,
    discount: round((1 - price / mrp) * 100),
    margin: round(price - cost),
  };
}
function bundle(a, b, price) {
  if (
    a.id === b.id ||
    a.stock < 1 ||
    b.stock < 1 ||
    a.expiry < day() ||
    b.expiry < day()
  )
    throw new Error("Choose two different, in-stock, unexpired products.");
  const cost = round(a.cost + b.cost),
    mrp = round(a.mrp + b.mrp),
    floor = round(cost * 1.05);
  if (floor >= mrp)
    throw new Error(
      "These products have no room for a discounted bundle with a 5% cost buffer.",
    );
  const recommended = round(Math.max(floor, mrp * 0.85));
  const final = price ?? recommended;
  if (final < floor || final >= mrp)
    throw new Error(
      `Bundle price must be at least ${money(floor)} and below ${money(mrp)}.`,
    );
  return {
    price: round(final),
    mrp,
    cost,
    margin: round(final - cost),
    savings: round(mrp - final),
    discount: round((1 - final / mrp) * 100),
  };
}
var idSchema = z.string().regex(/^[\w-]{1,80}$/);
var bundleSchema = z
  .object({ itemIds: z.array(idSchema).length(2), price: amount.optional() })
  .strict();
var dealSchema = z
  .object({
    itemIds: z.array(idSchema).min(1).max(2),
    title: z.string().trim().min(1).max(120),
    price: amount.positive(),
    hours: z.number().int().min(1).max(48),
  })
  .strict();
var reserveSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    phone: z.string().regex(/^[6-9]\d{9}$/),
    quantity: z.number().int().min(1).max(5),
    requestId: z.string().uuid(),
  })
  .strict();
var scanRow = z
  .object({
    name: z.string().trim().min(1).max(120),
    quantity: z.number().int().positive().max(1e5),
    cost: amount,
    mrp: amount.positive(),
    expiry: z.string().max(10).nullable(),
  })
  .strict();
var scanSchema = z
  .object({
    image: z.string().max(3e6).optional(),
    mime: z.enum(["image/png", "image/jpeg", "image/webp"]).optional(),
    text: z.string().max(1e4).optional(),
    sample: z.boolean().optional(),
  })
  .strict();
var campaignSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .refine((v) => !/[\r\n]/.test(v)),
    body: z.string().trim().min(1).max(4e3),
    recipientId: idSchema,
    itemIds: z.array(idSchema).min(1).max(2),
    price: amount.positive(),
    requestId: z.string().uuid(),
    simulate: z.boolean(),
  })
  .strict();
var escapeHtml = (s) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
function personalize(body, c) {
  const counts = {};
  c.purchases.forEach((p) => (counts[p.item] = (counts[p.item] || 0) + 1));
  return body
    .replaceAll("{{customerName}}", c.name)
    .replaceAll(
      "{{favoriteItem}}",
      Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] ||
        "your favourites",
    );
}
function parseBill(text) {
  return text
    .split("\n")
    .filter((l) => l.includes("|"))
    .flatMap((line) => {
      const [name, qty, cost, mrp, expiry] = line
        .split("|")
        .map((x) => x.trim());
      const parsed = scanRow.safeParse({
        name,
        quantity: Number(qty),
        cost: Number(cost),
        mrp: Number(mrp),
        expiry: expiry || null,
      });
      return parsed.success ? [parsed.data] : [];
    });
}
var sampleBill = `SHREE GANESH WHOLESALE \u2022 SAMPLE BILL
Product | Quantity | Cost | MRP | Expiry
Toor Dal 1 kg | 12 | 110 | 145 | ${day(120)}
Parle-G 250 g | 24 | 20 | 30 | ${day(90)}
Fresh Pav 6 pc | 10 | 16 | 25 | ${day(2)}`;

// shared/seed.ts
function seedItems() {
  return [
    ["Fresh Pav 6 pc", "BAK-001", "Bakery", 16, 25, 32, 2, 8],
    ["A2 Milk 1 L", "DAI-002", "Dairy", 52, 68, 18, 3, 9],
    ["Almond Cookies", "BAK-003", "Bakery", 65, 110, 42, 40, 0.5],
    ["Toor Dal 1 kg", "GRO-004", "Grocery", 110, 145, 6, 180, 6],
    ["Aashirvaad Atta 5 kg", "GRO-005", "Grocery", 220, 280, 24, 120, 4],
    ["Masala Chai 250 g", "BEV-006", "Beverages", 85, 140, 22, 150, 8],
    ["Kanda Poha 500 g", "GRO-007", "Grocery", 35, 60, 30, 100, 5],
    ["Chitale Chivda 250 g", "SNA-008", "Snacks", 48, 85, 16, 60, 6],
    ["Til Chikki 200 g", "SNA-009", "Snacks", 32, 65, 36, 30, 0.4],
    ["Brown Bread", "BAK-010", "Bakery", 28, 45, 14, 4, 7],
    ["Amul Butter 100 g", "DAI-011", "Dairy", 48, 60, 25, 45, 4],
    ["Basmati Rice 1 kg", "GRO-012", "Grocery", 75, 110, 40, 180, 6],
  ].map(([name, sku, category, cost, mrp, stock, expiry, velocity], i) => ({
    id: `item-${i + 1}`,
    name: String(name),
    sku: String(sku),
    category: String(category),
    cost: Number(cost),
    mrp: Number(mrp),
    stock: Number(stock),
    expiry: day(Number(expiry)),
    velocity: Number(velocity),
  }));
}
function seedContacts() {
  return [
    "Aditi Shah",
    "Rohan Desai",
    "Meera Patil",
    "Kabir Khan",
    "Sneha Joshi",
    "Arjun Rao",
  ].map((name, i) => ({
    id: `contact-${i}`,
    name,
    email: `customer${i + 1}@example.test`,
    optedIn: i !== 4,
    purchases: [
      {
        item: i % 2 ? "Masala Chai 250 g" : "Fresh Pav 6 pc",
        category: i % 2 ? "Beverages" : "Bakery",
        hour: 18,
      },
      {
        item: i % 2 ? "Masala Chai 250 g" : "Fresh Pav 6 pc",
        category: i % 2 ? "Beverages" : "Bakery",
        hour: i % 3 ? 19 : 10,
      },
    ],
  }));
}

// experience/ai.ts
import { z as z2 } from "zod";
async function askAI(prompt, image, mime) {
  if (!process.env.GEMINI_API_KEY) throw new Error("AI key not configured");
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${process.env.GEMINI_MODEL || "gemini-2.5-flash"}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": process.env.GEMINI_API_KEY,
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              ...(image
                ? [{ inline_data: { mime_type: mime, data: image } }]
                : []),
            ],
          },
        ],
        generationConfig: { responseMimeType: "application/json" },
      }),
      signal: AbortSignal.timeout(15e3),
    },
  );
  if (!response.ok) throw new Error("AI unavailable");
  const result = await response.json();
  return JSON.parse(
    result.candidates?.[0]?.content?.parts?.[0]?.text || "null",
  );
}
async function scan(input) {
  if (input.sample)
    return {
      rows: parseBill(sampleBill),
      source: "sample",
      notice: "Sample wholesaler bill. Review every field before adding.",
    };
  if (input.image && input.mime) {
    try {
      const raw = await askAI(
        "Extract invoice or shelf products as a JSON array of {name,quantity,cost,mrp,expiry}. All prices in INR. expiry is YYYY-MM-DD or null if not visible. Do not invent missing values. Omit products without quantity, cost or MRP.",
        input.image,
        input.mime,
      );
      return {
        rows: z2.array(scanRow).max(100).parse(raw),
        source: "gemini",
        notice:
          "AI extraction. Check quantities, prices and expiry against the original.",
      };
    } catch {}
  }
  return {
    rows: parseBill(input.text || ""),
    source: "manual",
    notice:
      "Image extraction unavailable. Paste bill lines as Name | Qty | Cost | MRP | YYYY-MM-DD, or enter products manually. No products were guessed.",
  };
}

// experience/api.ts
var app = express();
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
var Problem = class extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
  status;
};
function cookie(req) {
  return req.headers.cookie
    ?.split(";")
    .map((v) => v.trim().split("="))
    .find(([k]) => k === "ss_demo")?.[1];
}
function storeId(req) {
  const id = cookie(req);
  if (!id || !/^[a-f0-9]{48}$/.test(id))
    throw new Problem(401, "Open the dashboard to start your demo session.");
  return id;
}
function current(db, req, owner = false) {
  const s = db.stores[storeId(req)];
  if (!s) throw new Problem(401, "Demo session expired. Reload the dashboard.");
  if (owner && s.role !== "owner")
    throw new Problem(403, "Switch to Owner Mode to use this tool.");
  return s;
}
var wrap = (fn) => (req, res, next) =>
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
var query = z3.object({ path: z3.unknown().optional() }).passthrough();
function publicDeal(db, d) {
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
      .format(/* @__PURE__ */ new Date())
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
    const d = z3
      .object({ role: z3.enum(["owner", "staff"]) })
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
    const d = z3
      .object({ items: z3.array(itemSchema).min(1).max(100) })
      .strict()
      .parse(req.body);
    await transact((db) => {
      const s = current(db, req, true);
      if (s.items.length + d.items.length > 1e3)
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
      const answer = z3
        .object({ title: z3.string().min(1).max(100) })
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
      const items = d.itemIds.map((id2) => s.items.find((p) => p.id === id2));
      if (items.some((p) => !p || p.stock < 1 || p.expiry < day()))
        throw new Problem(400, "Products must be in stock and unexpired.");
      if (d.itemIds.length === 2) bundle(items[0], items[1], d.price);
      else if (d.price < items[0].cost * 1.05 || d.price > items[0].mrp)
        throw new Problem(
          400,
          "Price must preserve a 5% cost buffer and not exceed MRP.",
        );
      const id = randomUUID();
      const expires = Math.min(
        Date.now() + d.hours * 36e5,
        ...items.map((p) => Date.parse(p.expiry + "T23:59:59+05:30")),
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
    z3.object({}).strict().parse(req.body);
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
          const p = s.items.find((p2) => p2.id === itemId);
          p.stock -= d.quantity;
          cost += p.cost * d.quantity;
        }
        const record = {
          ...d,
          id: randomUUID(),
          dealId: id,
          total: Math.round(view.price * d.quantity * 100) / 100,
          cost,
          at: /* @__PURE__ */ new Date().toISOString(),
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
      d = z3.object({ optedIn: z3.boolean() }).strict().parse(req.body);
    await transact((db) => {
      const c = current(db, req, true).contacts.find((c2) => c2.id === id);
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
      const c = s.contacts.find((c2) => c2.id === d.recipientId);
      if (!c?.optedIn) throw new Problem(400, "Choose an opted-in customer.");
      const items = d.itemIds.map((id) => s.items.find((p) => p.id === id));
      if (items.some((p) => !p || p.stock < 1 || p.expiry < day()))
        throw new Problem(
          400,
          "Cannot advertise unavailable or expired items.",
        );
      const mrp = items.reduce((n, p) => n + p.mrp, 0),
        cost = items.reduce((n, p) => n + p.cost, 0);
      if (d.price < cost || d.price > mrp)
        throw new Problem(400, "Offer price must be between cost and MRP.");
      const body = personalize(d.body, c);
      const record = {
        id: randomUUID(),
        requestId: d.requestId,
        recipientId: c.id,
        name: c.name,
        title: d.title,
        body,
        status: "SIMULATED",
        at: /* @__PURE__ */ new Date().toISOString(),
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
            connectionTimeout: 1e4,
            socketTimeout: 1e4,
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
app.use((err, _req, res, _next) => {
  if (err instanceof z3.ZodError)
    return res.status(400).json({
      error: err.issues
        .map((x) => `${x.path.join(".")}: ${x.message}`)
        .join("; "),
    });
  if (err instanceof Problem)
    return res.status(err.status).json({ error: err.message });
  if (err?.type === "entity.too.large")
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
var api_default = app;
export { api_default as default };
