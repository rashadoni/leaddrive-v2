#!/usr/bin/env node
/**
 * The workshop of «Nümunə Ticarət MMC» for two films of video/scenarios/warehouse-accounting.mjs.
 *
 *   FILM_SEED_PASSWORD=<password> node scripts/help-video/workshop-film-seed.mjs <http://localhost:port> workshop|made
 *
 *   workshop — «warehouse-production»: the orders are ready and nothing has been received yet.
 *   made     — «warehouse-output-cost»: the boxes are received and some are sold; nobody has written the wages and the light.
 *
 * Run after `warehouse-film-seed.mjs <address> month`, on the same stand and before its database is saved. The company puts gift boxes together of its own
 * coffee and tea: two compositions, two orders that are ready — boxes are enough for one of them only — and one in work. The cost of goods is kept from December.
 *
 * Everything goes through the application's own API; only the module is switched on in the database. Local stands only.
 */
import { makeScriptPrisma } from "../_rls.mjs";

const [base = "", stage = ""] = process.argv.slice(2);
const password = process.env.FILM_SEED_PASSWORD || "";
if (!/^http:\/\/localhost:\d+$/.test(base)) throw new Error("the stand's address: http://localhost:<port>");
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "")) throw new Error("DATABASE_URL must be a local database");
if (!["workshop", "made"].includes(stage)) throw new Error("workshop or made");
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

const db = await makeScriptPrisma();
const org = await db.organization.findFirstOrThrow({ where: { slug: SLUG }, select: { id: true, modules: true, features: true } });
const more = ["manufacturing", "procurement"];
await db.organization.update({ where: { id: org.id }, data: { modules: { ...org.modules, ...Object.fromEntries(more.map((one) => [one, true])) }, features: [...new Set([...org.features, ...more])] } });
await db.$disconnect();

const { csrfToken } = await (await send("/api/auth/csrf")).json();
const signed = await send("/api/auth/callback/credentials", { method: "POST", form: { csrfToken, email: EMAIL, password, organizationSlug: SLUG, redirect: "false", json: "true" } });
if (signed.status >= 400) throw new Error(`sign-in ${signed.status}`);

// The cost of the goods, or the materials of a box would have no sum.
await api("PUT", "/api/v1/accounting/cost", { from: "2026-12-01" });
for (let after = null, turn = 0; turn < 50; turn += 1) {
  const counted = await api("POST", "/api/v1/accounting/cost", { after });
  if (counted.failed?.length) throw new Error(`not counted: ${JSON.stringify(counted.failed).slice(0, 200)}`);
  if (!counted.next) break;
  after = counted.next;
}

const groupOf = async (name) => { const made = await api("POST", "/api/v1/warehouse/nomenclature-groups", { name }); return (made.group ?? made.row ?? made).id; };
/** Every item of the company: the list answers one folder at a time. */
const shelfOf = async () => { const root = await api("GET", "/api/v1/warehouse/nomenclature"), rows = [...root.items]; for (const one of root.folders) rows.push(...(await api("GET", `/api/v1/warehouse/nomenclature?folder=${one.id}`)).items); return rows; };
const goods = Object.fromEntries((await shelfOf()).map((one) => [one.name, one.id]));
const item = async (name, erpKind, unit, more = {}) => {
  const made = await api("POST", "/api/v1/warehouse/nomenclature", { erpKind, name, fullName: "", sku: "", folderId: "", unit, vatCode: "", nomenclatureGroupId: "", comment: "", vatRate: "18", purchasePrice: null, ...more });
  goods[name] = (made.item ?? made).id;
};
await item("Karton qutu", "goods", "ədəd", { price: 0.9, purchasePrice: 0.6 });
// A group each: the materials of one are not shared with the other.
await item("Hədiyyə qutusu «Səhər»", "product", "ədəd", { nomenclatureGroupId: await groupOf("Hədiyyə qutuları"), price: 24 });
await item("Çay dəsti «Axşam»", "product", "ədəd", { nomenclatureGroupId: await groupOf("Çay dəstləri"), price: 18 });

// The boxes came yesterday, fifty of them.
const receipts = listOf(await api("GET", "/api/v1/warehouse/documents/receipt"), "documents", "items");
const like = await api("GET", `/api/v1/warehouse/documents/receipt/${receipts.find((one) => one.state === "posted" && (one.counterpartyName ?? "").startsWith("Kofe")).id}`);
const { legalEntityId, warehouseId, counterpartyId, contractId, priceMode } = like.document ?? like;
await api("POST", "/api/v1/warehouse/documents/receipt", {
  legalEntityId, warehouseId, counterpartyId, contractId, priceMode, comment: "", date: `${day(-1)}T10:00:00`, incomingNumber: "MT261227000470", incomingDate: day(-1), originalReceived: true, post: true,
  lines: [{ itemId: goods["Karton qutu"], quantity: "50", price: "0.60", vatRate: "18" }],
});

await api("PATCH", "/api/v1/manufacturing/settings", { hourlyRate: 6 }).catch(() => api("PUT", "/api/v1/manufacturing/settings", { hourlyRate: 6 }));
const material = (name, quantity, unit, unitCost) => ({ name, productId: goods[name], quantity, unit, unitCost });
const spec = async (name, materials) => {
  const made = await api("POST", "/api/v1/manufacturing/specs", { name, productId: goods[name], unit: "ədəd", currency: "AZN", recipe: { materials, stages: [{ name: "Yığım", minutes: 10 }, { name: "Bağlama", minutes: 5 }] } });
  return (made.spec ?? made).id;
};
const morning = await spec("Hədiyyə qutusu «Səhər»", [material("Qəhvə üyüdülmüş 250 q", 1, "ədəd", 4.1), material("Qara çay 100 q", 2, "ədəd", 1.65), material("Karton qutu", 1, "ədəd", 0.6), material("Hədiyyə lenti", 1.5, "m", 0.3)]);
const evening = await spec("Çay dəsti «Axşam»", [material("Qara çay 100 q", 1, "ədəd", 1.65), material("Yaşıl çay 100 q", 1, "ədəd", 1.9), material("Karton qutu", 1, "ədəd", 0.6), material("Hədiyyə lenti", 1, "m", 0.3)]);
const order = async (specId, quantity, customerName, dueDate, done) => {
  const made = await api("POST", "/api/v1/manufacturing/orders", { specId, quantity, dueDate, customerName });
  const id = (made.order ?? made).id, card = await api("GET", `/api/v1/manufacturing/orders/${id}`);
  for (const stage of (card.order ?? card).stages.slice(0, done)) {
    await api("PATCH", `/api/v1/manufacturing/orders/${id}/stages/${stage.id}`, { action: "start" });
    await api("PATCH", `/api/v1/manufacturing/orders/${id}/stages/${stage.id}`, { action: "finish", minutes: 60 });
  }
};
await order(morning, 20, "Sahil Kafe MMC", day(1), 2);
await order(evening, 60, "Dəniz Otel MMC", day(2), 2);
await order(morning, 15, null, day(4), 1);

const { orders } = await api("GET", "/api/v1/warehouse/production");
const said = orders.map((one) => [one.name, one.status, one.short]);
if (JSON.stringify(said.map(([, , short]) => short).sort()) !== "[0,0,1]") throw new Error(`the workshop is not as the film tells it: ${JSON.stringify(said)}`);

if (stage === "made") {
  // Received as the first film does it: all of the morning boxes, and as many evening sets as there were cartons for.
  for (const [name, quantity, price] of [["Hədiyyə qutusu «Səhər»", "20", "11.50"], ["Çay dəsti «Axşam»", "30", "7.00"]]) {
    const own = orders.find((one) => one.name === name && one.status === "ready");
    const filled = await api("POST", "/api/v1/warehouse/production/fill", { legalEntityId, date: `${day(0)}T09:00:00`, orderId: own.id, products: [{ itemId: goods[name], quantity }] });
    await api("POST", "/api/v1/warehouse/production", {
      legalEntityId, warehouseId, comment: "", date: `${day(0)}T09:00:00`, orderId: own.id, post: true,
      products: [{ itemId: goods[name], quantity, price }],
      materials: filled.lines.map(({ line, norm }) => ({ itemId: line.itemId ?? line.offeredId, quantity: norm, norm })), waste: [],
    });
  }
  const sales = listOf(await api("GET", "/api/v1/warehouse/documents/sale"), "documents", "items");
  const cafe = await api("GET", `/api/v1/warehouse/documents/sale/${sales.find((one) => one.state === "posted" && (one.counterpartyName ?? "").startsWith("Sahil")).id}`);
  const to = cafe.document ?? cafe;
  await api("POST", "/api/v1/warehouse/documents/sale", {
    legalEntityId, warehouseId, counterpartyId: to.counterpartyId, contractId: to.contractId, priceMode: to.priceMode, comment: "", date: `${day(0)}T10:00:00`, incomingNumber: "", incomingDate: null, signed: false, post: true,
    lines: [{ itemId: goods["Hədiyyə qutusu «Səhər»"], quantity: "8", price: "24.00", vatRate: "18" }],
  });
}
console.log(JSON.stringify({ organization: SLUG, stage, orders: said }));
