#!/usr/bin/env node
/**
 * The shelves of «Nümunə Ticarət MMC» for four films of video/scenarios/shelf.mjs.
 *
 *   FILM_SEED_PASSWORD=<password> node scripts/help-video/shelf-film-seed.mjs <http://localhost:port> shelf|kept|dearer|buying|limits
 *
 *   shelf — «warehouse-supply» and «warehouse-labels»: a busy last week, so two kinds of goods run out before new ones could arrive and a third has a day left;
 *           one is asked for already. Coffee and tea have their barcodes, the olive oil has none.
 *   kept  — «warehouse-reserved»: the same week, and some of the tea and the honey is promised to two customers; the black tea has come.
 *   dearer — «warehouse-prices»: the coffee has come again and costs more than before; its selling prices are still the old ones.
 *   buying — «procurement-suppliers» (video/scenarios/suppliers.mjs): the two companies it buys from are among its suppliers, nothing else is added.
 *   limits — «procurement-settings» (video/scenarios/approval-limits.mjs): the same two and fourteen orders sent for approval; there is no rule yet, and nobody has the role «Maliyyə».
 *
 * Run after `warehouse-film-seed.mjs <address> month`, on the same stand and before its database is saved. Everything goes through the application's own API; only
 * the module is switched on in the database. Local stands only.
 */
import { makeScriptPrisma } from "../_rls.mjs";

const [base = "", stage = ""] = process.argv.slice(2);
const password = process.env.FILM_SEED_PASSWORD || "";
if (!/^http:\/\/localhost:\d+$/.test(base)) throw new Error("the stand's address: http://localhost:<port>");
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "")) throw new Error("DATABASE_URL must be a local database");
if (!["shelf", "kept", "dearer", "buying", "limits"].includes(stage)) throw new Error("shelf, kept, dearer, buying or limits");
const SLUG = "numune-ticaret", EMAIL = "anbar@numune.example";

const jar = new Map();
async function send(path, { method = "GET", body, form } = {}) {
  const response = await fetch(base + path, {
    method, redirect: "manual", body: body ? JSON.stringify(body) : form ? new URLSearchParams(form) : undefined,
    headers: { origin: base, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), ...(body ? { "content-type": "application/json" } : {}), ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
  });
  for (const line of response.headers.getSetCookie()) { const [pair] = line.split(";"); const cut = pair.indexOf("="); jar.set(pair.slice(0, cut), pair.slice(cut + 1)); }
  return response;
}
async function api(method, path, body) {
  const response = await send(path, { method, body });
  const answer = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${JSON.stringify(answer).slice(0, 400)}`);
  return answer?.data ?? answer;
}
const listOf = (answer, ...keys) => { for (const key of keys) if (Array.isArray(answer?.[key])) return answer[key]; if (Array.isArray(answer)) return answer; throw new Error(`no list in ${JSON.stringify(answer).slice(0, 200)}`); };
const day = (shift) => new Date(Date.now() + 4 * 3600_000 + shift * 86_400_000).toISOString().slice(0, 10);
/** An EAN-13 with its own check digit: 476 is the prefix of Azerbaijan, the rest is made up. */
export const code13 = (twelve) => twelve + String((10 - ([...twelve].reduce((sum, digit, at) => sum + Number(digit) * (at % 2 ? 3 : 1), 0) % 10)) % 10);
export const CODES = { "Qəhvə üyüdülmüş 250 q": code13("476001200025"), "Qara çay 100 q": code13("476001200031"), "Yaşıl çay 100 q": code13("476001200032") };

const db = await makeScriptPrisma();
const org = await db.organization.findFirstOrThrow({ where: { slug: SLUG }, select: { id: true, modules: true, features: true } });
await db.organization.update({ where: { id: org.id }, data: { modules: { ...org.modules, procurement: true }, features: [...new Set([...org.features, "procurement"])] } });
await db.$disconnect();

const { csrfToken } = await (await send("/api/auth/csrf")).json();
const signed = await send("/api/auth/callback/credentials", { method: "POST", form: { csrfToken, email: EMAIL, password, organizationSlug: SLUG, redirect: "false", json: "true" } });
if (signed.status >= 400) throw new Error(`sign-in ${signed.status}`);

if (stage === "buying" || stage === "limits") {
  const suppliers = [["Kofe İdxal MMC", "1402233441", "Aytac Nümunəli", "+994 12 555 11 21", "kofe@numune.example"], ["Çay Evi MMC", "1604455661", "Samir Nümunəli", "+994 12 555 11 23", "cay@numune.example"]];
  const made = [];
  for (const [name, voen, director, phone, email] of suppliers) made.push((await api("POST", "/api/v1/procurement/suppliers", { name, voen, director, phone, email, city: "Bakı" })).id);
  if (stage === "limits") for (const [at, total] of [180, 240, 320, 410, 560, 640, 780, 950, 1250, 1480, 1900, 2350, 3600, 6200].entries()) {
    const order = await api("POST", "/api/v1/procurement/orders", { supplierId: made[at % 2], currency: "AZN", items: [{ name: at % 2 ? "Qara çay 100 q" : "Qəhvə dənəli 1 kq", quantity: 10, unitPrice: total / 10 }] });
    await api("POST", `/api/v1/procurement/orders/${order.id}/actions`, { action: "submit" });
  }
  console.log(JSON.stringify({ organization: SLUG, stage, suppliers: suppliers.length }));
  process.exit(0);
}

/** Every item of the company: the list answers one folder at a time. */
const shelfOf = async () => { const root = await api("GET", "/api/v1/warehouse/nomenclature"), rows = [...root.items]; for (const one of root.folders) rows.push(...(await api("GET", `/api/v1/warehouse/nomenclature?folder=${one.id}`)).items); return rows; };
const goods = Object.fromEntries((await shelfOf()).map((one) => [one.name, one]));
const id = (name) => goods[name].id;
/** The head of a document of the month before: the same organization, warehouse and contract. */
async function like(kind, party) {
  const rows = listOf(await api("GET", `/api/v1/warehouse/documents/${kind}`), "documents", "items");
  const found = await api("GET", `/api/v1/warehouse/documents/${kind}/${rows.filter((one) => one.state === "posted" && (one.counterpartyName ?? "").startsWith(party)).at(-1).id}`);
  const { legalEntityId, warehouseId, counterpartyId, contractId, priceMode } = found.document ?? found;
  return { legalEntityId, warehouseId, counterpartyId, contractId, priceMode };
}
const post = (kind, head, date, number, rows) => api("POST", `/api/v1/warehouse/documents/${kind}`, {
  ...head, comment: "", date, incomingNumber: number, incomingDate: number ? date.slice(0, 10) : null, ...(kind === "receipt" ? { originalReceived: true } : { signed: true }), post: true,
  lines: rows.map(([name, quantity, price]) => ({ itemId: id(name), quantity: String(quantity), price, vatRate: "18" })),
});

const coffee = await like("receipt", "Kofe"), cafe = await like("sale", "Sahil"), hotel = await like("sale", "Dəniz"), garden = await like("sale", "Bağ");
const main = coffee.warehouseId, shop = listOf(await api("GET", "/api/v1/warehouse/warehouses"), "warehouses", "items").find((one) => one.id !== main).id;
if (stage === "dearer") {
  await post("receipt", coffee, `${day(-1)}T10:15:00`, "MT261228000512", [["Qəhvə dənəli 1 kq", 60, "16.10"], ["Qəhvə üyüdülmüş 250 q", 120, "4.70"]]);
  const { counts } = await api("GET", "/api/v1/warehouse/prices");
  console.log(JSON.stringify({ organization: SLUG, stage, counts }));
  process.exit(0);
}
await post("receipt", coffee, "2026-12-05T10:15:00", "MT261205000431", [["Kağız stəkan 200 ml", 500, "0.05"]]);
// The week before the New Year: the cafés and the hotel take more than in the whole month.
await post("sale", { ...cafe, warehouseId: main }, "2026-12-25T11:20:00", "MT261225000145", [["Kağız stəkan 200 ml", 2100, "0.09"], ["Qəhvə üyüdülmüş 250 q", 100, "6.50"]]);
await post("sale", { ...hotel, warehouseId: main }, "2026-12-26T15:40:00", "MT261226000146", [["Qara çay 100 q", 240, "2.80"], ["Qəhvə üyüdülmüş 250 q", 86, "6.50"]]);
await post("sale", { ...garden, warehouseId: shop }, "2026-12-27T12:10:00", "MT261227000147", [["Qəhvə üyüdülmüş 250 q", 60, "6.50"]]);

for (const [name, code] of Object.entries(CODES)) await api("POST", "/api/v1/warehouse/barcodes", { itemId: id(name), code });
await api("PUT", `/api/v1/warehouse/supply/${id("Qəhvə üyüdülmüş 250 q")}`, { keepDays: null, leadDays: null, pack: "12", own: null });
await api("PUT", `/api/v1/warehouse/supply/${id("Kağız stəkan 200 ml")}`, { keepDays: null, leadDays: null, pack: "100", own: null });
await api("POST", "/api/v1/warehouse/supply/ask", { title: "Anbarı doldurmaq", lines: [{ itemId: id("Qəhvə dənəli 1 kq"), quantity: "50" }] });

if (stage === "kept") {
  // The hotel's invoice is for tea and coffee beans: both are in the main warehouse.
  await post("receipt", { ...(await like("receipt", "Çay")), warehouseId: main }, "2026-12-27T09:30:00", "MT261227000783", [["Qara çay 100 q", 60, "1.65"]]);
  const keep = (head, until, items) => api("POST", "/api/v1/warehouse/reserved", { counterpartyId: head.counterpartyId, legalEntityId: head.legalEntityId, warehouseId: main, until, items: items.map(([name, quantity]) => ({ itemId: id(name), quantity: String(quantity) })) });
  await keep(garden, day(4), [["Yaşıl çay 100 q", 60]]);
  await keep(cafe, day(1), [["Bal", 6]]);
}

const answer = await api("GET", "/api/v1/warehouse/supply?group=now");
console.log(JSON.stringify({ organization: SLUG, stage, counts: answer.counts ?? answer.groups, now: listOf(answer, "items", "rows").map((one) => [one.name, one.held, one.daily, one.lasts, one.empty, one.order]) }));
