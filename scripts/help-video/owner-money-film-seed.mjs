#!/usr/bin/env node
/**
 * What the films about the owner's money (video/scenarios/owner-money.mjs) need beyond the examples of their sections.
 *
 *   FILM_SEED_PASSWORD=<password> node scripts/help-video/owner-money-film-seed.mjs <http://localhost:port> finance|warehouse
 *
 * Run after finance-film-seed.mjs or warehouse-film-seed.mjs, on the same stand and before its database is saved:
 *   finance   — a year of three expenses worth a look (sent twice, dearer, monthly), a supplier's bill that makes one of
 *               the coming weeks short, purchase prices and a quote.
 *   warehouse — the cost of goods kept from December and a sale below the purchase price.
 * Everything but the switch of a module goes through the application's own API. Local stands only.
 */
import { randomUUID } from "node:crypto";
import { makeScriptPrisma } from "../_rls.mjs";

const [base = "", section = ""] = process.argv.slice(2);
const password = process.env.FILM_SEED_PASSWORD || "";
if (!/^http:\/\/localhost:\d+$/.test(base)) throw new Error("the stand's address: http://localhost:<port>");
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "")) throw new Error("DATABASE_URL must be a local database");
if (!["finance", "warehouse"].includes(section)) throw new Error("finance or warehouse");
const [SLUG, EMAIL] = section === "finance" ? ["numune-reklam", "kamran@numune.example"] : ["numune-ticaret", "anbar@numune.example"];

const jar = new Map();
async function send(path, { method = "GET", body, form } = {}) {
  const upload = form instanceof FormData;
  const response = await fetch(base + path, {
    method, redirect: "manual", body: body ? JSON.stringify(body) : upload ? form : form ? new URLSearchParams(form) : undefined,
    headers: { origin: base, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), ...(body ? { "content-type": "application/json", "idempotency-key": randomUUID() } : {}), ...(form && !upload ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
  });
  for (const line of response.headers.getSetCookie()) { const [pair] = line.split(";"); const cut = pair.indexOf("="); jar.set(pair.slice(0, cut), pair.slice(cut + 1)); }
  return response;
}
async function api(method, path, body, form) {
  for (let attempt = 1; ; attempt += 1) {
    const response = await send(path, { method, body, form });
    const answer = await response.json().catch(() => null);
    if (response.status === 429 && attempt < 8) { await new Promise((done) => setTimeout(done, 10_000)); continue; }
    if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${JSON.stringify(answer).slice(0, 400)}`);
    return answer?.data ?? answer;
  }
}
async function signIn() {
  const { csrfToken } = await (await send("/api/auth/csrf")).json();
  const response = await send("/api/auth/callback/credentials", { method: "POST", form: { csrfToken, email: EMAIL, password, organizationSlug: SLUG, redirect: "false", json: "true" } });
  if (response.status >= 400) throw new Error(`sign-in ${response.status}`);
}
const listOf = (answer, ...keys) => { for (const key of keys) if (Array.isArray(answer?.[key])) return answer[key]; if (Array.isArray(answer)) return answer; throw new Error(`no list in ${JSON.stringify(answer).slice(0, 200)}`); };

const TODAY = new Date(Date.now() + 4 * 3600_000).toISOString().slice(0, 10);
const day = (shift, from = TODAY) => new Date(Date.parse(`${from}T00:00:00Z`) + shift * 86_400_000).toISOString().slice(0, 10);
const inMonth = (back, date) => { const at = new Date(`${TODAY.slice(0, 7)}-01T00:00:00Z`); at.setUTCMonth(at.getUTCMonth() - back); return `${at.toISOString().slice(0, 8)}${String(date).padStart(2, "0")}`; };

async function finance() {
  const db = await makeScriptPrisma();
  const org = await db.organization.findFirstOrThrow({ where: { slug: SLUG }, select: { id: true, modules: true, features: true } });
  await db.organization.update({ where: { id: org.id }, data: { modules: { ...org.modules, procurement: true }, features: [...new Set([...org.features, "procurement"])] } });
  await db.$disconnect();
  await signIn();

  // ── Three expenses worth a look: a statement of the past, whose every line is answered ──
  const spent = [];
  for (let back = 7; back >= 0; back -= 1) {
    spent.push({ on: inMonth(back, 6), sum: 89, who: "Foto Stok Pro", about: "Aylıq abunə, kart 4821" });
    if (back < 6) spent.push({ on: inMonth(back, 8), sum: back === 0 ? 177 : 130, who: "Bulud Server MMC", about: "Server xidməti" });
  }
  for (const _ of [1, 2]) spent.push({ on: inMonth(0, 11), sum: 1240, who: "Yol Logistika MMC", about: "Daşınma, hesab 311" });
  // And the bank's own fee two days ago: the statement is a fresh one, and says what is left.
  const FEE = 3;
  spent.push({ on: day(-2), sum: FEE, who: "Nümunə Bank ASC", about: "Xidmət haqqı" });
  const plain = (value) => value.toFixed(2).replace(".", ",");
  const slash = (iso) => iso.split("-").reverse().join(".");
  const bank = await api("GET", "/api/finance/bank");
  const account = bank.accounts.find((one) => one.isDefault) ?? bank.accounts[0];
  const text = [["Hesab", account.accountNumber], ["Tarix", "Mədaxil", "Məxaric", "Qarşı tərəf", "VÖEN", "Təyinat"], ...spent.sort((a, b) => a.on.localeCompare(b.on)).map((one) => [slash(one.on), "", plain(one.sum), one.who, "", one.about]), ["Son qalıq", plain(account.amount - FEE)]].map((row) => row.join(";")).join("\r\n");
  const form = new FormData();
  form.set("bankAccountId", account.id);
  form.set("file", new File([`\uFEFF${text}\r\n`], "cixaris-kart.csv", { type: "text/csv" }));
  const read = await api("POST", "/api/finance/bank/statements", null, form);
  if (!(account.amount > 0)) throw new Error("the account has no balance");
  if (read.kind !== "imported" || read.added !== spent.length) throw new Error(`the card's statement was not read: ${JSON.stringify(read).slice(0, 300)}`);
  const ours = new Set(spent.map((one) => one.who));
  for (const line of (await api("GET", "/api/finance/bank")).lines.filter((one) => ours.has(one.counterpartyName))) await api("POST", `/api/finance/bank/lines/${line.id}`, { kind: "other", category: line.counterpartyName === "Nümunə Bank ASC" ? "fee" : "expense" });
  const kinds = (await api("GET", "/api/finance/bank/expenses")).findings.map((one) => one.kind).sort();
  if (kinds.join() !== "dearer,double,monthly") throw new Error(`the expenses worth a look are ${kinds.join() || "none"}`);

  // ── A bill that makes one week short, by less than the largest late debt: collecting it is the way out ──
  const seen = await api("GET", "/api/finance/forecast");
  if (seen.on < day(-3)) throw new Error(`the last statement is of ${seen.on}`);
  const debt = Math.max(...seen.debts.map((one) => one.amount));
  const until = day(20);
  const left = seen.items.filter((one) => one.on <= until).reduce((sum, one) => sum + one.amount, seen.cash);
  const amount = Math.round((left + debt * 0.6) / 10) * 10;
  if (!(amount > 0)) throw new Error(`nothing is left by ${until}: ${left}`);
  const suppliers = listOf(await api("GET", "/api/finance/payables/suppliers?limit=50"), "companies", "suppliers", "items");
  const vendor = suppliers.find((one) => one.name.startsWith("Texno Anbar"));
  await api("POST", "/api/finance/pay", { vendorId: vendor?.id ?? null, vendorName: "Texno Anbar MMC", title: "Böyük formatlı printer", amount, currency: "AZN", number: "TA-340", issueDate: day(-1), dueDate: day(19), category: "Avadanlıq", evenIfSimilar: true });

  // ── A quote whose products have a purchase price ──
  const products = listOf(await api("GET", "/api/v1/products?limit=100"), "products", "items");
  const product = (name) => { const found = products.find((one) => one.name === name); if (!found) throw new Error(`no product «${name}»`); return found; };
  for (const [name, cost] of [["Reklam lövhəsi", 900], ["Kataloq dizaynı", 540]]) await api("PUT", `/api/v1/procurement/products/${product(name).id}/cost`, { purchasePrice: cost, currency: "AZN", defaultSupplierId: null, leadTimeDays: null });
  const customer = listOf(await api("GET", `/api/v1/companies?view=list&category=all&search=${encodeURIComponent("Bərəkət")}`), "companies", "items")[0];
  await api("POST", "/api/v1/quotes", { companyId: customer.id, currency: "AZN", vatPct: 18, lineItems: [["Reklam lövhəsi", 2, 1500], ["Kataloq dizaynı", 1, 900]].map(([name, quantity, unitPrice]) => ({ productId: product(name).id, productName: name, quantity, unitPrice, billingPeriod: "once" })) });
}

async function warehouse() {
  await signIn();
  await api("PUT", "/api/v1/accounting/cost", { from: "2026-12-01" });
  for (let after = null, turn = 0; turn < 50; turn += 1) {
    const counted = await api("POST", "/api/v1/accounting/cost", { after });
    if (counted.failed?.length) throw new Error(`not counted: ${JSON.stringify(counted.failed).slice(0, 200)}`);
    if (!counted.next) break;
    after = counted.next;
  }
  // The promotion that went wrong: bought at 9.40, sold at 7.90, and enough of it to eat what the earlier sale had earned.
  const items = listOf(await api("GET", `/api/v1/warehouse/nomenclature?search=${encodeURIComponent("Zeytun")}`), "items");
  const oil = items.find((one) => one.name === "Zeytun yağı 1 l");
  const sales = listOf(await api("GET", "/api/v1/warehouse/documents/sale"), "documents", "items");
  const like = await api("GET", `/api/v1/warehouse/documents/sale/${sales.find((one) => (one.counterpartyName ?? "").startsWith("Bağ Restoranı") && one.state === "posted").id}`);
  const { legalEntityId, counterpartyId, contractId, warehouseId, priceMode } = like.document ?? like;
  await api("POST", "/api/v1/warehouse/documents/sale", { legalEntityId, counterpartyId, contractId, warehouseId, priceMode, comment: "Aksiya", date: "2026-12-24T11:00:00", incomingNumber: "", incomingDate: null, signed: false, post: true, lines: [{ itemId: oil.id, quantity: "70", price: "7.90", vatRate: "18" }] });
  const { report } = await api("GET", "/api/v1/accounting/product-profit?period=year");
  if (!report.items.some((one) => one.name === oil.name && one.profit < 0)) throw new Error(`the oil does not lose: ${JSON.stringify(report.items).slice(0, 300)}`);
  if (report.unknown.length > 0) throw new Error(`without a cost: ${report.unknown.map((one) => one.name).join(", ")}`);
}

await (section === "finance" ? finance() : warehouse());
console.log(JSON.stringify({ organization: SLUG, added: section }));
