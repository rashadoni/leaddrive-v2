#!/usr/bin/env node
/**
 * The books of «Nümunə Ticarət MMC» for the films of «Mühasibat uçotu» (video/scenarios/accounting.mjs).
 *
 *   FILM_SEED_PASSWORD=<password> node scripts/help-video/accounting-film-seed.mjs <http://localhost:port> [begin|books]
 *
 * Run after `warehouse-film-seed.mjs <address> start`, which makes the company and its people, and before the database is saved:
 *   begin — the organization, its goods and partners, and nothing in the books: the film about the balances begins here.
 *   books — the balances of three months ago, signed; the month before last closed and shut; the last month with everything an accountant
 *           meets before closing it — a draft, a sale without its number, VAT that waits; and this month under way.
 *
 * The days are counted from the day of the films, so the story is the same whenever it is run. Everything goes through the application's own
 * API. Local stands only.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [base = "", stage = "books"] = process.argv.slice(2);
const password = process.env.FILM_SEED_PASSWORD || "";
if (!/^http:\/\/localhost:\d+$/.test(base)) throw new Error("the stand's address: http://localhost:<port>");
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "")) throw new Error("DATABASE_URL must be a local database");
const OWN_VOEN = "1700123451";
if (!["begin", "books"].includes(stage)) throw new Error("begin or books");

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
// The site may still hold connections to the database it had a minute ago: the first sign-ins find them closed.
for (let attempt = 1; ; attempt += 1) {
  const { csrfToken } = await (await send("/api/auth/csrf")).json();
  await send("/api/auth/callback/credentials", { method: "POST", form: { csrfToken, email: "muhasib@numune.example", password, organizationSlug: "numune-ticaret", redirect: "false", json: "true" } });
  if ((await send("/api/v1/accounting/summary")).ok) break;
  if (attempt === 8) throw new Error("the accountant cannot sign in");
  await new Promise((done) => setTimeout(done, 1500));
}

const W = "/api/v1/warehouse", A = "/api/v1/accounting";
const TODAY = new Date(Date.now() + 4 * 3600_000).toISOString().slice(0, 10);
/** A day of the month so many months back; no later than yesterday, for the program writes nothing ahead. */
const inMonth = (back, date) => { const at = new Date(`${TODAY.slice(0, 7)}-01T00:00:00Z`); at.setUTCMonth(at.getUTCMonth() - back); return `${at.toISOString().slice(0, 8)}${String(date).padStart(2, "0")}`; };
const lastOf = (back) => { const at = new Date(`${TODAY.slice(0, 7)}-01T00:00:00Z`); at.setUTCMonth(at.getUTCMonth() - back + 1); at.setUTCDate(0); return at.toISOString().slice(0, 10); };
const monthOf = (back) => inMonth(back, 1).slice(0, 7);
const BEGAN = lastOf(3);

// ── The organization: who signs, how it counts, where its money is ──
const entity = await api("POST", `${A}/legal-entities`, { shortName: "Nümunə Ticarət MMC", fullName: "«Nümunə Ticarət» Məhdud Məsuliyyətli Cəmiyyəti", name: "Nümunə Ticarət MMC", prefix: "NT", voen: OWN_VOEN, bankName: "", bankAccount: "", address: "Bakı, Nizami küç. 45", phone: "+994 12 555 01 01" });
const legalEntityId = (entity.legalEntity ?? entity.organization ?? entity).id;
for (const [role, fullName, position] of [["director", "Məmmədova Aysel Rəşad qızı", "Direktor"], ["chief_accountant", "İbrahimov Vüsal Elçin oğlu", "Baş mühasib"], ["cashier", "Səfərova Nigar Tural qızı", "Kassir"]])
  await api("POST", `${A}/legal-entities/${legalEntityId}/signers`, { role, validFrom: `${Number(TODAY.slice(0, 4)) - 1}-01-01`, fullName, position });
// The policy of the year names the account of its expenses and separates the VAT: without the first a rent has nowhere to stand.
const { policy } = await api("GET", `${A}/legal-entities/${legalEntityId}/policy`);
await api("POST", `${A}/legal-entities/${legalEntityId}/policy`, { validFrom: policy.records[0].validFrom, seen: policy.seen, isNew: false, stockValuation: "fifo", costAccount: "721.05", vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" });
const banks = {};
for (const [name, kind, bankName, accountNumber] of [["bank", "settlement", "Nümunə Bank ASC", "AZ95NUMN38060019447300934417"], ["deposit", "vat_deposit", "Dövlət Xəzinədarlığı", "AZ75NUMX00000000000009876543"]]) {
  const made = await api("POST", `${A}/bank-accounts`, { legalEntityId, kind, bankName, accountNumber });
  banks[name] = (made.account ?? made.bankAccount ?? made).id;
}

// ── What it trades in and with whom ──
const GOODS = [["Qəhvə dənəli 1 kq", "QH-001", "18", "14.20", "19.90"], ["Qəhvə üyüdülmüş 250 q", "QH-002", "18", "4.10", "6.50"], ["Qara çay 100 q", "CY-001", "18", "1.65", "2.80"], ["Kağız stəkan 200 ml", "QB-001", "18", "0.05", "0.09"]];
const items = {}, bought = {}, sold = {};
for (const [name, sku, vatRate, purchasePrice, price] of GOODS) {
  const made = await api("POST", `${W}/nomenclature`, { erpKind: "goods", name, fullName: "", sku, folderId: "", unit: "ədəd", vatCode: "", nomenclatureGroupId: "", comment: "", vatRate, price: Number(price), purchasePrice: Number(purchasePrice) });
  items[name] = (made.item ?? made).id; bought[name] = purchasePrice; sold[name] = price;
}
const service = await api("POST", `${W}/nomenclature`, { erpKind: "services", name: "Ofis icarəsi", fullName: "", sku: "XD-010", folderId: "", unit: "ay", vatCode: "", nomenclatureGroupId: "", comment: "", vatRate: "18", price: 0, purchasePrice: null });
items["Ofis icarəsi"] = (service.item ?? service).id;
const houses = await api("GET", `${W}/warehouses`);
const main = (houses.warehouses ?? houses.items ?? houses)[0].id;
const parties = {}, contracts = {};
// Numbers nobody has: the code is followed by zeroes.
const PHONES = { "Sahil Kafe MMC": "+994 50 000 31 31", "Bağ Restoranı MMC": "+994 55 000 18 18", "Dəniz Otel MMC": "+994 12 000 05 26" };
for (const [name, voen, kind, number] of [["Kofe İdxal MMC", "1402233441", "supplier", "12"], ["Çay Evi MMC", "1604455661", "supplier", "7"], ["Mərkəz Plaza MMC", "1908899001", "supplier", "44-İ"], ["Sahil Kafe MMC", "1705566771", "customer", "31"], ["Bağ Restoranı MMC", "1806677881", "customer", "18"], ["Dəniz Otel MMC", "1907788991", "customer", "5/26"]]) {
  const party = await api("POST", `${W}/counterparties`, { name, voen, phone: PHONES[name] ?? "" });
  parties[name] = (party.counterparty ?? party).id;
  const contract = await api("POST", `${W}/contracts`, { kind, legalEntityId, counterpartyId: parties[name], number, date: `${Number(TODAY.slice(0, 4))}-01-12`, validTo: null, signed: true, dueSet: true, dueDays: 30 });
  contracts[name] = (contract.contract ?? contract).id;
}
await api("PUT", `${A}/cost`, { from: inMonth(3, 1) });

if (stage === "books") {
  // ── The balances the books begin with, beside the previous program and signed ──
  await api("PUT", `${A}/opening`, { legalEntityId, openingOn: BEGAN });
  const opened = (section, lines) => api("PUT", `${A}/opening/${section}`, { legalEntityId, post: true, lines, updatedAt: "" });
  const paper = (back, date) => inMonth(back, date);
  await opened("suppliers", [{ debtKind: "debt", counterpartyId: parties["Kofe İdxal MMC"], vatKind: "vat18", includesVat: true, amount: "3540", paperNumber: "214", paperDate: paper(3, 18), vatWaits: true }]);
  await opened("customers", [{ debtKind: "debt", counterpartyId: parties["Dəniz Otel MMC"], vatKind: "vat18", includesVat: true, amount: "2360", paperNumber: "302", paperDate: paper(3, 21) }]);
  await opened("money", [{ place: "bank", bankAccountId: banks.bank, amount: "24000" }, { place: "bank", bankAccountId: banks.deposit, amount: "900" }, { place: "cash", amount: "350" }]);
  await api("POST", `${W}/documents/opening`, { legalEntityId, date: `${BEGAN}T23:59:59`, post: true, lines: [["Qəhvə dənəli 1 kq", 120], ["Qəhvə üyüdülmüş 250 q", 300], ["Qara çay 100 q", 400], ["Kağız stəkan 200 ml", 6000]].map(([name, quantity]) => ({ itemId: items[name], warehouseId: main, quantity: String(quantity), cost: (quantity * Number(bought[name])).toFixed(2) })) });
  let { check } = await api("GET", `${A}/opening/check?organization=${legalEntityId}`);
  ({ check } = await api("PUT", `${A}/opening/check`, { legalEntityId, balances: check.rows.map((row) => ({ account: row.account, name: "", balance: row.entered })) }));
  for (const one of check.questions ?? []) ({ check } = await api("POST", `${A}/opening/vat-decision`, { legalEntityId, key: one.key, amount: one.amount, decision: one.kind === "paid" ? "take" : "filed" }));
  await api("POST", `${A}/opening/sign`, { legalEntityId, fingerprint: check.fingerprint, reason: "" });

  // ── Documents, as their screens write them ──
  let paperNo = 0;
  const lines = (prices, rows) => rows.map(([name, quantity]) => ({ itemId: items[name], quantity: String(quantity), price: prices[name], vatRate: "18" }));
  const goods = (kind, prices) => (date, time, party, rows, { number = `MT${date.slice(2).replaceAll("-", "")}${String(++paperNo).padStart(6, "0")}`, post = true } = {}) =>
    api("POST", `${W}/documents/${kind}`, { legalEntityId, warehouseId: main, date: `${date}T${time}:00`, post, priceMode: "on_top", counterpartyId: parties[party], contractId: contracts[party], incomingNumber: number, incomingDate: number ? date : null, lines: lines(prices, rows) });
  const receipt = goods("receipt", bought), sale = goods("sale", sold);
  const money = (kind, date, party, amount, more = {}) => api("POST", `${A}/payments/${kind}`, {
    legalEntityId, date: `${date}T12:00:00`, post: true, counterpartyId: parties[party], operation: kind.endsWith("out") ? "supplier_payment" : "customer_payment", ...(kind.startsWith("bank") ? { bankAccountId: banks.bank } : {}), ...(kind === "bank_in" ? { vatDue: true } : {}),
    lines: [{ amount, contractId: contracts[party], vatRate: "18", vatKind: "vat18", repay: "auto" }], ...more,
  });
  const rent = (date) => api("POST", `${W}/documents/receipt`, { legalEntityId, operation: "services", date: `${date}T10:00:00`, post: true, priceMode: "on_top", counterpartyId: parties["Mərkəz Plaza MMC"], contractId: contracts["Mərkəz Plaza MMC"], incomingNumber: `MT${date.slice(2).replaceAll("-", "")}${String(++paperNo).padStart(6, "0")}`, incomingDate: date, lines: [{ itemId: items["Ofis icarəsi"], quantity: "1", price: "800", vatRate: "18" }] });
  const offset = async (back) => {
    const { rows } = await api("GET", `${A}/vat/fill?organization=${legalEntityId}&on=${lastOf(back)}`);
    await api("POST", `${A}/vat`, { legalEntityId, month: monthOf(back), post: true, lines: rows.map(({ settlementDocumentId, charged, chargedVat, paid, paidVat, amount }) => ({ settlementDocumentId, charged, chargedVat, paid, paidVat, amount })) });
  };
  const close = async (back) => { for (let turn = 0; turn < 20; turn += 1) { const { month } = await api("POST", `${A}/month`, { action: "close", legalEntityId, month: monthOf(back) }); if (!month || month.state !== "running") return; } };

  // The month before last: small, whole, closed.
  await receipt(inMonth(2, 6), "10:20", "Kofe İdxal MMC", [["Qəhvə dənəli 1 kq", 100], ["Qəhvə üyüdülmüş 250 q", 200]]);
  await sale(inMonth(2, 9), "15:10", "Sahil Kafe MMC", [["Qəhvə dənəli 1 kq", 90], ["Kağız stəkan 200 ml", 2000]]);
  await sale(inMonth(2, 14), "12:30", "Bağ Restoranı MMC", [["Qəhvə üyüdülmüş 250 q", 260], ["Qara çay 100 q", 190]]);
  await rent(inMonth(2, 5));
  await money("bank_in", inMonth(2, 16), "Dəniz Otel MMC", "2360");
  await money("bank_in", inMonth(2, 20), "Sahil Kafe MMC", "2325.78");
  await money("bank_out", inMonth(2, 21), "Kofe İdxal MMC", "3540");
  await money("bank_out", inMonth(2, 22), "Mərkəz Plaza MMC", "944");
  await sale(inMonth(2, 24), "16:20", "Dəniz Otel MMC", [["Qəhvə dənəli 1 kq", 80], ["Qara çay 100 q", 60]]);
  await offset(2);
  await close(2);
  await api("PUT", `${A}/ban`, { legalEntityId, section: "", scope: "all", until: lastOf(2) });

  // The last month: everything an accountant meets before closing it.
  await rent(inMonth(1, 5));
  await receipt(inMonth(1, 6), "11:05", "Çay Evi MMC", [["Qara çay 100 q", 500]]);
  await receipt(inMonth(1, 9), "10:20", "Kofe İdxal MMC", [["Qəhvə dənəli 1 kq", 120]]);
  await sale(inMonth(1, 10), "14:00", "Sahil Kafe MMC", [["Qəhvə dənəli 1 kq", 70], ["Kağız stəkan 200 ml", 1500]]);
  await money("bank_out", inMonth(1, 12), "Kofe İdxal MMC", "2643.20");
  await sale(inMonth(1, 13), "13:15", "Bağ Restoranı MMC", [["Qəhvə üyüdülmüş 250 q", 200], ["Qara çay 100 q", 220]]);
  await money("bank_in", inMonth(1, 17), "Bağ Restoranı MMC", "2621.96");
  await money("bank_in", inMonth(1, 18), "Dəniz Otel MMC", "2076.80");
  await money("bank_in", inMonth(1, 19), "Sahil Kafe MMC", "1000");
  await money("cash_in", inMonth(1, 19), "Sahil Kafe MMC", "500");
  await money("bank_out", inMonth(1, 20), "Mərkəz Plaza MMC", "944");
  await sale(inMonth(1, 24), "12:05", "Dəniz Otel MMC", [["Qəhvə dənəli 1 kq", 55]], { number: "" });
  await sale(inMonth(1, 27), "17:20", "Bağ Restoranı MMC", [["Qara çay 100 q", 80]], { number: "", post: false });

  // This month, as far as it has gone: nothing is written ahead of the day of the films.
  const gone = (date) => inMonth(0, date) < TODAY;
  if (gone(2)) await receipt(inMonth(0, 2), "10:40", "Kofe İdxal MMC", [["Qəhvə dənəli 1 kq", 150], ["Qəhvə üyüdülmüş 250 q", 150]]);
  if (gone(3)) await sale(inMonth(0, 3), "12:10", "Sahil Kafe MMC", [["Qəhvə dənəli 1 kq", 30], ["Kağız stəkan 200 ml", 1000]]);
  if (gone(4)) await money("bank_out", inMonth(0, 4), "Çay Evi MMC", "973.50");
  if (gone(5)) await rent(inMonth(0, 5));
  if (gone(8)) await sale(inMonth(0, 8), "15:30", "Bağ Restoranı MMC", [["Qara çay 100 q", 100]], { number: "" });
  if (gone(10)) await money("bank_in", inMonth(0, 10), "Bağ Restoranı MMC", "1200");
}
// ── The suppliers' e-qaimə of these days, as «Maliyyə» has taken them from the portal: the film about them receives the goods by one ──
if (stage === "books") {
  const day = (shift) => new Date(Date.parse(`${TODAY}T00:00:00Z`) - shift * 86_400_000).toISOString().slice(0, 10);
  const line = (name, unit, quantity, price) => ({ name, code: "0901210000", productType: "good", unit, quantity, price, cost: Number((quantity * price).toFixed(2)), vat18: Number((quantity * price).toFixed(2)) });
  const bill = (no, shift, name, voen, items) => ({ portalId: `film-${no}`, direction: "inbox", serialNumber: `MT${day(shift).slice(2).replaceAll("-", "")}0000${no}`, kind: "defaultInvoice", docType: "current", status: "approved", issuedAt: `${day(shift)}T10:15:00`, sender: { voen, name }, receiver: { voen: OWN_VOEN, name: "NÜMUNƏ TİCARƏT MMC" }, items });
  await api("POST", "/api/finance/e-qaime/import", { own: { voen: OWN_VOEN, name: "NÜMUNƏ TİCARƏT MMC" }, invoices: [
    // One line is called and counted otherwise than here: the program asks about it once.
    bill("41", 1, "KOFE İDXAL MMC", "1402233441", [line("Qəhvə dənəli 1 kq", "ədəd", 40, 14.2), line("Üyüdülmüş qəhvə 250 qr, qutu", "qutu", 5, 49.2)]),
    bill("38", 3, "ÇAY EVİ MMC", "1604455661", [line("Qara çay 100 q", "ədəd", 200, 1.65)]),
  ] });
}
// ── The bank's own file for the film about the statement: this month's lines the books do not have yet ──
const FILES = process.env.FILM_FILES_DIR || "video/.tmp-guides/files";
mkdirSync(FILES, { recursive: true });
if (stage === "books") {
  const { journal } = { journal: await api("GET", `${A}/money/bank`) };
  const before = Number(journal.places?.find((one) => one.id === banks.bank)?.balance ?? journal.accounts?.find((one) => one.id === banks.bank)?.balance ?? 0);
  const plain = (value) => value.toFixed(2).replace(".", ","), slash = (iso) => iso.split("-").reverse().join("."), day = (shift) => new Date(Date.parse(`${TODAY}T00:00:00Z`) - shift * 86_400_000).toISOString().slice(0, 10);
  const rows = [[day(5), 1291.51, 0, "Dəniz Otel MMC", "1907788991", "Müqavilə 5/26 üzrə, qəhvə"], [day(4), 0, 1250, "Kofe İdxal MMC", "1402233441", "Müqavilə 12 üzrə ödəniş"], [day(3), 0, 4.5, "Nümunə Bank ASC", "", "Köçürmə haqqı"], [day(2), 806.36, 0, "Sahil Kafe MMC", "1705566771", "Müqavilə 31, qalıq borc"]];
  const text = [["Hesab", "AZ95NUMN38060019447300934417"], ["Əvvəlki qalıq", plain(before)], ["Tarix", "Mədaxil", "Məxaric", "Qarşı tərəf", "VÖEN", "Təyinat"], ...rows.map(([on, came, went, who, voen, about]) => [slash(on), came ? plain(came) : "", went ? plain(went) : "", who, voen, about]), ["Son qalıq", plain(rows.reduce((sum, [, came, went]) => sum + came - went, before))]].map((row) => row.join(";")).join("\r\n");
  writeFileSync(join(FILES, "bank-cixarisi.csv"), `\uFEFF${text}\r\n`);
}
// ── The previous program's figures of the last month. The cash is typed in the film; the computers of that month are not kept here, so the debt and its VAT differ. ──
if (stage === "books") {
  const place = { legalEntityId, month: monthOf(1) }, { compare } = await api("GET", `${A}/month/compare?organization=${legalEntityId}&month=${place.month}`);
  const more = { "531.01": -1180, "241.03": 180 };
  const rows = compare.rows.filter((row) => row.account !== "221.01" && Object.values(row.here).some((sum) => Number(sum) !== 0))
    .map(({ account, here }) => ({ account, line: "said", opening: null, debit: null, credit: null, closing: (Number(here.closing) + (more[account] ?? 0)).toFixed(2) }));
  await api("PUT", `${A}/month/compare`, { ...place, rows });
}
console.log(JSON.stringify({ stage, legalEntityId, today: TODAY, began: BEGAN }));
