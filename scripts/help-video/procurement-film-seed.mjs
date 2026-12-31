#!/usr/bin/env node
/**
 * The buying of «Nümunə Ticarət MMC» for the films of «Təchizat» (video/scenarios/procurement.mjs).
 *
 *   FILM_SEED_PASSWORD=<password> node scripts/help-video/procurement-film-seed.mjs <http://localhost:port> [reported]
 *
 * Run after `warehouse-film-seed.mjs <address> month`, before the database is saved. Suppliers, requests, answers, tenders and orders
 * go through the application's own API, a supplier's words through the supplier's own page, without the sign-in. Written to the
 * database by hand: the module's switch, the days of the past orders and the hour a tender and an auction ended — nobody waits a week
 * for a film. What the scenarios open is kept in <FILM_DIR>/procurement.json. Local stands only.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeScriptPrisma } from "../_rls.mjs";

const [base = "", more = ""] = process.argv.slice(2);
const password = process.env.FILM_SEED_PASSWORD || "", folder = process.env.FILM_DIR || "";
if (!/^http:\/\/localhost:\d+$/.test(base)) throw new Error("the stand's address: http://localhost:<port>");
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "")) throw new Error("DATABASE_URL must be a local database");
if (!folder) throw new Error("FILM_DIR: where the films read what the example made");
const SLUG = "numune-ticaret";

function person() {
  const jar = new Map();
  const send = async (path, { method = "GET", body, form } = {}) => {
    const response = await fetch(base + path, {
      method, redirect: "manual", body: body ? JSON.stringify(body) : form ? new URLSearchParams(form) : undefined,
      headers: { origin: base, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), ...(body ? { "content-type": "application/json" } : {}), ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
    });
    for (const line of response.headers.getSetCookie()) { const [pair] = line.split(";"); const cut = pair.indexOf("="); jar.set(pair.slice(0, cut), pair.slice(cut + 1)); }
    return response;
  };
  const api = async (method, path, body) => {
    let response = await send(path, { method, body });
    // Suppliers answer from one address here, and the public door counts a minute's requests.
    for (let turn = 0; response.status === 429 && turn < 12; turn++) { await new Promise((done) => setTimeout(done, 10_000)); response = await send(path, { method, body }); }
    const answer = await response.json().catch(() => null);
    if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${JSON.stringify(answer).slice(0, 400)}`);
    return answer?.data ?? answer;
  };
  const signIn = async (email) => {
    const { csrfToken } = await (await send("/api/auth/csrf")).json();
    const signed = await send("/api/auth/callback/credentials", { method: "POST", form: { csrfToken, email, password, organizationSlug: SLUG, redirect: "false", json: "true" } });
    if (signed.status >= 400) throw new Error(`sign-in ${signed.status}`);
  };
  return { api, signIn };
}
const db = await makeScriptPrisma();
const org = await db.organization.findFirstOrThrow({ where: { slug: SLUG }, select: { id: true, modules: true, features: true, settings: true } });
await db.organization.update({ where: { id: org.id }, data: { modules: { ...org.modules, procurement: true, contracts: true }, features: [...new Set([...org.features, "procurement", "contracts"])], settings: { ...org.settings, invoice: { signerName: "Elvin Nümunəli", signerTitle: "Direktor", ...org.settings?.invoice }, procurement: { ...org.settings?.procurement, tenderFrom: 5000 } } } });

const rauf = person(), elvin = person(), stranger = person();
await rauf.signIn("anbar@numune.example"); await elvin.signIn("elvin@numune.example");
const { api } = rauf, P = "/api/v1/procurement";
const today = (shift = 0) => new Date(Date.now() + 4 * 3_600_000 + shift * 86_400_000).toISOString().slice(0, 10);
const ago = (days) => new Date(Date.now() - days * 86_400_000);

const suppliers = {};
for (const [key, name, voen, director, phone, email] of [
  ["coffee", "Kofe İdxal MMC", "1402233441", "Aytac Nümunəli", "+994 12 555 11 21", "kofe@numune.example"], ["tea", "Çay Evi MMC", "1604455661", "Samir Nümunəli", "+994 12 555 11 23", "cay@numune.example"],
  ["packs", "Nümunə Qablaşdırma MMC", "1700445561", "Elçin Nümunəli", "+994 12 555 11 45", "satis@numune.example"], ["shop", "Mağaza Avadanlığı MMC", "1503344551", "Nigar Nümunəli", "+994 12 555 11 47", "avadanliq@numune.example"],
  ["steel", "Polad Rəf MMC", "1801122331", "Orxan Nümunəli", "+994 12 555 11 49", "polad@numune.example"],
]) suppliers[key] = (await api("POST", `${P}/suppliers`, { name, voen, director, phone, email, city: "Bakı" })).id;
const EMAIL = { coffee: "kofe@numune.example", tea: "cay@numune.example", packs: "satis@numune.example", shop: "avadanliq@numune.example", steel: "polad@numune.example" };
const asked = (...keys) => keys.map((key) => ({ supplierId: suppliers[key], email: EMAIL[key] }));

const departments = {};
for (const [key, name] of [["shop", "Mağaza"], ["office", "Ofis"], ["store", "Anbar"]]) departments[key] = (await api("POST", `${P}/departments`, { name })).id;
const month = [`${today().slice(0, 7)}-01`, new Date(Date.UTC(Number(today().slice(0, 4)), Number(today().slice(5, 7)), 0)).toISOString().slice(0, 10)];
await api("POST", `${P}/budgets`, { departmentId: departments.shop, category: "", start: month[0], end: month[1], amount: 6000 });
await api("POST", `${P}/budgets`, { departmentId: departments.store, category: "", start: month[0], end: month[1], amount: 9000 });

async function request(who, title, items, more = {}) {
  const made = await who.api("POST", `${P}/requests`, { title, items: items.map(([name, quantity, unit]) => ({ name, quantity, unit })), submit: true, ...more });
  const card = await api("GET", `${P}/requests/${made.id}`);
  return { id: made.id, number: card.number, items: card.items.map((one) => ({ id: one.id, name: one.name, quantity: Number(one.quantity) })) };
}
/** The links of the last asking of a request, by the supplier. */
const linksOf = async (id) => { const { inquiries } = await api("GET", `${P}/requests/${id}/inquiries`); const rows = await db.supplierInquiryInvite.findMany({ where: { inquiryId: inquiries[0]?.id ?? (await db.supplierInquiry.findFirstOrThrow({ where: { requestId: id }, orderBy: { createdAt: "desc" } })).id }, select: { supplierId: true, token: true } }); return (key) => rows.find((one) => one.supplierId === suppliers[key]).token; };
const answer = (token, own, prices, more = {}) => stranger.api("POST", `/api/v1/public/supplier-offers/${token}`, { action: "answer", currency: "AZN", leadTimeDays: 7, terms: null, note: null, contactName: null, items: own.items.map((item, index) => ({ requestItemId: item.id, unitPrice: String(prices[index]), quantity: String(item.quantity), note: null })), ...more });

// Half a year behind: what was bought, from whom and of what kind. The orders are the application's own; only their days are moved.
const PAST = [[165, "coffee", "Mal", 1450], [150, "tea", "Mal", 820], [138, "packs", "Qablaşdırma", 310], [120, "coffee", "Mal", 1720], [104, "tea", "Mal", 960], [92, "shop", "Avadanlıq", 2400], [76, "coffee", "Mal", 1980], [61, "packs", "Qablaşdırma", 420], [47, "tea", "Mal", 1130], [33, "coffee", "Mal", 2150], [18, "packs", "Qablaşdırma", 380]];
async function order(who, key, name, sum, department) {
  const { id } = await who.api("POST", `${P}/orders`, { supplierId: suppliers[key], currency: "AZN", items: [{ name, unit: "ədəd", quantity: 10, unitPrice: sum / 10 }] });
  if (department) await db.purchaseOrder.update({ where: { id }, data: { departmentId: departments[department] } });
  return id;
}
for (const [days, key, category, sum] of PAST) {
  const id = await order(rauf, key, category, sum), at = ago(days);
  await db.purchaseOrder.update({ where: { id }, data: { status: "received", category, createdAt: at, submittedAt: at, approvedAt: at, sentAt: at, expectedDeliveryAt: ago(days - 6), receivedAt: ago(days - 5), qualityMark: 3 } });
}
const send = async (id, day) => { await api("POST", `${P}/orders/${id}/actions`, { action: "submit" }); await elvin.api("POST", `${P}/orders/${id}/actions`, { action: "approve" }).catch(() => api("POST", `${P}/orders/${id}/actions`, { action: "approve" })); await api("POST", `${P}/orders/${id}/actions`, { action: "send" }); await db.purchaseOrder.update({ where: { id }, data: { expectedDeliveryAt: new Date(`${today(day)}T00:00:00Z`) } }); };

// A request that was asked for and answered: two whole offers, so its order has something to be compared with.
const january = await request(rauf, "Yanvar üçün qəhvə və çay", [["Qəhvə dənəli 1 kq", 60, "ədəd"], ["Qara çay 100 q", 200, "ədəd"]], { departmentId: departments.store, category: "Mal" });
await api("POST", `${P}/requests/${january.id}/inquiries`, { suppliers: asked("coffee", "tea"), dueDay: today(3), lang: "az" });
const januaryLinks = await linksOf(january.id);
await answer(januaryLinks("coffee"), january, [13.9, 1.72], { leadTimeDays: 5 }); await answer(januaryLinks("tea"), january, [15.2, 1.6], { leadTimeDays: 9 });
const best = (await api("GET", `${P}/requests/${january.id}`)).quotes.find((one) => one.supplier.id === suppliers.coffee).id;
const coffee = (await api("POST", `${P}/orders`, { quoteId: best })).id;
await send(coffee, 4);

// What waits today: an approval, a late order, a request to take, a request to choose from.
const waiting = await order(elvin, "packs", "Karton qutu", 640, "shop"); await elvin.api("POST", `${P}/orders/${waiting}/actions`, { action: "submit" });
await send(await order(rauf, "tea", "Yaşıl çay 100 q", 380), -2);
const labels = await request(rauf, "Etiket və lent", [["Etiket 58×40", 20, "rulon"], ["Yapışqan lent", 50, "ədəd"]], { departmentId: departments.office });
await api("POST", `${P}/requests/${labels.id}/inquiries`, { suppliers: asked("packs", "shop"), dueDay: today(2), lang: "az" });
const labelLinks = await linksOf(labels.id);
await answer(labelLinks("packs"), labels, [4.2, 1.1]); await answer(labelLinks("shop"), labels, [5.1, 0.95]);
const [labelAsking] = (await api("GET", `${P}/requests/${labels.id}/inquiries`)).inquiries;
await api("PATCH", `${P}/inquiries/${labelAsking.id}`, { status: "closed" });

// The film «Qiyməti təchizatçı özü yazır» asks for the prices of this one.
const cups = await request(elvin, "Kağız stəkan və qapaq", [["Kağız stəkan 200 ml", 5000, "ədəd"], ["Stəkan qapağı", 5000, "ədəd"]], { departmentId: departments.shop, category: "Qablaşdırma", neededBy: today(14) });

// Tenders: one to be made in the film, one whose hour has come.
const furniture = await request(elvin, "İkinci mağazanın avadanlığı", [["Kassa masası", 2, "ədəd"], ["Divar rəfi", 12, "ədəd"], ["Soyuducu vitrin", 1, "ədəd"]], { departmentId: departments.shop, category: "Avadanlıq" });
const shelves = await request(rauf, "Anbar rəfləri", [["Metal rəf 2 m", 30, "ədəd"], ["Quraşdırma", 1, "iş"]], { departmentId: departments.store, category: "Avadanlıq" });
const criteria = [{ id: "price", kind: "price", name: "Qiymət", weight: 60 }, { id: "lead", kind: "lead", name: "Müddət", weight: 15 }, { id: "quality", kind: "people", name: "Keyfiyyət", weight: 25 }];
const tender = await api("POST", `${P}/tenders`, { requestId: shelves.id, title: "Anbar rəfləri", lots: [{ id: "lot-1", name: "Anbar rəfləri", itemIds: shelves.items.map((one) => one.id) }], criteria, pauseDays: 0, suppliers: asked("steel", "shop", "packs"), dueDay: today(5), lang: "az",
  questions: [{ text: "Zəmanət verirsiniz?", kind: "yes_no", must: true }, { text: "Oxşar işi kimə görmüsünüz?", kind: "text", must: true }] });
const tenderLinks = await linksOf(shelves.id);
await answer(tenderLinks("steel"), shelves, [148, 420], { leadTimeDays: 10, answers: { q1: "yes", q2: "İki anbar, bir mağaza" } }); await answer(tenderLinks("shop"), shelves, [139, 600], { leadTimeDays: 21, answers: { q1: "no", q2: "Üç mağaza" } }); await answer(tenderLinks("packs"), shelves, [171, 300], { leadTimeDays: 7, answers: { q1: "yes", q2: "Hələ olmayıb" } });
await db.supplierInquiry.updateMany({ where: { requestId: shelves.id }, data: { dueAt: ago(0.01) } });

// Questions before a purchase: one asking has its answers.
const freezers = await api("POST", `${P}/info`, { title: "Soyuducu vitrinlər", about: "İkinci mağaza üçün üç vitrin planlaşdırırıq.", questions: [{ text: "Zəmanət verirsiniz?", kind: "yes_no", must: true }, { text: "Öz servisiniz var?", kind: "yes_no", must: true }, { text: "Nə vaxt başlaya bilərsiniz?", kind: "text", must: true }], suppliers: asked("shop", "steel", "packs"), dueDay: today(5), lang: "az" });
const infoTokens = Object.fromEntries((await db.procurementInfoInvite.findMany({ where: { infoId: freezers.id }, select: { supplierId: true, token: true } })).map((one) => [one.supplierId, one.token]));
for (const [key, q1, q2, q3] of [["shop", "yes", "yes", "On gündən sonra"], ["steel", "yes", "no", "Fevralda"], ["packs", "no", "no", "Bir aydan sonra"]]) await stranger.api("POST", `/api/v1/public/supplier-info/${infoTokens[suppliers[key]]}`, { action: "answer", answers: { q1, q2, q3 }, contactName: null });

// Auctions: one runs for the whole film, one is over and waits for a decision.
const auctionOf = async (own, title, minutes, ...keys) => (await api("POST", `${P}/auctions`, { requestId: own.id, title, startAt: null, minutes, stepPct: 1, suppliers: asked(...keys), lang: "az" })).id;
const bid = (token, body) => stranger.api("POST", `/api/v1/public/supplier-offers/${token}`, { action: "bid", ...body });
const lines = (own, prices) => ({ items: own.items.map((item, index) => ({ requestItemId: item.id, unitPrice: String(prices[index]) })) });
const sugar = await request(elvin, "Şəkər və un, rüblük", [["Şəkər tozu", 2000, "kq"], ["Un əla növ", 1500, "kq"]], { departmentId: departments.store, category: "Mal" });
const live = await auctionOf(sugar, "Şəkər və un, rüblük", 1440, "coffee", "tea", "packs"), liveLinks = await linksOf(sugar.id);
await bid(liveLinks("coffee"), lines(sugar, [1.1, 0.84])); await bid(liveLinks("tea"), lines(sugar, [1.12, 0.86]));
const oil = await request(rauf, "Zeytun yağı", [["Zeytun yağı 1 l", 300, "ədəd"]], { departmentId: departments.store, category: "Mal" });
const over = await auctionOf(oil, "Zeytun yağı", 60, "coffee", "tea", "shop"), overLinks = await linksOf(oil.id);
await bid(overLinks("coffee"), lines(oil, [9.4])); await bid(overLinks("tea"), lines(oil, [9.6])); await bid(overLinks("shop"), lines(oil, [9.9]));
for (const [key, total] of [["tea", 2780], ["coffee", 2740], ["shop", 2700], ["tea", 2650], ["shop", 2610]]) await bid(overLinks(key), { total });
await db.supplierInquiry.updateMany({ where: { requestId: oil.id }, data: { dueAt: ago(0.005) } });

// The card of a supplier: papers it has sent itself, a price agreed for the quarter.
await api("PATCH", `${P}/suppliers/${suppliers.packs}`, { act: "ask_papers", papers: [{ kind: "registration" }, { kind: "tax" }, { kind: "bank" }], email: EMAIL.packs, lang: "az" });
const papers = await db.procurementSupplier.findFirstOrThrow({ where: { organizationId: org.id, supplierId: suppliers.packs } });
const { papers: wanted } = await stranger.api("GET", `/api/v1/public/supplier-papers/${papers.papersToken}`);
for (const [index, paper] of wanted.slice(0, 2).entries()) {
  const form = new FormData(); form.set("paperId", paper.id); form.set("file", new File([`%PDF-1.4\n% nümunə ${index}\n%%EOF`], index ? "voen.pdf" : "qeydiyyat.pdf", { type: "application/pdf" }));
  const send = () => fetch(`${base}/api/v1/public/supplier-papers/${papers.papersToken}`, { method: "POST", headers: { origin: base }, body: form });
  let response = await send();
  for (let turn = 0; response.status === 429 && turn < 12; turn++) { await new Promise((done) => setTimeout(done, 10_000)); response = await send(); }
  if (!response.ok) throw new Error(`a paper: ${response.status} ${await response.text()}`);
}
await api("PATCH", `${P}/suppliers/${suppliers.packs}`, { act: "agree_price", name: "Karton qutu", unit: "ədəd", price: 0.62, currency: "AZN", validUntil: today(90) });
await api("PATCH", `${P}/suppliers/${suppliers.coffee}`, { act: "decide", decision: "approved", reason: "Üç ildir işləyirik" });

// «Təchizat hesabatları»: what a report is read for — goods that came late, hours an approval took, and two sales the goods were bought for.
const reported = {};
if (more === "reported") {
  const orders = await db.purchaseOrder.findMany({ where: { organizationId: org.id }, orderBy: { seq: "asc" }, select: { id: true, supplierId: true, status: true, approvedAt: true, expectedDeliveryAt: true } });
  const of = (key, status = "received") => orders.filter((one) => one.supplierId === suppliers[key] && one.status === status);
  for (const [index, one] of orders.filter((row) => row.approvedAt).entries()) await db.purchaseOrder.update({ where: { id: one.id }, data: { submittedAt: new Date(one.approvedAt.getTime() - [3, 6, 2, 9, 5][index % 5] * 3_600_000) } });
  for (const [one, days] of [[of("tea")[1], 4], [of("tea")[2], 3], [of("packs")[1], 1]]) await db.purchaseOrder.update({ where: { id: one.id }, data: { receivedAt: new Date(one.expectedDeliveryAt.getTime() + days * 86_400_000) } });
  for (const [key, name, line, sum, bought] of [["good", "Yeni kafe üçün qəhvə", "Qəhvə və avadanlıq", 3200, of("coffee").at(-1)], ["thin", "Otel üçün çay", "Çay dəsti", 1290, of("tea").at(-1)]]) {
    const deal = await db.deal.create({ data: { organizationId: org.id, name, currency: "AZN", valueAmount: sum } });
    await db.dealLineItem.create({ data: { organizationId: org.id, dealId: deal.id, name: line, quantity: 1, unitPrice: sum } });
    await db.purchaseOrder.update({ where: { id: bought.id }, data: { dealId: deal.id } });
    reported[key] = deal.id;
  }
  reported.late = of("tea", "sent")[0].id;
  // Ordered before it was due, not today: the page writes both days side by side.
  await db.purchaseOrder.update({ where: { id: reported.late }, data: { createdAt: ago(9), submittedAt: ago(9.2), approvedAt: ago(9), sentAt: ago(9) } });
}

mkdirSync(folder, { recursive: true });
const kept = { reported, suppliers, cups, furniture, sugar, tender: tender.id, info: freezers.id, live, over, coffee, papers: papers.papersToken, liveTokens: { coffee: liveLinks("coffee"), tea: liveLinks("tea"), packs: liveLinks("packs") } };
writeFileSync(join(folder, "procurement.json"), JSON.stringify(kept, null, 2));
const panel = await api("GET", `${P}/panel`);
console.log(JSON.stringify({ organization: SLUG, waits: panel.waits.map((one) => [one.kind, one.count]), spent: panel.money.spent, saved: panel.money.saved, live, over, tender: tender.id }));
await db.$disconnect();
