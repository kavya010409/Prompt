import { z } from "zod";
export const money = (n: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(n);
export const day = (offset = 0) =>
  new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const amount = z.number().finite().min(0).max(1e7);
export const itemSchema = z
  .object({
    id: z.string().max(80),
    name: z.string().trim().min(1).max(120),
    sku: z.string().trim().min(1).max(60),
    category: z.string().trim().min(1).max(60),
    cost: amount,
    mrp: amount.positive(),
    stock: z.number().int().min(0).max(100000),
    expiry: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .refine(
        (v) => !isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v),
        "Invalid calendar date",
      ),
    velocity: z.number().finite().min(0).max(10000),
  })
  .strict()
  .refine((v) => v.cost <= v.mrp, "Cost must not exceed MRP");
export type Item = z.infer<typeof itemSchema>;
export type Status = "critical" | "dead" | "low" | "healthy";
export function triage(p: Item, today = day()): Status {
  const days = (Date.parse(p.expiry) - Date.parse(today)) / 864e5;
  if (days <= 5) return "critical";
  if (p.stock === 0 || (p.velocity > 0 && p.stock / p.velocity <= 3))
    return "low";
  if (p.velocity === 0 || p.stock / p.velocity > 21) return "dead";
  return "healthy";
}
export const round = (v: number) =>
  Math.round((v + Number.EPSILON) * 100) / 100;
export function happyHour(mrp: number, cost: number, minutes: number) {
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
export function bundle(a: Item, b: Item, price?: number) {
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
export const idSchema = z.string().regex(/^[\w-]{1,80}$/);
export const bundleSchema = z
  .object({ itemIds: z.array(idSchema).length(2), price: amount.optional() })
  .strict();
export const dealSchema = z
  .object({
    itemIds: z.array(idSchema).min(1).max(2),
    title: z.string().trim().min(1).max(120),
    price: amount.positive(),
    hours: z.number().int().min(1).max(48),
  })
  .strict();
export const reserveSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    phone: z.string().regex(/^[6-9]\d{9}$/),
    quantity: z.number().int().min(1).max(5),
    requestId: z.string().uuid(),
  })
  .strict();
export const scanRow = z
  .object({
    name: z.string().trim().min(1).max(120),
    quantity: z.number().int().positive().max(100000),
    cost: amount,
    mrp: amount.positive(),
    expiry: z.string().max(10).nullable(),
  })
  .strict();
export const scanSchema = z
  .object({
    image: z.string().max(3000000).optional(),
    mime: z.enum(["image/png", "image/jpeg", "image/webp"]).optional(),
    text: z.string().max(10000).optional(),
    sample: z.boolean().optional(),
  })
  .strict();
export const campaignSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .refine((v) => !/[\r\n]/.test(v)),
    body: z.string().trim().min(1).max(4000),
    recipientId: idSchema,
    itemIds: z.array(idSchema).min(1).max(2),
    price: amount.positive(),
    requestId: z.string().uuid(),
    simulate: z.boolean(),
  })
  .strict();
export const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export type Contact = {
  id: string;
  name: string;
  email: string;
  optedIn: boolean;
  purchases: { item: string; category: string; hour: number }[];
};
export const tags = (c: Contact) => [
  ...(c.purchases.filter((p) => p.category === "Bakery").length >= 2
    ? ["Frequent Bakery Buyers"]
    : []),
  ...(c.purchases.filter((p) => p.hour >= 17).length >= 2
    ? ["Evening Shoppers"]
    : []),
];
export function personalize(body: string, c: Contact) {
  const counts: Record<string, number> = {};
  c.purchases.forEach((p) => (counts[p.item] = (counts[p.item] || 0) + 1));
  return body
    .replaceAll("{{customerName}}", c.name)
    .replaceAll(
      "{{favoriteItem}}",
      Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] ||
        "your favourites",
    );
}
export function parseBill(text: string) {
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
export const sampleBill = `SHREE GANESH WHOLESALE • SAMPLE BILL\nProduct | Quantity | Cost | MRP | Expiry\nToor Dal 1 kg | 12 | 110 | 145 | ${day(120)}\nParle-G 250 g | 24 | 20 | 30 | ${day(90)}\nFresh Pav 6 pc | 10 | 16 | 25 | ${day(2)}`;
export const festivalRadar = [
  {
    name: "Diwali",
    hint: "Sweets, diyas, dry fruit and gifting packs",
    items: "Dry Fruit Mix",
    season: "October / November",
  },
  {
    name: "Holi",
    hint: "Thandai, snacks and sweets",
    items: "Thandai & Snacks",
    season: "February / March",
  },
  {
    name: "Ganesh Chaturthi",
    hint: "Modak ingredients, jaggery and rice flour",
    items: "Modak Essentials",
    season: "August / September",
  },
  {
    name: "Eid",
    hint: "Vermicelli, dates and milk",
    items: "Sheer Khurma Essentials",
    season: "Lunar calendar; confirm locally",
  },
  {
    name: "Navratri",
    hint: "Sabudana, peanuts and fasting essentials",
    items: "Fasting Essentials",
    season: "March / April and September / October",
  },
  {
    name: "Makar Sankranti",
    hint: "Til, jaggery and chikki",
    items: "Til-Gud Special",
    season: "January",
  },
];
