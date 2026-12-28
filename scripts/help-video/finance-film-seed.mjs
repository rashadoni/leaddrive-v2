#!/usr/bin/env node
/**
 * The made-up company of the «Maliyyə» films: «Nümunə Reklam» MMC, a small design and advertising firm in Baku.
 *
 *   FILM_SEED_PASSWORD=<password> node scripts/help-video/finance-film-seed.mjs <http://localhost:port>
 *
 * Half a year of its money stands behind the day of the films: paid invoices, rent, salaries and a bank statement whose every
 * movement is answered. On that day two customers are late, a supplier's bill is late too, a payment waits for the
 * director's consent, and the statement of the last week is not uploaded yet: the films do it.
 *
 * Only the company and its people are written to the database. Everything else goes through the application's own API, the
 * way the screens do it, so the films show what the program made. The files a film uploads are written to
 * FILM_FILES_DIR (video/.tmp-guides/files): the statement and a supplier's bill as a PDF; what «Da Vinci» reads in that
 * bill is FILM_DIR/bill.json (events-surveys-film-net.cjs answers with it). Local stands only.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { chromium } from "playwright";
import { makeScriptPrisma } from "../_rls.mjs";

const [base = ""] = process.argv.slice(2);
const password = process.env.FILM_SEED_PASSWORD || "";
if (!/^http:\/\/localhost:\d+$/.test(base)) throw new Error("the stand's address: http://localhost:<port>");
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "")) throw new Error("DATABASE_URL must be a local database");
if (password.length < 10) throw new Error("FILM_SEED_PASSWORD: ten characters or more");
if (!process.env.FILM_DIR) throw new Error("FILM_DIR: where the stand looks for the bill it «reads»");
const FILES = process.env.FILM_FILES_DIR || "video/.tmp-guides/files";

const bcrypt = createRequire(import.meta.url)("bcryptjs");
const db = await makeScriptPrisma();
const ORG = "finance-film", SLUG = "numune-reklam", OWN = "Nümunə Reklam MMC", OWN_VOEN = "1700987651";
const DIRECTOR = ["finance-film-director", "admin", "kamran@numune.example", "Kamran Əliyev"];
const ACCOUNTANT = ["finance-film-accountant", "manager", "aynur@numune.example", "Aynur Həsənova"];

/** The day of the films in Baku, and days around it. */
const TODAY = new Date(Date.now() + 4 * 3600_000).toISOString().slice(0, 10);
if (Number(TODAY.slice(8)) < 26) throw new Error("the films need the 26th of a month or later: the bank has told the month up to the 18th, and the last week is theirs");
const day = (shift, from = TODAY) => new Date(Date.parse(`${from}T00:00:00Z`) + shift * 86_400_000).toISOString().slice(0, 10);
/** A day of the month `back` months ago. */
const inMonth = (back, date) => { const at = new Date(`${TODAY.slice(0, 7)}-01T00:00:00Z`); at.setUTCMonth(at.getUTCMonth() - back); return `${at.toISOString().slice(0, 8)}${String(date).padStart(2, "0")}`; };
const MONTHS = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avqust", "sentyabr", "oktyabr", "noyabr", "dekabr"];
const monthName = (iso) => MONTHS[Number(iso.slice(5, 7)) - 1];
const cents = (value) => Math.round(value * 100) / 100;
/** An account number whose check digits are right: the program refuses one whose are not. */
const iban = (bank, rest) => {
  const digits = `${bank}${rest}AZ00`.replace(/[A-Z]/g, (letter) => String(letter.charCodeAt(0) - 55));
  const left = [...digits].reduce((sum, digit) => (sum * 10 + Number(digit)) % 97, 0);
  return `AZ${String(98 - left).padStart(2, "0")}${bank}${rest}`;
};
const OUR_ACCOUNT = iban("NMBA", "38010001944000004821");

async function company() {
  if (await db.organization.findUnique({ where: { id: ORG }, select: { id: true } })) throw new Error("the company is already there: give the stand an empty database");
  // The events of a fund take their ids from the database, as the migrations made their tables: the schema's own default is the client's.
  await db.$executeRawUnsafe("CREATE EXTENSION IF NOT EXISTS pgcrypto");
  for (const table of ["fund_balance_projections", "domain_events", "event_aggregate_heads", "event_outbox"]) await db.$executeRawUnsafe(`ALTER TABLE "${table}" ALTER COLUMN "id" SET DEFAULT public.gen_random_uuid()`);
  const modules = Object.fromEntries(["crm", "sales", "finance", "settings"].map((one) => [one, true]));
  await db.organization.create({ data: {
    id: ORG, name: OWN, slug: SLUG, plan: "enterprise", maxUsers: 50, features: Object.keys(modules), modules,
    settings: { language: "az", timezone: "Asia/Baku", invoice: {
      companyName: OWN, companyVoen: OWN_VOEN, companyAddress: "Bakı, Nizami küç. 100", companyPhone: "+994 12 555 10 10", companyEmail: "hesab@numune.example", bankName: "Nümunə Bank ASC", bankAccount: OUR_ACCOUNT,
      signerName: DIRECTOR[3], signerTitle: "Direktor", defaultCurrency: "AZN", defaultTaxRate: 0.18, defaultPaymentTerms: "net15",
    } },
  } });
  const passwordHash = await bcrypt.hash(password, 6);
  for (const [id, role, email, name] of [DIRECTOR, ACCOUNTANT]) await db.user.create({ data: { id, organizationId: ORG, name, role, email, passwordHash, preferredLanguage: "az" } });
}

const jars = new Map();
let jar = new Map();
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
async function as([, , email]) {
  if (jars.has(email)) { jar = jars.get(email); return; }
  jar = new Map();
  const { csrfToken } = await (await send("/api/auth/csrf")).json();
  const response = await send("/api/auth/callback/credentials", { method: "POST", form: { csrfToken, email, password, organizationSlug: SLUG, redirect: "false", json: "true" } });
  if (response.status >= 400) throw new Error(`sign-in ${response.status}`);
  jars.set(email, jar);
}

// ── Who the company works with ───────────────────────────────────────────────
const CUSTOMERS = [["Sahil Kafe MMC", "1701100021", "sahil"], ["Xəzər Otel MMC", "1701100031", "xezer"], ["Bərəkət Market MMC", "1701100041", "bereket"], ["Nərgiz Studiyası MMC", "1701100051", "nergiz"], ["Ağ Gəmi Restoranı MMC", "1701100061", "aggemi"]];
const SUPPLIERS = [["Rəngli Çap MMC", "1702200021", "rengli"], ["Mərkəz Plaza MMC", "1702200031", "plaza"], ["Sürətli Şəbəkə MMC", "1702200041", "sebeke"], ["Texno Anbar MMC", "1702200051", "texno"], ["Bulaq Su MMC", "1702200061", "bulaq"]];
const PRODUCTS = [["Loqo dizaynı", 600], ["Kataloq dizaynı", 900], ["Sosial şəbəkə idarəsi, 1 ay", 1000], ["Reklam lövhəsi", 1500], ["Vizit kart, 500 ədəd", 150], ["Fotosessiya", 400]];

const ids = {};
async function parties() {
  for (const [index, [name, voen, box]] of [...CUSTOMERS, ...SUPPLIERS].entries()) {
    const made = await api("POST", "/api/v1/companies", { name, voen, email: `${box}@numune.example`, phone: `+994 50 555 01 ${String(20 + index)}`, city: "Bakı" });
    ids[name] = (made.company ?? made).id;
  }
  for (const [index, [name, voen]] of SUPPLIERS.entries())
    await api("PUT", `/api/finance/pay/requisites/${ids[name]}`, { voen, bankName: "Nümunə Bank ASC", bankCode: "505999", bankSwift: "NMBAAZ22", bankAccount: iban("NMBA", `3801000194400000770${index}`) });
  for (const [name, price] of PRODUCTS) await api("POST", "/api/v1/products", { name, price, currency: "AZN", unit: "ədəd" });
}

// ── Half a year of money ─────────────────────────────────────────────────────
/** What the bank saw: { on, in | out, who, voen, about }. */
const bank = [];
async function invoice(name, title, net, issueDate, dueDate, paidOn = null) {
  const made = await api("POST", "/api/v1/invoices", {
    title, companyId: ids[name], recipientName: name, recipientEmail: `${CUSTOMERS.find((one) => one[0] === name)[2]}@numune.example`, currency: "AZN", taxRate: 0.18, includeVat: true, status: "sent", issueDate, dueDate, paymentTerms: "custom", documentLanguage: "az",
    items: [{ name: title, quantity: 1, unitPrice: net, sortOrder: 0 }],
  });
  const row = made.invoice ?? made, total = cents(net * 1.18);
  if (paidOn) {
    await api("POST", `/api/v1/invoices/${row.id}/payments`, { amount: total, currency: "AZN", paymentMethod: "bank_transfer", paymentDate: paidOn });
    bank.push({ on: paidOn, in: total, who: name, voen: CUSTOMERS.find((one) => one[0] === name)[1], about: `${row.invoiceNumber} üzrə ödəniş` });
  }
  return { number: row.invoiceNumber, total };
}
async function bill(name, title, amount, { number = null, issued, due = null, category, monthly = false, paidOn = null, place }) {
  const { key } = await api("POST", "/api/finance/pay", { vendorId: ids[name], vendorName: name, title, amount, currency: "AZN", number, issueDate: issued, dueDate: due, category, ...(monthly ? { monthly } : {}), evenIfSimilar: true });
  if (paidOn) {
    await api("POST", `/api/finance/pay/${key}/payments`, { amount, place, date: paidOn });
    if (place !== "cash") bank.push({ on: paidOn, out: amount, who: name, voen: SUPPLIERS.find((one) => one[0] === name)[1], about: number ? `${number} hesabı üzrə` : title });
  }
  return key;
}

// The firm earns a little more than it spends: a film with a minus on the account frightens instead of teaching.
const EARNED = [["Xəzər Otel MMC", "Sosial şəbəkə idarəsi və reklam", 2600], ["Ağ Gəmi Restoranı MMC", "Menyu və kataloq dizaynı", 4200], ["Sahil Kafe MMC", "Fasad və reklam lövhəsi", 3300], ["Bərəkət Market MMC", "Aksiya materialları", 3800], ["Nərgiz Studiyası MMC", "Loqo və firma üslubu", 2400], ["Xəzər Otel MMC", "Fotosessiya və bukletlər", 5100]];
const PRINTED = [590, 885, 708, 1180, 944, 649];

function statement(file, rows, opening) {
  const plain = (value) => value.toFixed(2).replace(".", ",");
  const slash = (iso) => iso.split("-").reverse().join(".");
  const sorted = [...rows].sort((a, b) => a.on.localeCompare(b.on));
  const closing = cents(sorted.reduce((sum, one) => sum + (one.in ?? 0) - (one.out ?? 0), opening));
  const text = [
    ["Hesab", OUR_ACCOUNT], ["Əvvəlki qalıq", plain(opening)], ["Tarix", "Mədaxil", "Məxaric", "Qarşı tərəf", "VÖEN", "Təyinat"],
    ...sorted.map((one) => [slash(one.on), one.in ? plain(one.in) : "", one.out ? plain(one.out) : "", one.who ?? "", one.voen ?? "", one.about]),
    ["Son qalıq", plain(closing)],
  ].map((row) => row.map((cell) => (/[;"]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell)).join(";")).join("\r\n");
  writeFileSync(join(FILES, file), `\uFEFF${text}\r\n`);
  return { bytes: `\uFEFF${text}\r\n`, closing };
}

async function money() {
  const account = await api("POST", "/api/finance/bank-accounts", { accountName: "Əsas hesab", bankName: "Nümunə Bank ASC", accountNumber: OUR_ACCOUNT, bankCode: "505999", swiftCode: "NMBAAZ22", currency: "AZN", isDefault: true });
  const place = account.id;
  for (let back = 5; back >= 0; back -= 1) {
    const month = 5 - back;
    // The last month is told up to the day the last statement ends.
    const both = [EARNED[month], EARNED[(month + 3) % EARNED.length]];
    for (const [index, [name, title, net]] of both.entries()) await invoice(name, title, net + month * 60, inMonth(back, 2 + index), inMonth(back, 17 + index), inMonth(back, 12 + index * 4));
    await bill("Mərkəz Plaza MMC", `Ofis kirayəsi, ${monthName(inMonth(back, 1))}`, 1770, { issued: inMonth(back, 1), due: inMonth(back, 5), category: "Kirayə", paidOn: inMonth(back, 3), place });
    await bill("Sürətli Şəbəkə MMC", `İnternet, ${monthName(inMonth(back, 1))}`, 118, { issued: inMonth(back, 1), due: inMonth(back, 12), category: "Rabitə", paidOn: inMonth(back, 10), place });
    await bill("Rəngli Çap MMC", "Kataloq və buklet çapı", PRINTED[month], { number: `RÇ-08${40 + month * 9}`, issued: inMonth(back, 9), due: inMonth(back, 20), category: "Çap", paidOn: inMonth(back, 18), place });
    bank.push({ on: inMonth(back, 5), out: 4200, about: `Əmək haqqı, ${monthName(inMonth(back, 1))}`, says: "salary" }, { on: inMonth(back, 15), out: 620, about: `Vergi ödənişi, ${monthName(inMonth(back, 1))}`, says: "tax" });
    // The director sees in the card what this supplier was paid before.
    if (back === 2) await bill("Texno Anbar MMC", "Monitor, 2 ədəd", 1180, { number: "TA-204", issued: inMonth(back, 6), due: inMonth(back, 16), category: "Avadanlıq", paidOn: inMonth(back, 14), place });
    if (back > 0) bank.push({ on: inMonth(back, 28), out: 12.4, about: `Bank xidmət haqqı, ${monthName(inMonth(back, 1))}`, says: "fee" });
  }

  const past = statement("cixaris-evvelki.csv", bank, 11_480);
  const form = new FormData();
  form.set("bankAccountId", place);
  form.set("file", new File([past.bytes], "cixaris-evvelki.csv", { type: "text/csv" }));
  const read = await api("POST", "/api/finance/bank/statements", null, form);
  if (read.kind !== "imported") throw new Error(`the bank's table was not recognized: ${JSON.stringify(read).slice(0, 300)}`);
  const lines = (await api("GET", "/api/finance/bank")).lines;
  const sure = lines.filter((line) => line.sure).map((line) => line.id);
  if (sure.length > 0) await api("POST", "/api/finance/bank/lines/sure", { lineIds: sure });
  for (const line of lines.filter((one) => !one.sure)) {
    const row = bank.find((one) => one.says && one.about === line.purpose);
    if (row) await api("POST", `/api/finance/bank/lines/${line.id}`, { kind: "other", category: row.says });
    else if (line.suggestions[0]) await api("POST", `/api/finance/bank/lines/${line.id}`, { kind: line.suggestions[0].kind, id: line.suggestions[0].id });
    else throw new Error(`nobody knows what «${line.purpose}» is`);
  }

  // ── The day of the films ──
  bank.length = 0;
  const sign = await invoice("Sahil Kafe MMC", "Reklam lövhəsi", 1000, day(-35), day(-20));
  const menu = await invoice("Sahil Kafe MMC", "Menyu çapı", 250, day(-5), day(10));
  await invoice("Xəzər Otel MMC", "Sosial şəbəkə idarəsi və fotosessiya", 2500, day(-21), day(-6));
  const market = await invoice("Bərəkət Market MMC", "Bayram aksiyası üçün materiallar", 850, day(-11), day(4));
  await invoice("Nərgiz Studiyası MMC", "Vizit kartlar", 300, day(-10), day(5));
  await invoice("Ağ Gəmi Restoranı MMC", "Yeni menyu dizaynı", 1500, day(-7), day(8));

  await bill("Rəngli Çap MMC", "Kataloq çapı, ikinci hissə", 1416, { number: "RÇ-0912", issued: day(-16), due: day(-2), category: "Çap" });
  await bill("Rəngli Çap MMC", "Bayram kartları", 708, { number: "RÇ-0898", issued: day(-14), due: day(-1), category: "Çap", paidOn: day(-7), place });
  await bill("Mərkəz Plaza MMC", "Ofis kirayəsi", 1770, { issued: day(-1), due: day(6), category: "Kirayə", monthly: true });
  await bill("Sürətli Şəbəkə MMC", "İnternet", 118, { issued: day(-1), due: day(3), category: "Rabitə", monthly: true });
  await bill("Bulaq Su MMC", "Ofis üçün su", 64, { number: "BS-771", issued: day(-5), due: day(2), category: "Ofis", paidOn: day(-3), place: "cash" });
  await api("PUT", "/api/finance/pay/rule", { from: 5000 });
  await as(ACCOUNTANT);
  await bill("Texno Anbar MMC", "Rəngli printer, 2 ədəd", 5900, { number: "TA-318", issued: day(-3), due: day(5), category: "Avadanlıq" });
  await as(DIRECTOR);

  await api("PUT", "/api/finance/bank/cash", { amount: 640, currency: "AZN" });
  // What of it is not the firm's own: the tax comes together in time, the salaries do not.
  for (const [name, kind, goal, due, percent, sum] of [["Vergilər", "tax", 900, 18, 5, 700], ["Maaş", "salary", 4200, 8, 20, 2600]]) {
    const { id } = await api("POST", "/api/finance/envelopes", { name, kind, goal, dueOn: day(due), repeats: true, currency: "AZN", how: "share", percent, monthly: null, requestKey: randomUUID() });
    await api("POST", `/api/finance/envelopes/${id}/move`, { direction: "in", amount: sum, requestKey: randomUUID() });
  }
  await api("POST", "/api/v1/recurring-invoices", { title: "Sosial şəbəkə idarəsi", companyId: ids["Xəzər Otel MMC"], frequency: "monthly", intervalCount: 1, startDate: inMonth(-1, 1), currency: "AZN", taxRate: 0.18, includeVat: true, paymentTerms: "net15", recipientEmail: "xezer@numune.example", items: [{ name: "Sosial şəbəkə idarəsi, 1 ay", quantity: 1, unitPrice: 1000 }] });

  // The week the bank has seen and the program has not: two it finds itself, four it asks about.
  const voen = (name) => [...CUSTOMERS, ...SUPPLIERS].find((one) => one[0] === name)[1];
  statement("cixaris-son-hefte.csv", [
    { on: day(-7), in: market.total, who: "Bərəkət Market MMC", voen: voen("Bərəkət Market MMC"), about: `${market.number} üzrə ödəniş` },
    { on: day(-7), out: 708, who: "Rəngli Çap MMC", voen: voen("Rəngli Çap MMC"), about: "RÇ-0898 hesabı üzrə" },
    { on: day(-6), in: 354, who: "Nərgiz Studiyası MMC", about: "Xidmət haqqı" },
    { on: day(-5), out: 12.4, about: `Bank xidmət haqqı, ${monthName(TODAY)}` },
    { on: day(-4), out: 86, who: "Yol Petrol MMC", about: "Yanacaq, kart 4821" },
    { on: day(-3), in: 1000, who: "Ağ Gəmi Restoranı MMC", about: "Ödəniş, birinci hissə" },
  ], past.closing);
  // For the film about one transfer for several invoices alone: two of them paid at once, and some money over.
  statement("cixaris-bir-kocurme.csv", [
    { on: day(-2), in: cents(sign.total + menu.total + 325), who: "Sahil Kafe MMC", voen: voen("Sahil Kafe MMC"), about: `${sign.number} və ${menu.number} üzrə ödəniş` },
  ], past.closing);
}

/** A supplier's bill as it comes by mail, and what is read in it. */
async function paper() {
  const text = (iso) => `${Number(iso.slice(8))} ${monthName(iso)} ${iso.slice(0, 4)}`;
  const read = { vendorName: "Rəngli Çap MMC", vendorVoen: "1702200021", billNumber: "RÇ-0931", issueDate: day(-1), dueDate: day(9), totalAmount: "1062.00", vatAmount: "162.00", currency: "AZN", title: "Yeni il kataloqu, 300 ədəd" };
  mkdirSync(process.env.FILM_DIR, { recursive: true });
  writeFileSync(join(process.env.FILM_DIR, "bill.json"), JSON.stringify(read));
  const browser = await chromium.launch({ headless: true, ...(process.env.GUIDE_CHROMIUM_PATH ? { executablePath: process.env.GUIDE_CHROMIUM_PATH } : {}) });
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>
    body{font:15px/1.5 "DejaVu Sans",Arial,sans-serif;color:#1c1815;margin:0;padding:26px 30px} h1{font-size:25px;margin:26px 0 4px} table{width:100%;border-collapse:collapse;margin:26px 0} td,th{padding:10px 8px;border-bottom:1px solid #cfc8c2;text-align:left} td:nth-child(n+2),th:nth-child(n+2){text-align:right}
    .top{display:flex;justify-content:space-between;border-bottom:3px solid #c8460b;padding-bottom:14px} .top b{font-size:19px} .sum{font-size:20px;font-weight:700} small{color:#6b625b}</style>
    <div class="top"><div><b>Rəngli Çap MMC</b><br><small>VÖEN 1702200021 · Bakı, Sənaye küç. 7</small></div><div style="text-align:right"><small>Nümunə Bank ASC</small><br><small>+994 50 555 01 25</small></div></div>
    <h1>Hesab-faktura № ${read.billNumber}</h1><div>${text(read.issueDate)}</div>
    <p>Alıcı: <b>${OWN}</b>, VÖEN ${OWN_VOEN}</p>
    <table><tr><th>Ad</th><th>Say</th><th>Qiymət</th><th>Məbləğ</th></tr><tr><td>Yeni il kataloqu</td><td>300</td><td>3,00</td><td>900,00</td></tr><tr><td>ƏDV 18%</td><td></td><td></td><td>162,00</td></tr><tr class="sum"><td>Yekun</td><td></td><td></td><td>1 062,00 AZN</td></tr></table>
    <p>Ödəniş müddəti: ${text(read.dueDate)}</p><p style="margin-top:60px">Direktor ______________________</p>`);
  await page.pdf({ path: join(FILES, "hesab-RC-0931.pdf"), format: "A4", printBackground: true });
  // The firm's own logo, uploaded in the film of the settings.
  await page.setContent(`<body style="margin:0;background:transparent"><svg id="logo" width="420" height="140" viewBox="0 0 420 140" xmlns="http://www.w3.org/2000/svg"><rect x="8" y="14" width="112" height="112" rx="30" fill="#0e6a40"/><path d="M40 96V46l48 50V46" fill="none" stroke="#fff" stroke-width="13" stroke-linecap="round" stroke-linejoin="round"/><text x="142" y="68" font-family="Arial" font-weight="700" font-size="46" fill="#123d29">Nümunə</text><text x="142" y="112" font-family="Arial" font-size="38" fill="#0e6a40">Reklam</text></svg></body>`);
  await page.locator("#logo").screenshot({ path: join(FILES, "loqo.png"), omitBackground: true });
  await browser.close();
}

mkdirSync(FILES, { recursive: true });
await company();
await as(DIRECTOR);
await parties();
await money();
await paper();
const left = await api("GET", "/api/finance/bank");
if (left.lines.length > 0) throw new Error(`${left.lines.length} movements of the past are not answered`);
if (!(left.accounts[0]?.amount > 9_500)) throw new Error(`${left.accounts[0]?.amount} on the account: the films need enough to pay everything`);
await db.$disconnect();
console.log(JSON.stringify({ organization: SLUG, today: TODAY, files: FILES }));
