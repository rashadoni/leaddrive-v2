#!/usr/bin/env node
/**
 * What four more films of «Maliyyə» need beyond the advertising firm of finance-film-seed.mjs, on the same stand:
 *
 *   FILM_SEED_PASSWORD=<password> node scripts/help-video/finance-more-film-seed.mjs <http://localhost:port> eqaime|eqsend|whatsapp|funds|monthly|reconcile|later|answers|autoday|autostop
 *
 *   eqaime   — half a year of electronic invoices as the Chrome extension would have read them, and what the tax registry
 *              said of four companies (nothing outside is asked on the stand).
 *   eqsend   — the same, and the sending switched on: every sale before the day of the film has its e-qaimə, three do not.
 *   whatsapp — two WhatsApp numbers of the company, before anybody has switched the reminders on.
 *   funds    — the tax envelope is a month old, so the tax the bank has sent since is asked about, and the late bill for the
 *              catalogue was saved for.
 *   monthly  — a customer whose invoice has written itself for half a year, the last one late; one that sends itself; one stopped.
 *   reconcile — the last week's statement is in the program: a payment of «Ağ Gəmi» stands in it on no invoice.
 *   answers  — a day after the acts of reconciliation went: two customers agree, one is silent, «Ağ Gəmi» says its payment is
 *              not there. The film runs it itself, between two scenes.
 *   autoday  — a day the tax portal was read by itself every quarter of an hour, two invoices came in it. autostop — the same day,
 *              the portal closed the sign-in at noon. The film runs both itself.
 *   later    — a month after they were: Meta has approved the texts, reminders have gone, one customer has answered. The film
 *              runs it itself, between two scenes (video/scenarios/finance.mjs).
 *
 * Invoices and payments go through the application's own API. Only what comes from outside — Meta's callbacks, the registry's
 * answer, the numbers — is written as rows. Local stands only.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeScriptPrisma } from "../_rls.mjs";

const [base = "", part = ""] = process.argv.slice(2);
const password = process.env.FILM_SEED_PASSWORD || "";
if (!/^http:\/\/localhost:\d+$/.test(base)) throw new Error("the stand's address: http://localhost:<port>");
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "")) throw new Error("DATABASE_URL must be a local database");
if (!process.env.FILM_DIR) throw new Error("FILM_DIR: where the stand keeps the texts «Meta» holds");
const SLUG = "numune-reklam", EMAIL = "kamran@numune.example", OWN = { voen: "1700987651", name: "Nümunə Reklam MMC" };
const TODAY = new Date(Date.now() + 4 * 3600_000).toISOString().slice(0, 10);
const day = (shift, from = TODAY) => new Date(Date.parse(`${from}T00:00:00Z`) + shift * 86_400_000).toISOString().slice(0, 10);
const inMonth = (back, date) => { const at = new Date(`${TODAY.slice(0, 7)}-01T00:00:00Z`); at.setUTCMonth(at.getUTCMonth() - back); return `${at.toISOString().slice(0, 8)}${String(date).padStart(2, "0")}`; };
/** An hour of a day in Baku. */
const at = (date, time) => new Date(`${date}T${time}:00+04:00`);

const jar = new Map();
async function send(path, { method = "GET", body, form } = {}) {
  const response = await fetch(base + path, {
    method, redirect: "manual", body: body ? JSON.stringify(body) : form ? new URLSearchParams(form) : undefined,
    headers: { origin: base, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), ...(body ? { "content-type": "application/json", "idempotency-key": randomUUID() } : {}), ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
  });
  for (const line of response.headers.getSetCookie()) { const [pair] = line.split(";"); const cut = pair.indexOf("="); jar.set(pair.slice(0, cut), pair.slice(cut + 1)); }
  return response;
}
async function api(method, path, body) {
  for (let attempt = 1; ; attempt += 1) {
    const response = await send(path, { method, body });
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

const db = await makeScriptPrisma();
const org = await db.organization.findFirstOrThrow({ where: { slug: SLUG }, select: { id: true, modules: true, features: true } });
const companies = await db.company.findMany({ where: { organizationId: org.id }, select: { id: true, name: true, voen: true, phone: true, email: true } });
const company = (name) => { const found = companies.find((one) => one.name.startsWith(name)); if (!found) throw new Error(`no ${name} in the example`); return found; };

// ── Electronic invoices ──────────────────────────────────────────────────────
async function eqaime() {
  await signIn();
  let serial = 10_100;
  const party = (name) => ({ voen: company(name).voen, name: company(name).name });
  /** A line: what, the unit, how many, the price before VAT. */
  const made = (direction, name, on, status, lines) => {
    serial += 7;
    return {
      portalId: `film-${serial}`, direction, serialNumber: `MT2612${String(serial).padStart(8, "0")}`, kind: "defaultInvoice", status, issuedAt: `${on}T11:20:00`,
      sender: direction === "inbox" ? party(name) : OWN, receiver: direction === "inbox" ? OWN : party(name),
      items: lines.map(([what, unit, quantity, price]) => ({ name: what, productType: unit === "xidmət" || unit === "ay" ? "service" : "good", unit, quantity, price, cost: quantity * price, vat18: quantity * price })),
    };
  };
  const PAPER = "Parlaq kağız A4, 170 q";
  const past = [5, 4, 3, 2, 1].flatMap((back, index) => [
    made("inbox", "Mərkəz Plaza", inMonth(back, 2), "approved", [["Ofis icarəsi", "ay", 1, 1500]]),
    made("inbox", "Rəngli Çap", inMonth(back, 9), "approved", [[PAPER, "paçka", 24 + index * 2, 12.8], ["Kataloq çapı", "ədəd", 300, 2.4 + index * 0.1]]),
    made("outbox", "Xəzər Otel", inMonth(back, 6), "approved", [["Sosial şəbəkə idarəsi", "ay", 1, 1000]]),
    made("outbox", "Bərəkət Market", inMonth(back, 14), "approved", [["Aksiya materialları", "ədəd", 200 + index * 40, 9.5]]),
  ]);
  const now = [
    made("inbox", "Rəngli Çap", day(-6), "onApproval", [["Vitrin çapı", "m²", 34, 25]]),
    made("inbox", "Sürətli Şəbəkə", day(-1), "onApproval", [["Yeni xəttin çəkilişi", "xidmət", 1, 420]]),
    // The very printers somebody has already written by hand (finance-film-seed.mjs, TA-318).
    made("inbox", "Texno Anbar", day(-3), "approved", [["Rəngli printer", "ədəd", 2, 2500]]),
    made("inbox", "Rəngli Çap", day(-9), "approved", [[PAPER, "paçka", 40, 14.5]]),
    made("outbox", "Nərgiz Studiyası", day(-10), "rejected", [["Vizit kartlar", "ədəd", 1000, 0.3]]),
    made("outbox", "Sahil Kafe", day(-5), "onApproval", [["Menyu çapı", "ədəd", 100, 2.5]]),
    made("outbox", "Bərəkət Market", day(-11), "approved", [["Bayram aksiyası üçün materiallar", "ədəd", 100, 8.5]]),
  ];
  const all = [...past, ...now];
  for (let from = 0; from < all.length; from += 20) await api("POST", "/api/finance/e-qaime/import", { own: OWN, invoices: all.slice(from, from + 20) });

  const said = (name, over = {}) => {
    const { voen } = company(name);
    return { organizationId: org.id, voen, questions: Object.keys(over).length, checkedAt: at(day(-2), "12:10"), facts: { voen, card: { active: true, vatPayer: true, director: "Elçin Məmmədov" }, risky: { listed: false, since: null }, changes: [], debt: { amount: 0, asOf: day(-3) }, ...over } };
  };
  await db.counterpartyTaxCheck.createMany({ data: [said("Rəngli Çap", { debt: { amount: 1840, asOf: day(-3) } }), said("Mərkəz Plaza"), said("Xəzər Otel"), said("Bərəkət Market", { changes: [{ field: "director", date: day(-70) }] })] });
  const board = await api("GET", "/api/finance/e-qaime");
  console.log(JSON.stringify({ eqaime: all.length, groups: board.groups?.map((group) => [group.id, group.count ?? group.rows?.length]) }));
}

/** Every quarter of an hour since nine, up to `until`; what came is as if the extension had brought it then. */
async function readDay(until) {
  await db.eQaimeReading.deleteMany({ where: { organizationId: org.id } });
  const { id: userId } = await db.user.findFirstOrThrow({ where: { organizationId: org.id, email: EMAIL }, select: { id: true } });
  const came = ["10:19", "11:49"].map((time) => at(TODAY, time).getTime());
  const rows = [];
  for (let started = at(TODAY, "09:04").getTime(); started <= until; started += 15 * 60_000) rows.push({ organizationId: org.id, ownVoen: OWN.voen, userId, byItself: true, outcome: "done", fresh: came.includes(started) ? 1 : 0, startedAt: new Date(started), endedAt: new Date(started + 40_000) });
  await db.eQaimeReading.createMany({ data: rows });
}
async function autoday() {
  await signIn();
  // What the first scenes of the film brought is yesterday's now.
  await db.eQaimeInvoice.updateMany({ where: { organizationId: org.id }, data: { createdAt: at(day(-1), "10:00") } });
  const news = [["Rəngli Çap", "Afişa çapı", 60, 7.5, "10:19"], ["Sürətli Şəbəkə", "Kabel, metr", 120, 1.6, "11:49"]];
  await api("POST", "/api/finance/e-qaime/import", { own: OWN, invoices: news.map(([name, what, quantity, price, time], index) => ({
    portalId: `film-auto-${index}`, direction: "inbox", serialNumber: `MT26120004${7100 + index * 13}`, kind: "defaultInvoice", status: "onApproval", issuedAt: `${TODAY}T${time}:00`,
    sender: { voen: company(name).voen, name: company(name).name }, receiver: OWN, items: [{ name: what, productType: "good", unit: "ədəd", quantity, price, cost: quantity * price, vat18: quantity * price }],
  })) });
  for (const [index, [, , , , time]] of news.entries()) await db.eQaimeInvoice.updateMany({ where: { organizationId: org.id, portalId: `film-auto-${index}` }, data: { createdAt: new Date(at(TODAY, time).getTime() + 20_000) } });
  await readDay(Date.now());
}
const autostop = () => readDay(at(TODAY, "12:20").getTime());

// ── An e-qaimə from an invoice ───────────────────────────────────────────────
/** The tax codes are the example's own: which one is right for a service is the accountant's to say. */
const CODES = { "Menyu və kataloq dizaynı": "9974101100", "Sosial şəbəkə idarəsi və reklam": "9973111100", "Aksiya materialları": "4911109000", "Fasad və reklam lövhəsi": "9405610000" };
async function eqsend() {
  await db.organization.update({ where: { id: org.id }, data: { features: [...new Set([...org.features, "e_qaime_send"])] } });
  await eqaime();
  const sales = await db.invoice.findMany({ where: { organizationId: org.id, issueDate: { gte: at(day(-65), "00:00"), lt: at(day(-36), "00:00") } }, include: { items: true, company: { select: { voen: true, name: true } } }, orderBy: { issueDate: "asc" } });
  const late = await db.invoice.findMany({ where: { organizationId: org.id, issueDate: { gte: at(day(-36), "00:00") }, status: "paid" }, include: { items: true, company: { select: { voen: true, name: true } } } });
  const signed = [...sales, ...late].filter((one) => one.company?.voen).map((one, index) => ({
    portalId: `film-sale-${index}`, direction: "outbox", serialNumber: `MT2612${String(20_300 + index * 11).padStart(8, "0")}`, kind: "defaultInvoice", status: "approved", issuedAt: `${one.issueDate.toISOString().slice(0, 10)}T15:10:00`,
    sender: OWN, receiver: one.company, items: one.items.map((item) => ({ name: item.name, code: CODES[item.name] ?? null, productType: "service", unit: "xidmət", quantity: 1, price: Number(item.total), cost: Number(item.total), vat18: Number(item.total) })),
  }));
  if (signed.length) await api("POST", "/api/finance/e-qaime/import", { own: OWN, invoices: signed });
  for (const [name, code] of [["Sosial şəbəkə idarəsi və fotosessiya", "9973111100"], ["Reklam lövhəsi", "9405610000"]]) await api("PUT", "/api/finance/e-qaime/send/code", { name, code });
  const list = await api("GET", "/api/finance/e-qaime/send");
  console.log(JSON.stringify({ signed: signed.length, toSend: list.rows.map((row) => [row.customer.name, row.what, row.total, row.gaps.map((gap) => gap.kind).join()]) }));
}

// ── WhatsApp ─────────────────────────────────────────────────────────────────
const NUMBER = "film-wa-sales", TEXTS = join(process.env.FILM_DIR, "meta-texts.json");
async function whatsapp() {
  await db.organization.update({ where: { id: org.id }, data: { modules: { ...org.modules, omnichannel: true }, features: [...new Set([...org.features, "omnichannel"])] } });
  await db.channelConfig.createMany({ data: [[NUMBER, "Satış şöbəsi", "200000000000001", "+994 12 555 10 10"], ["film-wa-books", "Mühasibat", "200000000000002", "+994 50 555 10 11"]].map(([id, configName, phoneNumberId, displayPhoneNumber]) => ({
    id, organizationId: org.id, channelType: "whatsapp", configName, isActive: true, phoneNumberId, businessAccountId: "200000000000009", accessToken: "film", settings: { displayPhoneNumber, inboundPurpose: "conversations", replyMode: "agent" },
  })) });
  await db.user.updateMany({ where: { organizationId: org.id, email: EMAIL }, data: { phone: "+994505551012" } });
  const person = await db.contact.create({ data: { organizationId: org.id, companyId: company("Sahil Kafe").id, fullName: "Rəna Quliyeva", phone: company("Sahil Kafe").phone, email: "rena@numune.example" } });
  await db.invoice.updateMany({ where: { organizationId: org.id, companyId: company("Sahil Kafe").id }, data: { contactId: person.id } });
  mkdirSync(process.env.FILM_DIR, { recursive: true });
  writeFileSync(TEXTS, "[]");
}

/** A month after the switch. */
async function later() {
  await signIn();
  const texts = JSON.parse(readFileSync(TEXTS, "utf8"));
  if (texts.length !== 6) throw new Error(`Meta was handed ${texts.length} texts, not 6: the film did not switch the reminders on`);
  writeFileSync(TEXTS, JSON.stringify(texts.map((text) => ({ ...text, status: "APPROVED" }))));

  let sent = 0;
  const reminder = (invoice, planDay, over = {}) => {
    const on = at(day(planDay, invoice.due), "10:05"), read = new Date(on.getTime() + 26 * 60_000);
    return { organizationId: org.id, invoiceId: invoice.id, channel: "whatsapp", status: "read", planDay, dueOn: new Date(`${invoice.due}T00:00:00Z`), recipient: invoice.phone, waPhone: invoice.phone, waMessageId: `wamid.film.month.${++sent}`, category: "UTILITY", createdAt: on, deliveredAt: on, readAt: read, ...over };
  };
  async function invoice(name, title, net, due, paidOn = null) {
    const whom = company(name);
    const made = await api("POST", "/api/v1/invoices", {
      title, companyId: whom.id, recipientName: whom.name, recipientEmail: whom.email, currency: "AZN", taxRate: 0.18, includeVat: true, status: "sent", issueDate: day(-15, due), dueDate: due, paymentTerms: "custom", documentLanguage: "az",
      items: [{ name: title, quantity: 1, unitPrice: net, sortOrder: 0 }],
    });
    const row = made.invoice ?? made;
    if (paidOn) await api("POST", `/api/v1/invoices/${row.id}/payments`, { amount: Math.round(net * 118) / 100, currency: "AZN", paymentMethod: "bank_transfer", paymentDate: paidOn });
    return { id: row.id, due, phone: whom.phone };
  }
  const rows = [];
  // Reminded three days late, and seven of the nine paid within the next days.
  const NAMES = ["Xəzər Otel", "Bərəkət Market", "Ağ Gəmi", "Nərgiz Studiyası", "Sahil Kafe"], WHAT = [["Vizit kartlar", 180], ["Loqo dizaynı", 600], ["Reklam lövhəsi", 950], ["Fotosessiya", 400], ["Kataloq dizaynı", 720]];
  for (let index = 0; index < 9; index += 1) {
    const due = day(-27 + index * 2), quick = index !== 2 && index !== 6;
    const one = await invoice(NAMES[index % 5], WHAT[(index * 2) % 5][0], WHAT[(index * 2) % 5][1], due, day(quick ? 4 + (index % 2) : 8, due));
    rows.push(reminder(one, 3, index === 6 ? { status: "delivered", readAt: null } : {}));
  }
  const open = await db.invoice.findMany({ where: { organizationId: org.id, status: { in: ["sent", "viewed", "overdue", "partially_paid"] }, balanceDue: { gt: 0 } }, select: { id: true, title: true, invoiceNumber: true, dueDate: true, companyId: true, balanceDue: true } });
  const known = (title) => { const found = open.find((one) => one.title === title); if (!found) throw new Error(`no open invoice «${title}»`); return { ...found, due: found.dueDate.toISOString().slice(0, 10), phone: companies.find((one) => one.id === found.companyId).phone }; };
  const answered = known("Reklam lövhəsi"), silent = known("Sosial şəbəkə idarəsi və fotosessiya");
  const more = [await invoice("Ağ Gəmi", "Açılış üçün fotosessiya", 400, day(-9)), await invoice("Nərgiz Studiyası", "Loqo dizaynı", 600, day(-2))];
  await db.invoice.updateMany({ where: { id: { in: [...open.map((one) => one.id), ...more.map((one) => one.id)] } }, data: { reminderPlan: { on: true, days: [-4, 3, 14] } } });

  // The café's conversation: the reminder, and what they wrote this morning.
  const phone = answered.phone.replace(/\D/g, ""), wrote = at(TODAY, "10:24");
  const text = `Salam! ${OWN.name} xatırladır: ${answered.invoiceNumber} nömrəli hesab üzrə 1 180,00 AZN qalıb. Artıq ödəmisinizsə, bu mesajı nəzərə almayın.`;
  const chat = await db.socialConversation.create({ data: { organizationId: org.id, platform: "whatsapp", externalId: phone, channelConfigId: NUMBER, contactName: "Rəna Quliyeva", lastMessage: "Salam, üç günə köçürəcəyik, narahat olmayın", lastMessageAt: wrote } });
  const last = reminder(answered, 14, { repliedAt: wrote, conversationId: chat.id });
  rows.push(reminder(answered, 3, { conversationId: chat.id }), last, reminder(more[0], 3),
    // No WhatsApp on that number: the same reminder went by letter.
    reminder(silent, 3, { channel: "email", status: "sent", recipient: company("Xəzər Otel").email, waMessageId: null, waProblem: "meta_131026", deliveredAt: null, readAt: null }));
  await db.channelMessage.createMany({ data: [
    { organizationId: org.id, channelConfigId: NUMBER, conversationId: chat.id, channelType: "whatsapp", direction: "outbound", from: "system", to: phone, body: text, status: "read", createdAt: last.createdAt, metadata: { invoiceReminder: answered.id } },
    { organizationId: org.id, channelConfigId: NUMBER, conversationId: chat.id, channelType: "whatsapp", direction: "inbound", from: "Rəna Quliyeva", to: "system", body: "Salam, üç günə köçürəcəyik, narahat olmayın", status: "delivered", createdAt: wrote, metadata: { waPhone: phone } },
  ] });
  await db.invoiceReminder.createMany({ data: rows });
  console.log(JSON.stringify({ reminders: rows.length }));
}

// ── Money set aside ──────────────────────────────────────────────────────────
async function funds() {
  await signIn();
  const tax = await db.fund.findFirstOrThrow({ where: { organizationId: org.id, name: "Vergilər" }, select: { id: true } });
  await db.fund.update({ where: { id: tax.id }, data: { createdAt: at(day(-40), "10:00") } });
  const { id } = await api("POST", "/api/finance/envelopes", { name: "Kataloq çapı", kind: "purchase", goal: 1416, dueOn: day(10), repeats: false, currency: "AZN", how: "hand", percent: null, monthly: null, requestKey: randomUUID() });
  await api("POST", `/api/finance/envelopes/${id}/move`, { direction: "in", amount: 1416, requestKey: randomUUID() });
  const board = await api("GET", "/api/finance/envelopes");
  if (board.asks.length !== 1 || board.asks[0].envelope !== "Vergilər") throw new Error(`the film needs one question about the tax: ${JSON.stringify(board.asks)}`);
  const { envelopes } = await api("GET", "/api/finance/pay");
  if (!envelopes.some((one) => one.name === "Kataloq çapı")) throw new Error("the catalogue is not saved for");
  console.log(JSON.stringify({ free: board.money[0].free, envelopes: board.envelopes.map((one) => [one.name, one.sum, one.goal]), pace: board.pace }));
}

// ── Invoices that write themselves ───────────────────────────────────────────
async function monthly() {
  await signIn();
  const schedule = (name, title, net, start, over = {}) => api("POST", "/api/v1/recurring-invoices", {
    title, titleTemplate: `${title} — {month} {year}`, companyId: company(name).id, frequency: "monthly", intervalCount: 1, startDate: start, dayOfMonth: Number(start.slice(8)), currency: "AZN", taxRate: 0.18, includeVat: true, paymentTerms: "net15", recipientEmail: company(name).email,
    items: [{ name: title, quantity: 1, unitPrice: net }], ...over,
  });
  const site = await schedule("Nərgiz Studiyası", "Səhifənin aparılması", 300, inMonth(5, 5));
  // The days that came are made by the program's own run; then each was sent, and all but the last were paid in time.
  await api("POST", "/api/v1/recurring-invoices/generate");
  const made = await db.invoice.findMany({ where: { organizationId: org.id, recurringInvoiceId: site.id }, orderBy: { recurringRunAt: "asc" }, select: { id: true, totalAmount: true, recurringRunAt: true } });
  if (made.length !== 6) throw new Error(`half a year of invoices, not ${made.length}`);
  for (const [index, invoice] of made.entries()) {
    await api("PUT", `/api/v1/invoices/${invoice.id}`, { status: "sent" });
    if (index < made.length - 1) await api("POST", `/api/v1/invoices/${invoice.id}/payments`, { amount: Number(invoice.totalAmount), currency: "AZN", paymentMethod: "bank_transfer", paymentDate: day(6 + index, invoice.recurringRunAt.toISOString().slice(0, 10)) });
  }
  await schedule("Ağ Gəmi", "Aylıq fotosessiya", 400, inMonth(-1, 15), { autoSend: true });
  const stopped = await schedule("Sahil Kafe", "Vitrin tərtibatı", 250, inMonth(-1, 10));
  await api("PUT", `/api/v1/recurring-invoices/${stopped.id}`, { isActive: false });
  const card = await api("GET", `/api/v1/invoices/monthly/${site.id}`);
  const states = card.tiles.map((tile) => tile.state).join(" ");
  if (states !== "paid paid paid paid paid late coming coming coming") throw new Error(`the film needs five months paid and one late: ${states}`);
  const board = await api("GET", "/api/v1/invoices/monthly");
  console.log(JSON.stringify({ month: board.month, sums: board.sums.map((one) => [one.currency, one.total, one.count]), rows: board.rows.map((row) => [row.customer, row.state, row.next]) }));
}

// ── Reconciliation with customers ────────────────────────────────────────────
const PAID_APART = 1000;
async function reconcile() {
  await signIn();
  const account = await db.bankAccount.findFirstOrThrow({ where: { organizationId: org.id }, select: { id: true } });
  const form = new FormData();
  form.set("bankAccountId", account.id);
  form.set("file", new File([readFileSync(join(process.env.FILM_FILES_DIR || "video/.tmp-guides/files", "cixaris-son-hefte.csv"))], "cixaris-son-hefte.csv", { type: "text/csv" }));
  const response = await fetch(`${base}/api/finance/bank/statements`, { method: "POST", redirect: "manual", body: form, headers: { origin: base, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), "idempotency-key": randomUUID() } });
  const read = await response.json().catch(() => null);
  if (!response.ok || (read?.data ?? read)?.kind !== "imported") throw new Error(`the statement: ${response.status} ${JSON.stringify(read).slice(0, 300)}`);
  const board = await api("GET", "/api/v1/invoices/reconcile");
  const row = board.rows.find((one) => one.customer.startsWith("Ağ Gəmi"));
  if (!row || !(row.closing > PAID_APART)) throw new Error(`«Ağ Gəmi» must owe more than ${PAID_APART}: ${JSON.stringify(row)}`);
  if (board.rows.some((one) => one.state !== "none")) throw new Error("the film sends the first acts itself");
  console.log(JSON.stringify({ period: board.period.id, rows: board.rows.map((one) => [one.customer, one.closing, one.email]) }));
}

async function answers() {
  const acts = await db.customerReconciliation.findMany({ where: { organizationId: org.id, state: { in: ["sent", "agreed"] } }, select: { id: true, token: true, state: true, customerName: true } });
  const of = (name) => { const found = acts.find((one) => one.customerName.startsWith(name)); if (!found) throw new Error(`no act for ${name}: the film did not send it`); return found; };
  // The letters went yesterday: the screen speaks of days, not of the minute of the take.
  const yesterday = new Date(Date.now() - 26 * 3600_000);
  await db.customerReconciliation.updateMany({ where: { organizationId: org.id, state: { in: ["sent", "agreed"] } }, data: { sentAt: yesterday, openedAt: new Date(yesterday.getTime() + 40 * 60_000) } });
  const say = async (name, fields) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    const response = await fetch(`${base}/api/v1/public/reconcile/${of(name).token}`, { method: "POST", body: form });
    if (!response.ok) throw new Error(`${name} → ${response.status} ${(await response.text()).slice(0, 200)}`);
  };
  await say("Sahil Kafe", { kind: "yes", name: "Kənan Məmmədov, direktor" });
  await say("Bərəkət Market", { kind: "yes", name: "Samir Əliyev, mühasib" });
  await say("Ağ Gəmi", { kind: "payment", name: "Leyla Quliyeva, mühasib", amount: String(PAID_APART), file: new File(["%PDF-1.4\n%the payment order of a film"], "odenis-tapsirigi.pdf", { type: "application/pdf" }) });
}

const parts = { eqaime, eqsend, whatsapp, funds, monthly, reconcile, answers, later, autoday, autostop };
if (!parts[part]) throw new Error(`${Object.keys(parts).join(", ")}: not «${part}»`);
await parts[part]();
await db.$disconnect();
