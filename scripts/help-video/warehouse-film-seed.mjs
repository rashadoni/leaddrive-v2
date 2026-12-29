#!/usr/bin/env node
/**
 * The made-up company of the «Anbar» and «Mühasibat uçotu» films: «Nümunə Ticarət MMC», coffee, tea and groceries in Baku.
 *
 *   FILM_SEED_PASSWORD=<password> node scripts/help-video/warehouse-film-seed.mjs <http://localhost:port> <start|month>
 *
 * `start` — the company and its people, nothing kept yet: the film about the first day begins here.
 * `month` — the same company after three weeks of work: the first balances, receipts, sales, transfers, a write-off, a
 *   requisition; two sales and a receipt have no e-qaimə number, so the accountant's queue has something to say.
 *
 * Only the company and its people are written to the database. Everything else goes through the application's own API, the
 * way the screens do it, so the films show what the program made. Local stands only.
 */
import { createRequire } from "node:module";
import { makeScriptPrisma } from "../_rls.mjs";

const [base = "", stage = "month"] = process.argv.slice(2);
const password = process.env.FILM_SEED_PASSWORD || "";
if (!/^http:\/\/localhost:\d+$/.test(base)) throw new Error("the stand's address: http://localhost:<port>");
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "")) throw new Error("DATABASE_URL must be a local database");
if (password.length < 10) throw new Error("FILM_SEED_PASSWORD: ten characters or more");
if (!["start", "month"].includes(stage)) throw new Error("start or month");

const bcrypt = createRequire(import.meta.url)("bcryptjs");
const db = await makeScriptPrisma();
const ORG = "warehouse-film";
export const PEOPLE = [
  ["film-anbar", "admin", "anbar@numune.example", "Rauf Qasımov"],
  ["film-muhasib", "admin", "muhasib@numune.example", "Aysel Məmmədova"],
  // Nobody's job in the books is chosen for them yet: the film «Kim nə edir» chooses it.
  ["film-elvin", "manager", "elvin@numune.example", "Elvin Quliyev"],
  ["film-gunay", "sales", "gunay@numune.example", "Günay Əliyeva"],
];

async function company() {
  if (await db.organization.findUnique({ where: { id: ORG }, select: { id: true } })) throw new Error("the company is already there: give the stand an empty database");
  const modules = Object.fromEntries(["crm", "sales", "finance", "accounting", "warehouse", "settings"].map((one) => [one, true]));
  await db.organization.create({ data: {
    id: ORG, name: "Nümunə Ticarət MMC", slug: "numune-ticaret", plan: "enterprise", maxUsers: 50, features: Object.keys(modules), modules,
    settings: { language: "az", timezone: "Asia/Baku", invoice: { companyName: "Nümunə Ticarət MMC", companyVoen: "1700123451", companyAddress: "Bakı, Nizami küç. 45", defaultCurrency: "AZN", signerName: "Aysel Məmmədova", signerTitle: "Direktor" } },
  } });
  const passwordHash = await bcrypt.hash(password, 6);
  for (const [id, role, email, name] of PEOPLE) await db.user.create({ data: { id, organizationId: ORG, name, role, email, passwordHash, preferredLanguage: "az" } });
}

const jar = new Map();
const cookies = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
async function send(path, { method = "GET", body, form } = {}) {
  const response = await fetch(base + path, { method, redirect: "manual", headers: { origin: base, cookie: cookies(), ...(body ? { "content-type": "application/json" } : {}), ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}) }, body: body ? JSON.stringify(body) : form ? new URLSearchParams(form) : undefined });
  for (const line of response.headers.getSetCookie()) { const [pair] = line.split(";"); const cut = pair.indexOf("="); jar.set(pair.slice(0, cut), pair.slice(cut + 1)); }
  return response;
}
async function api(method, path, body) {
  const response = await send(path, { method, body });
  const answer = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${JSON.stringify(answer).slice(0, 400)}`);
  return answer?.data ?? answer;
}
async function signIn(email) {
  const { csrfToken } = await (await send("/api/auth/csrf")).json();
  const response = await send("/api/auth/callback/credentials", { method: "POST", form: { csrfToken, email, password, organizationSlug: "numune-ticaret", redirect: "false", json: "true" } });
  if (response.status >= 400) throw new Error(`sign-in ${response.status}`);
}

/** name, folder, article, kind, unit, VAT, bought at, sold at, [main, shop] on the first day */
export const GOODS = [
  ["Qəhvə dənəli 1 kq", "Qəhvə", "QH-001", "goods", "ədəd", "18", "14.20", "19.90", 40, 6],
  ["Qəhvə üyüdülmüş 250 q", "Qəhvə", "QH-002", "goods", "ədəd", "18", "4.10", "6.50", 120, 24],
  ["Qara çay 100 q", "Çay", "CY-001", "goods", "ədəd", "18", "1.65", "2.80", 200, 30],
  ["Yaşıl çay 100 q", "Çay", "CY-002", "goods", "ədəd", "18", "1.90", "3.20", 90, 12],
  ["Şəkər tozu", "Ərzaq", "ER-001", "goods", "kq", "18", "1.12", "1.60", 350.5, 20],
  ["Un əla növ", "Ərzaq", "ER-002", "goods", "kq", "18", "0.86", "1.25", 500, 0],
  ["Zeytun yağı 1 l", "Ərzaq", "ER-003", "goods", "ədəd", "18", "9.40", "14.50", 60, 8],
  ["Bal", "Ərzaq", "ER-004", "goods", "kq", "none", "11.00", "17.00", 25.75, 4.5],
  ["Kağız stəkan 200 ml", "Qablaşdırma", "QB-001", "goods", "ədəd", "18", "0.05", "0.09", 3000, 400],
  ["Hədiyyə lenti", "Qablaşdırma", "QB-002", "goods", "m", "18", "0.30", "0.55", 150, 0],
  ["Çatdırılma", "", "XD-001", "services", "ədəd", "18", null, "5.00", 0, 0],
];

async function month() {
  const entity = (await api("POST", "/api/v1/accounting/legal-entities", { shortName: "Nümunə Ticarət MMC", fullName: "«Nümunə Ticarət» Məhdud Məsuliyyətli Cəmiyyəti", name: "Nümunə Ticarət MMC", prefix: "NT", voen: "1700123451", bankName: "Nümunə Bank ASC", bankAccount: "", address: "Bakı, Nizami küç. 45", phone: "+994 12 555 01 01" }));
  const legalEntityId = (entity.legalEntity ?? entity.organization ?? entity).id;
  for (const [role, fullName, position] of [["director", "Məmmədova Aysel Rəşad qızı", "Direktor"], ["chief_accountant", "İbrahimov Vüsal Elçin oğlu", "Baş mühasib"]])
    await api("POST", `/api/v1/accounting/legal-entities/${legalEntityId}/signers`, { role, validFrom: "2026-12-01", fullName, position });
  // The VAT of a sale is taken out of the income, as a trading company sets it: otherwise it stands on the customer's account twice, and a month closes with a mistake.
  const { policy } = await api("GET", `/api/v1/accounting/legal-entities/${legalEntityId}/policy`);
  await api("POST", `/api/v1/accounting/legal-entities/${legalEntityId}/policy`, { validFrom: policy.records[0].validFrom, seen: policy.seen, isNew: false, stockValuation: "fifo", costAccount: "721.05", vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" });

  const folders = {};
  const items = {};
  for (const [name, folder, sku, erpKind, unit, vatRate, purchasePrice, price] of GOODS) {
    if (folder && !folders[folder]) { const made = await api("POST", "/api/v1/warehouse/nomenclature/folders", { name: folder, parentId: null }); folders[folder] = (made.folder ?? made).id; }
    const made = await api("POST", "/api/v1/warehouse/nomenclature", { erpKind, name, fullName: "", sku, folderId: folder ? folders[folder] : "", unit, vatCode: "", nomenclatureGroupId: "", comment: "", vatRate, price: Number(price), purchasePrice: purchasePrice === null ? null : Number(purchasePrice) });
    items[name] = (made.item ?? made).id;
  }

  const houses = await api("GET", "/api/v1/warehouse/warehouses");
  const list = houses.warehouses ?? houses.items ?? houses;
  const first = list[0];
  const main = first ? first.id : null;
  if (!main) throw new Error("the program brings a first warehouse");
  const card = await api("GET", `/api/v1/warehouse/warehouses/${main}`);
  await api("PATCH", `/api/v1/warehouse/warehouses/${main}`, { comment: "Bakı, Nizami küç. 45", responsible: "Rauf Qasımov", updatedAt: (card.warehouse ?? card).updatedAt });
  const made = await api("POST", "/api/v1/warehouse/warehouses", { name: "Mağaza anbarı", comment: "Bakı, 28 May küç. 12", responsible: "Nigar Səfərova" });
  const shop = (made.warehouse ?? made).id;

  const parties = {};
  for (const [name, voen, phone] of [["Kofe İdxal MMC", "1402233441", "+994 12 555 11 21"], ["Ərzaq Baza MMC", "1503344551", "+994 12 555 11 22"], ["Çay Evi MMC", "1604455661", "+994 12 555 11 23"], ["Sahil Kafe MMC", "1705566771", "+994 12 555 11 24"], ["Bağ Restoranı MMC", "1806677881", "+994 12 555 11 25"], ["Dəniz Otel MMC", "1907788991", "+994 12 555 11 26"]]) {
    const party = await api("POST", "/api/v1/warehouse/counterparties", { name, voen, phone });
    parties[name] = (party.counterparty ?? party).id;
  }

  // The contracts the debts stand on; with one supplier and one café there is none, as it happens.
  for (const [name, kind, number, date, validTo] of [["Kofe İdxal MMC", "supplier", "12", "2026-01-10", "2027-12-31"], ["Ərzaq Baza MMC", "supplier", "4/K", "2025-03-03", "2026-12-31"], ["Çay Evi MMC", "supplier"], ["Sahil Kafe MMC", "customer", "31", "2026-02-02"], ["Bağ Restoranı MMC", "customer"], ["Dəniz Otel MMC", "customer", "DO-7", "2026-05-15", "2027-05-14"]])
    await api("POST", "/api/v1/warehouse/contracts", { kind, legalEntityId, counterpartyId: parties[name], ...(number ? { number, date, validTo: validTo ?? null, signed: true } : { without: true }) });

  const rate = Object.fromEntries(GOODS.map((one) => [one[0], one[5]]));
  const bought = Object.fromEntries(GOODS.map((one) => [one[0], one[6]]));
  const sold = Object.fromEntries(GOODS.map((one) => [one[0], one[7]]));
  const post = (kind, date, more) => api("POST", `/api/v1/warehouse/documents/${kind}`, { legalEntityId, date: `2026-12-${date}`, post: true, ...more });
  const priced = (prices, rows) => rows.map(([name, quantity]) => ({ itemId: items[name], quantity: String(quantity), price: prices[name], vatRate: rate[name] }));
  const counted = (rows) => rows.map(([name, quantity]) => ({ itemId: items[name], quantity: String(quantity) }));

  await post("opening", "01T08:00:00", { lines: GOODS.flatMap((g) => [[main, g[8]], [shop, g[9]]].filter(([, q]) => q).map(([warehouseId, q]) => ({ itemId: items[g[0]], warehouseId, quantity: String(q), cost: (q * Number(g[6])).toFixed(2) }))) });
  const receipt = (date, party, incomingNumber, rows) => post("receipt", date, { counterpartyId: parties[party], warehouseId: main, incomingNumber, incomingDate: incomingNumber ? `2026-12-${date.slice(0, 2)}` : null, originalReceived: Boolean(incomingNumber), lines: priced(bought, rows) });
  const sale = (date, party, warehouseId, incomingNumber, rows) => post("sale", date, { counterpartyId: parties[party], warehouseId, incomingNumber, incomingDate: incomingNumber ? `2026-12-${date.slice(0, 2)}` : null, signed: Boolean(incomingNumber), lines: priced(sold, rows) });
  await receipt("03T10:20:00", "Kofe İdxal MMC", "MT261203000418", [["Qəhvə dənəli 1 kq", 50], ["Qəhvə üyüdülmüş 250 q", 80]]);
  await sale("04T15:10:00", "Sahil Kafe MMC", main, "MT261204000137", [["Qəhvə dənəli 1 kq", 12], ["Kağız stəkan 200 ml", 500]]);
  await receipt("07T11:05:00", "Ərzaq Baza MMC", "MT261207001126", [["Şəkər tozu", 200], ["Un əla növ", 300]]);
  await sale("08T12:30:00", "Bağ Restoranı MMC", main, "MT261208000138", [["Şəkər tozu", 60], ["Un əla növ", 80]]);
  await post("transfer", "09T17:00:00", { warehouseId: main, toWarehouseId: shop, lines: counted([["Qəhvə üyüdülmüş 250 q", 40], ["Qara çay 100 q", 50]]) });
  await receipt("10T09:45:00", "Çay Evi MMC", "MT261210000772", [["Qara çay 100 q", 150], ["Yaşıl çay 100 q", 60]]);
  await sale("11T16:20:00", "Dəniz Otel MMC", main, "MT261211000139", [["Qəhvə dənəli 1 kq", 15], ["Qara çay 100 q", 40]]);
  await post("writeoff", "12T10:00:00", { warehouseId: main, basis: "Kisə nəmlənib", lines: counted([["Un əla növ", 4]]) });
  await post("requisition", "14T09:30:00", { warehouseId: main, comment: "Mağazanın bəzədilməsi", lines: counted([["Hədiyyə lenti", 12]]) });
  await sale("15T14:00:00", "Sahil Kafe MMC", main, "", [["Qəhvə dənəli 1 kq", 10], ["Kağız stəkan 200 ml", 500]]);
  await receipt("16T10:10:00", "Kofe İdxal MMC", "MT261216000455", [["Qəhvə dənəli 1 kq", 40]]);
  await post("transfer", "17T17:30:00", { warehouseId: main, toWarehouseId: shop, lines: counted([["Şəkər tozu", 40], ["Un əla növ", 60]]) });
  await sale("18T13:15:00", "Dəniz Otel MMC", main, "", [["Zeytun yağı 1 l", 12], ["Bal", 3.5]]);
  await sale("19T11:30:00", "Bağ Restoranı MMC", main, "MT261219000141", [["Un əla növ", 25], ["Şəkər tozu", 20]]);
  await receipt("21T11:40:00", "Ərzaq Baza MMC", "", [["Bal", 12.25], ["Zeytun yağı 1 l", 30]]);
  await receipt("22T10:00:00", "Kofe İdxal MMC", "MT261222000461", [["Qəhvə üyüdülmüş 250 q", 60]]);
  await sale("22T12:05:00", "Bağ Restoranı MMC", shop, "MT261222000142", [["Qara çay 100 q", 10], ["Şəkər tozu", 15]]);
  await sale("23T12:40:00", "Sahil Kafe MMC", main, "MT261223000143", [["Yaşıl çay 100 q", 20], ["Kağız stəkan 200 ml", 300]]);
  await sale("23T16:05:00", "Bağ Restoranı MMC", main, "MT261223000144", [["Un əla növ", 30]]);

  // The CRM's invoice the goods will leave for (the film about an invoice and «Realizasiya»).
  await api("POST", "/api/v1/invoices", { title: "Dekabr sifarişi: qəhvə və çay", companyId: parties["Dəniz Otel MMC"], recipientName: "Dəniz Otel MMC", currency: "AZN", taxRate: 0.18, includeVat: true, status: "sent", issueDate: "2026-12-22", dueDate: "2026-12-29",
    items: [["Qəhvə dənəli 1 kq", 8], ["Qara çay 100 q", 25]].map(([name, quantity], at) => ({ productId: items[name], name, quantity, unitPrice: Number(sold[name]), sortOrder: at })) });
}

await company();
if (stage === "month") { await signIn(PEOPLE[0][2]); await month(); }
await db.$disconnect();
console.log(JSON.stringify({ organization: "numune-ticaret", stage }));
