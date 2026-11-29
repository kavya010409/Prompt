import { day, type Item, type Contact } from "./domain";
export function seedItems(): Item[] {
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
export function seedContacts(): Contact[] {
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
