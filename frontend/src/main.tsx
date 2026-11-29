import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import QRCode from "qrcode";
import "@fontsource/fraunces/latin-600.css";
import "@fontsource/plus-jakarta-sans/latin-400.css";
import "@fontsource/plus-jakarta-sans/latin-600.css";
import "@fontsource/plus-jakarta-sans/latin-700.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import {
  money,
  triage,
  itemSchema,
  day,
  happyHour,
  tags,
  personalize,
  festivalRadar,
  sampleBill,
  type Item,
  type Contact,
  type Status,
} from "../../shared/domain";
import type { Delivery, Reservation } from "../../experience/store";
import { translate, promo, type Lang } from "./i18n";
import "./style.css";
type PublicDeal = {
  id: string;
  title: string;
  shop: string;
  area: string;
  demo: boolean;
  expires: number;
  stock: number;
  price: number;
  originalPrice: number;
  products: string[];
  views?: number;
  itemIds?: string[];
};
type State = {
  shop: string;
  area: string;
  demo: boolean;
  role: "owner" | "staff";
  items: Item[];
  contacts: Contact[];
  history: Delivery[];
  reservations: Reservation[];
  deals: PublicDeal[];
  emailConfigured: boolean;
};
type Bundle = {
  itemIds: string[];
  title: string;
  price: number;
  cost: number;
  mrp: number;
  margin: number;
  savings: number;
  discount: number;
  source: string;
};
const statusNames: Record<Status, string> = {
  critical: "Critical / Expiring",
  dead: "Dead stock",
  low: "Fast-moving low stock",
  healthy: "Healthy",
};
async function api<T>(
  path: string,
  body?: unknown,
  method = body ? "POST" : "GET",
): Promise<T> {
  const r = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || "Request failed");
  return data;
}
const blank = (): Item => ({
  id: crypto.randomUUID(),
  sku: "",
  name: "",
  category: "Grocery",
  stock: 1,
  cost: 0,
  mrp: 1,
  expiry: day(30),
  velocity: 0,
});
function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement;
    ref.current?.showModal();
    return () => previous?.focus();
  }, []);
  return (
    <dialog ref={ref} onCancel={close} aria-labelledby="modal-title">
      <div className="dialog-head">
        <h2 id="modal-title">{title}</h2>
        <button onClick={close} aria-label="Close dialog">
          Close
        </button>
      </div>
      {children}
    </dialog>
  );
}
function App() {
  const [state, setState] = useState<State>();
  const [error, setError] = useState("");
  const [lang, setLang] = useState<Lang>(
    (localStorage.getItem("ss-lang") as Lang) || "en",
  );
  const [page, setPage] = useState("Stock triage");
  const [toast, setToast] = useState("");
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [category, setCategory] = useState("all");
  const [editing, setEditing] = useState<Item>();
  const [remove, setRemove] = useState<Item>();
  const [tour, setTour] = useState(false);
  const [tourStep, setTourStep] = useState(0);
  const [bundleIds, setBundleIds] = useState<string[]>([]);
  const [bundleResult, setBundleResult] = useState<Bundle>();
  const [bundlePrice, setBundlePrice] = useState(0);
  const [dealDraft, setDealDraft] = useState<{
    itemIds: string[];
    title: string;
    price: number;
  }>();
  const [minutes, setMinutes] = useState(1020);
  const [selectedProduct, setSelectedProduct] = useState("");
  const [billText, setBillText] = useState("");
  const [scanRows, setScanRows] = useState<Item[]>([]);
  const [scanNotice, setScanNotice] = useState("");
  const [file, setFile] = useState<File>();
  const [campaignItem, setCampaignItem] = useState("");
  const [title, setTitle] = useState("Your neighbourhood special");
  const [body, setBody] = useState("");
  const [offer, setOffer] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [tag, setTag] = useState("all");
  const [progress, setProgress] = useState("");
  const [confirmSend, setConfirmSend] = useState(false);
  const [poster, setPoster] = useState<{ url: string; title: string }>();
  const t = (v: string) => translate(v, lang);
  const notify = (s: string) => {
    setToast(s);
  };
  const refresh = async () => {
    try {
      const s = await api<State>("/api/experience/state");
      setState(s);
      setError("");
      return s;
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    void refresh();
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
    localStorage.setItem("ss-lang", lang);
  }, [lang]);
  useEffect(() => {
    if (toast) {
      const id = setTimeout(() => setToast(""), 6000);
      return () => clearTimeout(id);
    }
  }, [toast]);
  useEffect(() => {
    const id = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 15000);
    return () => clearInterval(id);
  }, []);
  const act = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (location.pathname.startsWith("/deal/"))
    return <DealPage id={location.pathname.split("/")[2]} lang={lang} />;
  if (!state)
    return (
      <main className="loading" aria-busy={!error}>
        <h1>ShopSense</h1>
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button onClick={refresh}>Retry connection</button>
          </>
        ) : (
          <>
            <p role="status">Opening your neighbourhood store…</p>
            <div className="skeleton" />
            <div className="skeleton" />
          </>
        )}
      </main>
    );
  const owner = state.role === "owner",
    items = state.items;
  const risk = items.filter((p) => ["critical", "dead"].includes(triage(p)));
  const counts = (s: Status) => items.filter((p) => triage(p) === s).length;
  const visible = items.filter(
    (p) =>
      (filter === "all" || triage(p) === filter) &&
      (category === "all" || p.category === category) &&
      `${p.name} ${p.sku}`.toLowerCase().includes(search.toLowerCase()),
  );
  const heroItem =
    items.find((p) => p.id === selectedProduct) || risk[0] || items[0];
  const hourPrice = heroItem
    ? happyHour(heroItem.mrp, heroItem.cost, minutes)
    : null;
  function selectBundle(p: Item) {
    const best = items
      .filter((x) => x.id !== p.id && x.stock > 0 && x.expiry >= day())
      .sort((a, b) => b.velocity - a.velocity)[0];
    if (!best) return notify("Add an in-stock bestseller first.");
    setBundleIds([p.id, best.id]);
    setBundleResult(undefined);
    setPage("Smart bundles");
  }
  function draftCampaign(ids: string[], name: string, price: number) {
    setCampaignItem(ids.join(","));
    setTitle(name);
    setOffer(price);
    setBody(promo(lang, name, money(price)));
    setSelected(state!.contacts.filter((c) => c.optedIn).map((c) => c.id));
    setPage("Broadcasts");
  }
  async function saveItems(rows: Item[]) {
    for (const row of rows) itemSchema.parse(row);
    await api("/api/experience/items", { items: rows });
    await refresh();
    notify("Inventory saved.");
  }
  async function makePoster(d: PublicDeal) {
    const url = new URL("/deal/" + d.id, location.origin).href;
    const qr = await QRCode.toDataURL(url, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: "M",
    });
    const canvas = document.createElement("canvas");
    canvas.width = 1080;
    canvas.height = 1350;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#F6F4EF";
    ctx.fillRect(0, 0, 1080, 1350);
    ctx.fillStyle = "#0F4C5C";
    ctx.fillRect(0, 0, 1080, 270);
    ctx.fillStyle = "#FCFBF8";
    ctx.font = "bold 42px Arial";
    ctx.fillText("MAHALAXMI KIRANA & BAKERY", 60, 95);
    ctx.font = "28px Arial";
    ctx.fillText("Andheri West, Mumbai", 60, 160);
    ctx.fillText(
      d.demo ? "DEMO OFFER • FOR PRESENTATION" : "YOUR NEIGHBOURHOOD SPECIAL",
      60,
      215,
    );
    ctx.fillStyle = "#0F4C5C";
    ctx.font = "bold 55px Arial";
    const words = d.title.split(" ");
    let line = "",
      y = 380;
    for (const word of words) {
      if (ctx.measureText(line + word).width > 950) {
        ctx.fillText(line, 60, y);
        y += 70;
        line = "";
      }
      line += word + " ";
    }
    ctx.fillText(line, 60, y);
    ctx.font = "bold 100px Arial";
    ctx.fillText(money(d.price), 60, y + 145);
    ctx.font = "28px Arial";
    ctx.fillText("Scan to see live price and reserve for pickup.", 60, 850);
    const image = new Image();
    image.src = qr;
    await image.decode();
    ctx.drawImage(image, 60, 900, 260, 260);
    ctx.font = "24px Arial";
    ctx.fillText("While stocks last. Pay at pickup.", 360, 980);
    ctx.fillText(
      "Offer ends: " + new Date(d.expires).toLocaleString("en-IN"),
      360,
      1030,
    );
    ctx.fillText("Check expiry details in store.", 360, 1080);
    ctx.fillText("ShopSense • Apni dukaan, apni pehchaan", 60, 1270);
    setPoster({ url: canvas.toDataURL("image/png"), title: d.title });
  }
  async function sendOne(c: Contact) {
    const result = await api<Delivery>("/api/campaigns/send", {
      title,
      body,
      recipientId: c.id,
      itemIds: campaignItem.split(","),
      price: offer,
      requestId: crypto.randomUUID(),
      simulate: true,
    });
    notify(`${c.name}: ${result.status}`);
  }
  const nav = [
    "Stock triage",
    "Snap-to-Stock",
    "Smart bundles",
    "Flash-Drops",
    ...(owner ? ["Broadcasts", "Analytics", "Festival radar"] : []),
  ];
  return (
    <>
      <a href="#main" className="skip">
        Skip to main content
      </a>
      <aside className="sidebar">
        <a className="brand" href="/">
          ShopSense<span>APNI DUKAAN. APNI PEHCHAAN.</span>
        </a>
        <div className="storemark">
          <span className="monogram">MK</span>
          <div>
            <strong>Mahalaxmi Kirana</strong>
            <small>Andheri West · Mumbai</small>
          </div>
        </div>
        <nav aria-label="Main navigation">
          {nav.map((n, i) => (
            <button
              key={n}
              onClick={() => {
                setPage(n);
                setTimeout(
                  () => document.getElementById("page-heading")?.focus(),
                  0,
                );
              }}
              aria-current={page === n ? "page" : undefined}
            >
              <span aria-hidden="true">0{i + 1}</span>
              {t(n)}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <p>
            {t("Demo store")}
            <br />
            <small>Private to this browser. No real customer messages.</small>
          </p>
          <a href="/workspace.html">{t("Open account workspace")}</a>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <span className="crumb">
            WORKSPACE <span>/</span> {t(page)}
          </span>
          <div className="controls">
            <label className="sr-only" htmlFor="lang">
              Language
            </label>
            <select
              id="lang"
              value={lang}
              onChange={(e) => setLang(e.target.value as Lang)}
            >
              <option value="en">EN</option>
              <option value="hi">हिन्दी</option>
              <option value="mr">मराठी</option>
            </select>
            <label className="sr-only" htmlFor="mode">
              Workspace mode
            </label>
            <select
              id="mode"
              value={state.role}
              onChange={(e) =>
                void act(async () => {
                  await api("/api/experience/mode", { role: e.target.value });
                  setPage("Stock triage");
                  await refresh();
                })
              }
            >
              <option value="owner">{t("Owner Mode")}</option>
              <option value="staff">{t("Staff Mode")}</option>
            </select>
          </div>
        </header>
        <main id="main" tabIndex={-1}>
          <div className="page-head">
            <div>
              <p className="eyebrow">LOCAL BUSINESS. BIG POSSIBILITIES.</p>
              <h1 id="page-heading" tabIndex={-1}>
                {page === "Stock triage"
                  ? t("Your shop, in good shape.")
                  : t(page)}
              </h1>
              <p className="intro">
                {state.shop} <span>·</span> {state.area}
              </p>
            </div>
            <details className="tour">
              <summary>{t("Guided Tour")}</summary>
              <p>Stock → scan → bundle → share → reserve.</p>
              <button
                onClick={() => {
                  setTourStep(0);
                  setTour(true);
                }}
              >
                {t("Replay tour")}
              </button>
            </details>
          </div>
          {page === "Stock triage" && (
            <>
              <section
                className="summary-strip"
                aria-label="Inventory status summary"
              >
                {(Object.keys(statusNames) as Status[]).map((s) => (
                  <button
                    key={s}
                    className={"stat " + s}
                    onClick={() => setFilter(filter === s ? "all" : s)}
                    aria-pressed={filter === s}
                  >
                    <span>{t(statusNames[s])}</span>
                    <strong>{counts(s).toString().padStart(2, "0")}</strong>
                    <small>
                      {s === "critical"
                        ? "Within 5 days"
                        : s === "dead"
                          ? "Over 21 days of cover"
                          : s === "low"
                            ? "3 days of cover or less"
                            : "Ready for your customers"}
                    </small>
                  </button>
                ))}
              </section>
              <section className="priority-band">
                <div>
                  <p className="eyebrow">{t("Today’s priorities")}</p>
                  <h2>Good stock deserves a good plan.</h2>
                  <p>
                    {risk.length} products need attention. Pair slow stock with
                    favourites, then share a local offer.
                  </p>
                </div>
                {owner && (
                  <button
                    className="primary"
                    disabled={!risk.length}
                    onClick={() => selectBundle(risk[0])}
                  >
                    {t("Create Smart Bundle")}
                  </button>
                )}
              </section>
              <section className="panel">
                <div className="section-head">
                  <div>
                    <p className="eyebrow">ON YOUR SHELVES</p>
                    <h2>
                      {t("Live inventory")} <small>{items.length} SKUs</small>
                    </h2>
                  </div>
                  {owner && (
                    <button
                      className="primary"
                      onClick={() => setEditing(blank())}
                    >
                      {t("Add product")}
                    </button>
                  )}
                </div>
                <div className="filters">
                  <label>
                    {t("Search inventory")}
                    <input
                      type="search"
                      placeholder="Product name or barcode"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </label>
                  <label>
                    Status
                    <select
                      value={filter}
                      onChange={(e) => setFilter(e.target.value)}
                    >
                      <option value="all">{t("All statuses")}</option>
                      {Object.entries(statusNames).map(([k, v]) => (
                        <option key={k} value={k}>
                          {t(v)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {t("Category")}
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                    >
                      <option value="all">{t("All categories")}</option>
                      {[...new Set(items.map((p) => p.category))].map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <div
                  className="table-wrap"
                  tabIndex={0}
                  role="region"
                  aria-label="Inventory table"
                >
                  <table>
                    <caption className="sr-only">
                      Inventory with triage, pricing and actions
                    </caption>
                    <thead>
                      <tr>
                        {[
                          "Product",
                          "Status",
                          "Stock",
                          "MRP",
                          ...(owner ? ["Cost price"] : []),
                          "Expiry",
                          "Actions",
                        ].map((h) => (
                          <th scope="col" key={h}>
                            {t(h)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {visible.map((p) => (
                        <tr key={p.id}>
                          <th scope="row">
                            <strong>{p.name}</strong>
                            <small>
                              {p.sku} · {p.category}
                            </small>
                          </th>
                          <td>
                            <span className={"badge " + triage(p)}>
                              {t(statusNames[triage(p)])}
                            </span>
                          </td>
                          <td className="mono">
                            {p.stock}
                            <small>{p.velocity}/day</small>
                          </td>
                          <td className="mono">{money(p.mrp)}</td>
                          {owner && <td className="mono">{money(p.cost)}</td>}
                          <td>{p.expiry}</td>
                          <td>
                            <div className="row-actions">
                              {owner ? (
                                <>
                                  <button
                                    aria-label={`Edit ${p.name}`}
                                    onClick={() => setEditing({ ...p })}
                                  >
                                    {t("Edit")}
                                  </button>
                                  <button
                                    aria-label={`Delete ${p.name}`}
                                    onClick={() => setRemove(p)}
                                  >
                                    {t("Delete")}
                                  </button>
                                  {["critical", "dead"].includes(triage(p)) &&
                                    p.expiry >= day() &&
                                    p.stock > 0 && (
                                      <>
                                        <button onClick={() => selectBundle(p)}>
                                          {t("Create Smart Bundle")}
                                        </button>
                                        <button
                                          onClick={() =>
                                            setDealDraft({
                                              itemIds: [p.id],
                                              title: p.name + " special",
                                              price: happyHour(
                                                p.mrp,
                                                p.cost,
                                                1080,
                                              ).price,
                                            })
                                          }
                                        >
                                          {t("Launch Flash-Drop")}
                                        </button>
                                      </>
                                    )}
                                </>
                              ) : (
                                <span>View only</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!visible.length && (
                    <p className="empty">
                      {t("No matches. Try another filter.")}
                    </p>
                  )}
                </div>
              </section>
            </>
          )}
          {page === "Snap-to-Stock" && (
            <>
              <section className="split">
                <div className="panel padded">
                  <p className="eyebrow">LESS TYPING. MORE SELLING.</p>
                  <h2>A bill becomes a shelf.</h2>
                  <p>
                    Upload a clear invoice, receipt or shelf photo. Review
                    extracted values before they become inventory.
                  </p>
                  <div
                    className="dropzone"
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      setFile(e.dataTransfer.files[0]);
                    }}
                  >
                    <label htmlFor="bill">
                      Drop a photo here or choose a file
                    </label>
                    <input
                      id="bill"
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => setFile(e.target.files?.[0])}
                    />
                    <small>PNG, JPEG or WebP · maximum 2 MB</small>
                    {file && <p>{file.name}</p>}
                  </div>
                  <label>
                    Bill text fallback
                    <textarea
                      value={billText}
                      onChange={(e) => setBillText(e.target.value)}
                      placeholder="Name | Qty | Cost | MRP | YYYY-MM-DD"
                      rows={4}
                    />
                  </label>
                  <div className="actions">
                    <button
                      className="primary"
                      disabled={busy || !owner}
                      onClick={() =>
                        void act(async () => {
                          let image: string | undefined;
                          if (file) {
                            if (
                              file.size > 2000000 ||
                              ![
                                "image/png",
                                "image/jpeg",
                                "image/webp",
                              ].includes(file.type)
                            )
                              throw new Error(
                                "Choose a PNG, JPEG or WebP under 2 MB.",
                              );
                            image = await new Promise<string>(
                              (resolve, reject) => {
                                const r = new FileReader();
                                r.onload = () =>
                                  resolve(String(r.result).split(",")[1]);
                                r.onerror = reject;
                                r.readAsDataURL(file);
                              },
                            );
                          }
                          const result = await api<{
                            rows: {
                              name: string;
                              quantity: number;
                              cost: number;
                              mrp: number;
                              expiry: string | null;
                            }[];
                            notice: string;
                          }>("/api/ai/scan-bill", {
                            text: billText,
                            ...(image ? { image, mime: file!.type } : {}),
                          });
                          setScanNotice(result.notice);
                          setScanRows(
                            result.rows.map((r) => ({
                              ...blank(),
                              name: r.name,
                              stock: r.quantity,
                              cost: r.cost,
                              mrp: r.mrp,
                              expiry: r.expiry || "",
                              sku: "SCAN-" + crypto.randomUUID().slice(0, 8),
                            })),
                          );
                        })
                      }
                    >
                      {busy ? "Reading bill…" : t("Scan bill")}
                    </button>
                    <button
                      disabled={busy || !owner}
                      onClick={() =>
                        void act(async () => {
                          setBillText(sampleBill);
                          const result = await api<{
                            rows: {
                              name: string;
                              quantity: number;
                              cost: number;
                              mrp: number;
                              expiry: string | null;
                            }[];
                            notice: string;
                          }>("/api/ai/scan-bill", { sample: true });
                          setScanNotice(result.notice);
                          setScanRows(
                            result.rows.map((r) => ({
                              ...blank(),
                              name: r.name,
                              stock: r.quantity,
                              cost: r.cost,
                              mrp: r.mrp,
                              expiry: r.expiry || "",
                              sku: "SAMPLE-" + crypto.randomUUID().slice(0, 8),
                            })),
                          );
                        })
                      }
                    >
                      {t("Try Sample Wholesaler Bill")}
                    </button>
                  </div>
                </div>
                <div className="receipt">
                  <p>SHREE GANESH WHOLESALE</p>
                  <small>ANDHERI MARKET · SAMPLE INVOICE</small>
                  <hr />
                  <pre>{sampleBill.split("\n").slice(2).join("\n")}</pre>
                  <hr />
                  <p>Review first. Stock second.</p>
                  <small>
                    Missing expiry? Enter the date from the actual pack.
                  </small>
                </div>
              </section>
              {scanNotice && (
                <p role="status" className="notice">
                  {scanNotice}
                </p>
              )}
              {scanRows.length > 0 && (
                <section className="panel padded">
                  <h2>Review extracted products</h2>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          {[
                            "Name",
                            "Quantity",
                            "Cost price",
                            "MRP",
                            "Expiry",
                            "Actions",
                          ].map((x) => (
                            <th key={x}>{t(x)}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {scanRows.map((r, i) => (
                          <tr key={r.id}>
                            {(
                              [
                                "name",
                                "stock",
                                "cost",
                                "mrp",
                                "expiry",
                              ] as const
                            ).map((key) => (
                              <td key={key}>
                                <input
                                  aria-label={`${key} for scanned row ${i + 1}`}
                                  type={
                                    key === "expiry"
                                      ? "date"
                                      : key === "name"
                                        ? "text"
                                        : "number"
                                  }
                                  step={key === "stock" ? 1 : ".01"}
                                  value={r[key]}
                                  onChange={(e) =>
                                    setScanRows(
                                      scanRows.map((p, j) =>
                                        j === i
                                          ? {
                                              ...p,
                                              [key]: [
                                                "name",
                                                "expiry",
                                              ].includes(key)
                                                ? e.target.value
                                                : Number(e.target.value),
                                            }
                                          : p,
                                      ),
                                    )
                                  }
                                />
                              </td>
                            ))}
                            <td>
                              <button
                                onClick={() =>
                                  setScanRows(
                                    scanRows.filter((_, j) => i !== j),
                                  )
                                }
                              >
                                Remove
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        await saveItems(scanRows);
                        setScanRows([]);
                      })
                    }
                  >
                    {t("Review and add")}
                  </button>
                </section>
              )}
            </>
          )}
          {page === "Smart bundles" && (
            <section className="split">
              <div className="panel padded">
                <p className="eyebrow">BETTER TOGETHER</p>
                <h2>Turn overlooked into irresistible.</h2>
                <p>
                  Pair an at-risk item with a bestseller. Pricing protects a
                  minimum 5% buffer over recorded cost. Expired items are
                  excluded.
                </p>
                <label>
                  At-risk product
                  <select
                    value={bundleIds[0] || ""}
                    onChange={(e) => {
                      setBundleIds([e.target.value, bundleIds[1] || ""]);
                      setBundleResult(undefined);
                    }}
                  >
                    <option value="">Choose an item</option>
                    {risk
                      .filter((p) => p.stock > 0 && p.expiry >= day())
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  Bestseller
                  <select
                    value={bundleIds[1] || ""}
                    onChange={(e) => {
                      setBundleIds([bundleIds[0] || "", e.target.value]);
                      setBundleResult(undefined);
                    }}
                  >
                    <option value="">Choose a bestseller</option>
                    {items
                      .filter(
                        (p) =>
                          p.id !== bundleIds[0] &&
                          p.stock > 0 &&
                          p.expiry >= day() &&
                          p.velocity > 0,
                      )
                      .sort((a, b) => b.velocity - a.velocity)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} · {p.velocity}/day
                        </option>
                      ))}
                  </select>
                </label>
                <button
                  className="primary"
                  disabled={
                    busy ||
                    !owner ||
                    bundleIds.some((id) => !id) ||
                    bundleIds.length < 2
                  }
                  onClick={() =>
                    void act(async () => {
                      const b = await api<Bundle>("/api/experience/bundle", {
                        itemIds: bundleIds,
                      });
                      setBundleResult(b);
                      setBundlePrice(b.price);
                    })
                  }
                >
                  {busy ? "Building bundle…" : "Calculate smart bundle"}
                </button>
              </div>
              <div className="bundle-preview">
                {bundleResult ? (
                  <>
                    <p className="eyebrow">YOUR NEIGHBOURHOOD COMBO</p>
                    <h2>{bundleResult.title}</h2>
                    <p>
                      {bundleResult.itemIds
                        .map((id) => items.find((p) => p.id === id)?.name)
                        .join(" + ")}
                    </p>
                    <strong className="big-price">
                      {money(bundleResult.price)}
                    </strong>
                    <p>
                      <del>{money(bundleResult.mrp)}</del> · Save{" "}
                      {money(bundleResult.savings)} ({bundleResult.discount}%)
                    </p>
                    <dl>
                      <div>
                        <dt>Recorded cost</dt>
                        <dd>{money(bundleResult.cost)}</dd>
                      </div>
                      <div>
                        <dt>Gross margin / bundle</dt>
                        <dd>{money(bundleResult.margin)}</dd>
                      </div>
                      <div>
                        <dt>Suggestion</dt>
                        <dd>{bundleResult.source}</dd>
                      </div>
                    </dl>
                    <label>
                      Edit bundle price
                      <input
                        type="number"
                        step="0.01"
                        value={bundlePrice}
                        onChange={(e) => setBundlePrice(Number(e.target.value))}
                      />
                    </label>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void act(async () =>
                          setBundleResult(
                            await api<Bundle>("/api/experience/bundle", {
                              itemIds: bundleIds,
                              price: bundlePrice,
                            }),
                          ),
                        )
                      }
                    >
                      Validate price
                    </button>
                    <div className="actions">
                      <button
                        className="primary"
                        onClick={() =>
                          setDealDraft({
                            itemIds: bundleResult.itemIds,
                            title: bundleResult.title,
                            price: bundleResult.price,
                          })
                        }
                      >
                        {t("Publish deal")}
                      </button>
                      <button
                        onClick={() =>
                          draftCampaign(
                            bundleResult.itemIds,
                            bundleResult.title,
                            bundleResult.price,
                          )
                        }
                      >
                        Create campaign
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="bundle-art" aria-hidden="true">
                      <span>
                        THE
                        <br />
                        LOCAL
                        <br />
                        FAVOURITE
                      </span>
                      <b>+</b>
                      <span>
                        A LITTLE
                        <br />
                        EXTRA
                        <br />
                        GOODNESS
                      </span>
                    </div>
                    <h2>
                      A thoughtful pair.
                      <br />A better sale.
                    </h2>
                    <p>Your validated bundle appears here.</p>
                  </>
                )}
              </div>
            </section>
          )}
          {page === "Flash-Drops" && (
            <>
              <section className="panel padded happy">
                <div>
                  <p className="eyebrow">THE CLOSING-TIME ADVANTAGE</p>
                  <h2>Make the last hours count.</h2>
                  <p>
                    15% after 6 PM · 30% after 8 PM · 45% after 9:30 PM. The
                    cost floor can reduce the discount.
                  </p>
                </div>
                <label>
                  {t("Product")}
                  <select
                    value={heroItem?.id || ""}
                    onChange={(e) => setSelectedProduct(e.target.value)}
                  >
                    {items.map((p) => (
                      <option value={p.id} key={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("Simulate Shop Time")}{" "}
                  <output>
                    {Math.floor(minutes / 60)}:
                    {String(minutes % 60).padStart(2, "0")} IST
                  </output>
                  <input
                    type="range"
                    min="1020"
                    max="1290"
                    step="15"
                    value={minutes}
                    onChange={(e) => setMinutes(Number(e.target.value))}
                  />
                </label>
                {hourPrice && (
                  <div className="hour-result">
                    <strong>{money(hourPrice.price)}</strong>
                    <span>
                      {hourPrice.discount}% discount{" "}
                      {owner && `· ${money(hourPrice.margin)} gross margin`}
                    </span>
                    <small>
                      Simulation only. Public offers use real India time.
                    </small>
                  </div>
                )}
                {owner && heroItem && (
                  <button
                    className="primary"
                    disabled={heroItem.expiry < day() || heroItem.stock === 0}
                    onClick={() =>
                      setDealDraft({
                        itemIds: [heroItem.id],
                        title: heroItem.name + " Happy Hour",
                        price: heroItem.mrp,
                      })
                    }
                  >
                    Create timed offer
                  </button>
                )}
              </section>
              <section className="panel padded">
                <div className="section-head">
                  <h2>Published Flash-Drops</h2>
                  <span>{state.deals.length} offers</span>
                </div>
                {!state.deals.length && (
                  <p className="empty">
                    Publish your first bundle or inventory offer to create a
                    real claim link.
                  </p>
                )}
                {state.deals.map((d) => (
                  <article className="deal-row" key={d.id}>
                    <div>
                      <h3>{d.title}</h3>
                      <p>
                        {money(d.price)} · {d.stock} available · ends{" "}
                        {new Date(d.expires).toLocaleString("en-IN")}
                      </p>
                    </div>
                    <div className="actions">
                      <a
                        className="button"
                        href={"/deal/" + d.id}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Open claim page
                      </a>
                      <button onClick={() => void act(() => makePoster(d))}>
                        {t("Download poster")}
                      </button>
                    </div>
                  </article>
                ))}
              </section>
              <section className="panel padded">
                <h2>{t("Reservations")}</h2>
                {state.reservations.length ? (
                  state.reservations.map((r) => (
                    <div className="deal-row" key={r.id}>
                      <strong>
                        {r.name} · {r.quantity} pickup
                      </strong>
                      <span>
                        {r.phone} · {money(r.total)}
                      </span>
                      <small>{r.id.slice(0, 8)}</small>
                    </div>
                  ))
                ) : (
                  <p>
                    No reservations yet. Scan an offer QR to try the pickup
                    flow.
                  </p>
                )}
              </section>
            </>
          )}
          {page === "Broadcasts" && owner && (
            <>
              <section className="split">
                <div className="panel padded">
                  <p className="eyebrow">FROM YOUR SHELVES TO THEIR INBOX</p>
                  <h2>A good offer travels.</h2>
                  <label>
                    Template
                    <select
                      onChange={(e) => {
                        setTitle(e.target.value);
                        setBody(promo(lang, e.target.value, money(offer)));
                      }}
                    >
                      <option>Smart Bundle Deal</option>
                      <option>Expiry Flash-Drop</option>
                      <option>Festival Special</option>
                      <option>Restock Alert</option>
                    </select>
                  </label>
                  <label>
                    Linked item or bundle
                    <select
                      value={campaignItem}
                      onChange={(e) => {
                        setCampaignItem(e.target.value);
                        const ps = e.target.value
                          .split(",")
                          .map((id) => items.find((p) => p.id === id)!);
                        const price = ps.reduce((n, p) => n + p.mrp, 0);
                        setOffer(price);
                        setBody(
                          promo(
                            lang,
                            ps.map((p) => p.name).join(" + "),
                            money(price),
                          ),
                        );
                      }}
                    >
                      <option value="">
                        Select product or published bundle
                      </option>
                      {items
                        .filter((p) => p.stock > 0 && p.expiry >= day())
                        .map((p) => (
                          <option value={p.id} key={p.id}>
                            {p.name}
                          </option>
                        ))}
                      {state.deals
                        .filter((d) => d.itemIds?.length === 2)
                        .map((d) => (
                          <option key={d.id} value={d.itemIds!.join(",")}>
                            {d.title}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    Title
                    <input
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      maxLength={160}
                    />
                  </label>
                  <label>
                    Offer price
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={offer}
                      onChange={(e) => setOffer(Number(e.target.value))}
                    />
                  </label>
                  <p>
                    Original MRP:{" "}
                    {money(
                      campaignItem
                        .split(",")
                        .reduce(
                          (n, id) =>
                            n + (items.find((p) => p.id === id)?.mrp || 0),
                          0,
                        ),
                    )}
                  </p>
                  <label>
                    Message
                    <textarea
                      rows={6}
                      value={body}
                      onChange={(e) => setBody(e.target.value)}
                    />
                  </label>
                  <small>
                    Personalize with {"{{customerName}}"} and{" "}
                    {"{{favoriteItem}}"}.
                  </small>
                  <button
                    onClick={() => setBody(promo(lang, title, money(offer)))}
                  >
                    Generate {lang.toUpperCase()} message
                  </button>
                </div>
                <div className="message-preview">
                  <p className="eyebrow">{t("Preview")} · WHATSAPP</p>
                  <div className="message-bubble">
                    <strong>Mahalaxmi Kirana & Bakery</strong>
                    <p>
                      {state.contacts[0]
                        ? personalize(body, state.contacts[0])
                        : body || "Your neighbourhood offer appears here."}
                    </p>
                    <small>Offer price: {money(offer)}</small>
                  </div>
                  <div className="actions">
                    <button
                      onClick={() =>
                        void act(async () => {
                          await navigator.clipboard.writeText(body);
                          notify("Message copied.");
                        })
                      }
                    >
                      {t("Copy message")}
                    </button>
                    <a
                      className="button primary"
                      target="_blank"
                      rel="noreferrer"
                      href={
                        "https://wa.me/?text=" +
                        encodeURIComponent(
                          body
                            .replaceAll("{{customerName}}", "neighbour")
                            .replaceAll("{{favoriteItem}}", "favourites"),
                        )
                      }
                    >
                      {t("Share on WhatsApp")}
                    </a>
                  </div>
                  <p className="notice">
                    Demo delivery is marked SIMULATED. Real email remains in
                    your signed-in account workspace.
                  </p>
                </div>
              </section>
              <section className="panel padded">
                <div className="section-head">
                  <h2>Your neighbourhood list</h2>
                  <span>{selected.length} selected</span>
                </div>
                <div className="actions">
                  <label>
                    Smart tags
                    <select
                      value={tag}
                      onChange={(e) => setTag(e.target.value)}
                    >
                      <option value="all">All customers</option>
                      <option>Frequent Bakery Buyers</option>
                      <option>Evening Shoppers</option>
                    </select>
                  </label>
                  <button
                    onClick={() =>
                      setSelected(
                        state.contacts
                          .filter(
                            (c) =>
                              c.optedIn &&
                              (tag === "all" || tags(c).includes(tag)),
                          )
                          .map((c) => c.id),
                      )
                    }
                  >
                    {t("Select all")}
                  </button>
                  <button onClick={() => setSelected([])}>
                    {t("Deselect all")}
                  </button>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Select</th>
                        <th>{t("Customer")}</th>
                        <th>Purchase history</th>
                        <th>Smart tags</th>
                        <th>Marketing consent</th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.contacts
                        .filter((c) => tag === "all" || tags(c).includes(tag))
                        .map((c) => (
                          <tr key={c.id}>
                            <td>
                              <input
                                type="checkbox"
                                aria-label={`Select ${c.name}`}
                                checked={selected.includes(c.id) && c.optedIn}
                                disabled={!c.optedIn}
                                onChange={(e) =>
                                  setSelected(
                                    e.target.checked
                                      ? [...selected, c.id]
                                      : selected.filter((id) => id !== c.id),
                                  )
                                }
                              />
                            </td>
                            <th scope="row">
                              {c.name}
                              <small>{c.email}</small>
                            </th>
                            <td>{c.purchases.map((p) => p.item).join(", ")}</td>
                            <td>
                              {tags(c).join(" · ") || "Neighbourhood shopper"}
                            </td>
                            <td>
                              <button
                                disabled={busy}
                                onClick={() =>
                                  void act(async () => {
                                    await api(
                                      "/api/experience/contacts/" + c.id,
                                      { optedIn: !c.optedIn },
                                    );
                                    setSelected(
                                      selected.filter((id) => id !== c.id),
                                    );
                                    await refresh();
                                  })
                                }
                              >
                                {c.optedIn ? "Opt out" : "Restore opt-in"}
                              </button>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
                <button
                  className="primary"
                  disabled={
                    busy || !selected.length || !campaignItem || !body.trim()
                  }
                  onClick={() => setConfirmSend(true)}
                >
                  {t("Send simulation")} ({selected.length})
                </button>
                <p role="status">{progress}</p>
              </section>
              <section className="panel padded">
                <h2>{t("History")}</h2>
                {state.history.map((h) => (
                  <div className="deal-row" key={h.id}>
                    <div>
                      <strong>{h.name}</strong>
                      <small>{h.title}</small>
                    </div>
                    <span className="badge">{h.status}</span>
                    {h.status === "FAILED" && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          void act(async () => {
                            await sendOne(
                              state.contacts.find(
                                (c) => c.id === h.recipientId,
                              )!,
                            );
                            await refresh();
                          })
                        }
                      >
                        {t("Retry")}
                      </button>
                    )}
                  </div>
                ))}
                {!state.history.length && <p>No deliveries yet.</p>}
              </section>
            </>
          )}
          {page === "Analytics" && owner && <Analytics state={state} t={t} />}
          {page === "Festival radar" && owner && (
            <section className="panel padded">
              <p className="notice">
                Seasonal planning prompts, not verified festival dates. Confirm
                local dates before publishing.
              </p>
              {festivalRadar.map((f, i) => (
                <article className="festival" key={f.name}>
                  <span className="festival-num">0{i + 1}</span>
                  <div>
                    <small>{f.season}</small>
                    <h2>{f.name}</h2>
                    <p>{f.hint}</p>
                  </div>
                  <button
                    onClick={() => {
                      const p = items.find(
                        (x) => x.stock > 0 && x.expiry >= day(),
                      );
                      if (p)
                        draftCampaign(
                          [p.id],
                          f.name + " neighbourhood special",
                          p.mrp,
                        );
                      else notify("Add an in-stock item first.");
                    }}
                  >
                    Create pre-festival promo
                  </button>
                </article>
              ))}
            </section>
          )}
          <footer className="footer">
            ShopSense <span>Built around the neighbourhood.</span>
            <a href="/workspace.html">Account workspace</a>
          </footer>
        </main>
      </div>
      <div
        className="toast"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {toast}
      </div>
      {editing && (
        <Modal
          title={t("Add product") + " / " + t("Edit")}
          close={() => setEditing(undefined)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void act(async () => {
                await saveItems([editing]);
                setEditing(undefined);
              });
            }}
          >
            <div className="form-grid">
              {(
                [
                  "name",
                  "sku",
                  "category",
                  "stock",
                  "cost",
                  "mrp",
                  "expiry",
                  "velocity",
                ] as const
              ).map((key) => (
                <label key={key}>
                  {t(
                    {
                      name: "Name",
                      sku: "SKU / barcode",
                      category: "Category",
                      stock: "Stock",
                      cost: "Cost price",
                      mrp: "MRP",
                      expiry: "Expiry",
                      velocity: "Daily velocity",
                    }[key],
                  )}
                  <input
                    required
                    type={
                      key === "expiry"
                        ? "date"
                        : ["stock", "cost", "mrp", "velocity"].includes(key)
                          ? "number"
                          : "text"
                    }
                    min={key === "mrp" ? 0.01 : 0}
                    step={key === "stock" ? 1 : ".01"}
                    value={editing[key]}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        [key]: ["stock", "cost", "mrp", "velocity"].includes(
                          key,
                        )
                          ? Number(e.target.value)
                          : e.target.value,
                      })
                    }
                  />
                </label>
              ))}
            </div>
            <button className="primary" disabled={busy}>
              {t("Save")}
            </button>
          </form>
        </Modal>
      )}
      {remove && (
        <Modal
          title={"Delete " + remove.name + "?"}
          close={() => setRemove(undefined)}
        >
          <p>
            This removes the product from this demo inventory. Products with
            live deals cannot be removed.
          </p>
          <button
            disabled={busy}
            onClick={() =>
              void act(async () => {
                await api(
                  "/api/experience/items/" + remove.id,
                  undefined,
                  "DELETE",
                );
                setRemove(undefined);
                await refresh();
                notify("Product removed.");
              })
            }
          >
            {t("Delete")}
          </button>
        </Modal>
      )}
      {dealDraft && (
        <Modal title={t("Publish deal")} close={() => setDealDraft(undefined)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void act(async () => {
                await api("/api/experience/deals", { ...dealDraft, hours: 24 });
                setDealDraft(undefined);
                setPage("Flash-Drops");
                await refresh();
                notify("Deal published. Its QR link is ready.");
              });
            }}
          >
            <label>
              Offer title
              <input
                required
                maxLength={120}
                value={dealDraft.title}
                onChange={(e) =>
                  setDealDraft({ ...dealDraft, title: e.target.value })
                }
              />
            </label>
            <label>
              Starting price
              <input
                required
                type="number"
                step=".01"
                min=".01"
                value={dealDraft.price}
                onChange={(e) =>
                  setDealDraft({ ...dealDraft, price: Number(e.target.value) })
                }
              />
            </label>
            <p>
              Valid for up to 24 hours or product expiry. Happy Hour pricing
              uses India time and preserves the cost floor.
            </p>
            <button className="primary" disabled={busy}>
              {t("Publish deal")}
            </button>
          </form>
        </Modal>
      )}
      {poster && (
        <Modal
          title="Your Flash-Drop poster"
          close={() => setPoster(undefined)}
        >
          <img
            className="poster"
            src={poster.url}
            alt={"Offer poster with QR code for " + poster.title}
          />
          <a
            className="button primary"
            href={poster.url}
            download="ShopSense-Flash-Drop.png"
          >
            Download PNG
          </a>
        </Modal>
      )}
      {tour && (
        <Modal
          title={`Your ShopSense guide · ${tourStep + 1}/5`}
          close={() => setTour(false)}
        >
          <h3>
            {
              [
                "Start with the shelves",
                "Scan your next bill",
                "Create a thoughtful bundle",
                "Publish and share",
                "Watch pickup reservations",
              ][tourStep]
            }
          </h3>
          <p>
            {
              [
                "Use the four status filters to spot expiring stock, slow sellers and reorder needs.",
                "Upload a bill or try the sample. Review all extracted values before saving.",
                "Pair an at-risk product with a bestseller. The server checks pricing against cost.",
                "Create a Flash-Drop, download its QR poster or compose a multilingual campaign.",
                "Customers can reserve on the public deal page. Stock decreases atomically, and analytics update.",
              ][tourStep]
            }
          </p>
          <div className="actions">
            <button
              disabled={!tourStep}
              onClick={() => setTourStep(tourStep - 1)}
            >
              Back
            </button>
            <button
              className="primary"
              onClick={() =>
                tourStep === 4 ? setTour(false) : setTourStep(tourStep + 1)
              }
            >
              {tourStep === 4 ? "Finish" : "Next"}
            </button>
          </div>
        </Modal>
      )}
      {confirmSend && (
        <Modal
          title="Simulate this campaign?"
          close={() => setConfirmSend(false)}
        >
          <p>
            This records a SIMULATED delivery for {selected.length} opted-in
            demo customers. No email will be sent.
          </p>
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              void act(async () => {
                setConfirmSend(false);
                let done = 0;
                for (const c of state.contacts.filter(
                  (c) => selected.includes(c.id) && c.optedIn,
                )) {
                  await sendOne(c);
                  setProgress(
                    `${++done} / ${selected.length} simulated deliveries complete`,
                  );
                }
                await refresh();
              })
            }
          >
            Confirm simulation
          </button>
        </Modal>
      )}
    </>
  );
}
function Analytics({ state, t }: { state: State; t: (s: string) => string }) {
  const risk = state.items
    .filter((p) => ["critical", "dead"].includes(triage(p)))
    .reduce((n, p) => n + p.cost * p.stock, 0);
  const revenue = state.reservations.reduce((n, r) => n + r.total, 0);
  const cleared = state.reservations.reduce((n, r) => n + r.quantity, 0);
  const views = state.deals.reduce((n, d) => n + (d.views || 0), 0);
  return (
    <>
      <section className="summary-strip">
        <div className="stat">
          <span>{t("Revenue protected")}</span>
          <strong>{money(revenue)}</strong>
          <small>Reserved value, not collected payments</small>
        </div>
        <div className="stat">
          <span>{t("At-risk value")}</span>
          <strong>{money(risk)}</strong>
          <small>At recorded purchase cost</small>
        </div>
        <div className="stat">
          <span>Units reserved</span>
          <strong>{cleared}</strong>
          <small>Via public deal pages</small>
        </div>
        <div className="stat">
          <span>Bundle conversion</span>
          <strong>
            {views
              ? Math.min(
                  100,
                  Math.round((state.reservations.length / views) * 100),
                )
              : 0}
            %
          </strong>
          <small>Reservations / deal page opens</small>
        </div>
      </section>
      <section className="panel padded">
        <h2>Category triage breakdown</h2>
        <p>
          Every segment has a text count. Updated from your current inventory.
        </p>
        {[...new Set(state.items.map((p) => p.category))].map((c) => (
          <div className="chart-row" key={c}>
            <strong>{c}</strong>
            <div className="stack">
              {(Object.keys(statusNames) as Status[]).map((s) => {
                const count = state.items.filter(
                  (p) => p.category === c && triage(p) === s,
                ).length;
                return count ? (
                  <span
                    key={s}
                    className={s}
                    style={{ flex: count }}
                    title={`${t(statusNames[s])}: ${count}`}
                  >
                    {count}
                  </span>
                ) : null;
              })}
            </div>
            <small>
              {(Object.keys(statusNames) as Status[])
                .map(
                  (s) =>
                    `${t(statusNames[s])}: ${state.items.filter((p) => p.category === c && triage(p) === s).length}`,
                )
                .join(" · ")}
            </small>
          </div>
        ))}
      </section>
      <section className="panel padded">
        <h2>Reserved value vs remaining risk</h2>
        {[
          ["Reserved revenue", revenue],
          ["At-risk cost", risk],
        ].map(([name, v]) => (
          <div className="chart-row" key={name}>
            <strong>{name}</strong>
            <meter
              min={0}
              max={Math.max(revenue, risk, 1)}
              value={Number(v)}
              aria-label={String(name)}
            />
            <span>{money(Number(v))}</span>
          </div>
        ))}
        <p>
          Reservations are intent to purchase. Verify pickup before treating
          this value as realised revenue.
        </p>
      </section>
    </>
  );
}
function DealPage({ id, lang }: { id: string; lang: Lang }) {
  const [deal, setDeal] = useState<PublicDeal>();
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const requestId = useRef(crypto.randomUUID());
  const t = (v: string) => translate(v, lang);
  const refresh = () =>
    api<PublicDeal>("/api/experience/deals/" + id)
      .then(setDeal)
      .catch((e) => setError(e.message));
  useEffect(() => {
    void refresh();
    void api("/api/experience/deals/" + id + "/view", {});
    const tick = setInterval(() => setNow(Date.now()), 1000),
      poll = setInterval(refresh, 10000);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [id]);
  return (
    <main className="public-deal">
      <a className="brand" href="/">
        ShopSense
      </a>
      {error && <p role="alert">{error}</p>}
      {!deal ? (
        <p role="status">Loading offer…</p>
      ) : (
        <>
          <p className="eyebrow">
            {deal.demo
              ? "DEMO STORE · NO REAL PURCHASE"
              : "YOUR NEIGHBOURHOOD SPECIAL"}
          </p>
          <h1>{deal.title}</h1>
          <p>
            {deal.shop} · {deal.area}
          </p>
          <strong className="big-price">{money(deal.price)}</strong>
          <p>
            <del>{money(deal.originalPrice)}</del> · Happy Hour price, updated
            live
          </p>
          <div className="deal-facts">
            <span>{deal.stock} available</span>
            <span role="timer">
              {Math.max(0, Math.floor((deal.expires - now) / 3600000))}h{" "}
              {Math.max(0, Math.floor((deal.expires - now) / 60000) % 60)}m
              remaining
            </span>
          </div>
          <p>{deal.products.join(" + ")}</p>
          {confirmation ? (
            <p role="status" className="notice">
              {confirmation}
            </p>
          ) : (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setError("");
                const f = new FormData(e.currentTarget);
                try {
                  const r = await api<{ reference: string; total: number }>(
                    "/api/experience/deals/" + id + "/reserve",
                    {
                      name: f.get("name"),
                      phone: f.get("phone"),
                      quantity: Number(f.get("quantity")),
                      requestId: requestId.current,
                    },
                  );
                  setConfirmation(
                    `Pickup reserved. Reference ${r.reference.slice(0, 8)}. Total ${money(r.total)}. ${deal.demo ? "Demo only; do not travel to collect." : "Pay at pickup."}`,
                  );
                  await refresh();
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <h2>{t("Reserve for Pickup")}</h2>
              <label>
                {t("Name")}
                <input
                  name="name"
                  required
                  minLength={2}
                  maxLength={80}
                  autoComplete="name"
                />
              </label>
              <label>
                Mobile number
                <input
                  name="phone"
                  type="tel"
                  pattern="[6-9][0-9]{9}"
                  required
                  autoComplete="tel-national"
                  placeholder="10-digit Indian mobile"
                />
              </label>
              <label>
                {t("Quantity")}
                <input
                  name="quantity"
                  type="number"
                  min="1"
                  max={Math.min(deal.stock, 5)}
                  defaultValue="1"
                  required
                />
              </label>
              <button
                className="primary"
                disabled={busy || deal.stock < 1 || deal.expires <= now}
              >
                {busy ? "Reserving…" : t("Reserve for Pickup")}
              </button>
              <small>
                Contact details are used for this pickup reservation. No
                marketing opt-in is implied.
              </small>
            </form>
          )}
        </>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
