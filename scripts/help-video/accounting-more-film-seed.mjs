#!/usr/bin/env node
/**
 * What the later films of «Mühasibat» need beyond the books of «Nümunə Ticarət MMC» (video/scenarios/accounting-more.mjs).
 *
 *   FILM_SEED_PASSWORD=<password> node scripts/help-video/accounting-more-film-seed.mjs <http://localhost:port> assets|novat|accountable|abroad|dollars|forms
 *
 * Run after `accounting-film-seed.mjs`, on the same stand and before its database is saved:
 *   assets      — after `begin`: a van, a coffee mill, laptops and shelves that were there before the books, and a roaster that has just come by an invoice.
 *   novat       — after `begin`: a receipt and a sale begun and not posted, so that both forms offer whom they are with; nothing is in the books yet.
 *   accountable — after `books`: the driver holds money from the cash desk, the manager has spent more than she was given.
 *   abroad      — after `books`: an account in euros, a supplier abroad, his coffee and what is owed for it; the rates are written, a stand asks no bank.
 *   dollars     — after `begin`: the day of the balances, an account in dollars and the rate of that day; a supplier abroad who has no contract yet.
 *   forms       — after `books`: the ban on changes is taken away, so that the share capital is written on the day of the first balances.
 *
 * Everybody is made up. Everything goes through the application's own API. Local stands only.
 */
const [base = "", stage = ""] = process.argv.slice(2);
const password = process.env.FILM_SEED_PASSWORD || "";
if (!/^http:\/\/localhost:\d+$/.test(base)) throw new Error("the stand's address: http://localhost:<port>");
if (!["assets", "novat", "accountable", "abroad", "dollars", "forms"].includes(stage)) throw new Error("assets, novat, accountable, abroad, dollars or forms");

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
  for (let attempt = 1; ; attempt += 1) {
    const response = await send(path, { method, body });
    const answer = await response.json().catch(() => null);
    if (response.status === 429 && attempt < 8) { await new Promise((done) => setTimeout(done, 10_000)); continue; }
    if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${JSON.stringify(answer).slice(0, 400)}`);
    return answer?.data ?? answer;
  }
}
const { csrfToken } = await (await send("/api/auth/csrf")).json();
await send("/api/auth/callback/credentials", { method: "POST", form: { csrfToken, email: "muhasib@numune.example", password, organizationSlug: "numune-ticaret", redirect: "false", json: "true" } });

const W = "/api/v1/warehouse", A = "/api/v1/accounting";
const TODAY = new Date(Date.now() + 4 * 3600_000).toISOString().slice(0, 10);
const inMonth = (back, date) => { const at = new Date(`${TODAY.slice(0, 7)}-01T00:00:00Z`); at.setUTCMonth(at.getUTCMonth() - back); return `${at.toISOString().slice(0, 8)}${String(date).padStart(2, "0")}`; };
const lastOf = (back) => { const at = new Date(`${TODAY.slice(0, 7)}-01T00:00:00Z`); at.setUTCMonth(at.getUTCMonth() - back + 1); at.setUTCDate(0); return at.toISOString().slice(0, 10); };
const day = (back) => new Date(Date.parse(`${TODAY}T00:00:00Z`) - back * 86_400_000).toISOString().slice(0, 10);
const listOf = (answer, ...keys) => { for (const key of keys) if (Array.isArray(answer?.[key])) return answer[key]; if (Array.isArray(answer)) return answer; throw new Error(`no list in ${JSON.stringify(answer).slice(0, 200)}`); };

const legalEntityId = listOf(await api("GET", `${A}/legal-entities`), "legalEntities", "items", "organizations")[0].id;
const warehouseId = listOf(await api("GET", `${W}/warehouses`), "warehouses", "items")[0].id;
const partner = async (name, voen, kind, number, more = {}) => {
  const party = await api("POST", `${W}/counterparties`, { name, voen, phone: "" }), counterpartyId = (party.counterparty ?? party).id;
  const contract = await api("POST", `${W}/contracts`, { kind, legalEntityId, counterpartyId, number, date: `${TODAY.slice(0, 4)}-01-12`, validTo: null, signed: true, dueSet: true, dueDays: 30, ...more });
  return { counterpartyId, contractId: (contract.contract ?? contract).id };
};
const item = async (name, erpKind, sku, unit = "ədəd") => { const made = await api("POST", `${W}/nomenclature`, { erpKind, name, fullName: "", sku, folderId: "", unit, vatCode: "", nomenclatureGroupId: "", comment: "", vatRate: "18", price: 0, purchasePrice: null }); return (made.item ?? made).id; };

if (stage === "assets") {
  await api("PUT", `${A}/opening`, { legalEntityId, openingOn: lastOf(3) });
  for (const [name, kind, cost, worn, percent, place, responsible] of [
    ["Çatdırılma maşını", "vehicle", "38000", "9500", "25", "sales", "Rauf Qasımov"],
    ["Qəhvə dəyirmanı", "machine", "6000", "1800", "20", "office", "Elçin Rzayev"],
    ["Noutbuk, 3 ədəd", "computer", "5400", "1080", "20", "office", "Nigar Səfərova"],
    ["Anbar rəfləri", "other", "4200", "1260", "20", "sales", "Elçin Rzayev"],
  ]) await api("POST", `${A}/assets`, { source: "owned", legalEntityId, name, kind, method: "balance", percent, place, cost, worn, responsible });
  const roaster = await item("Qəhvə qovurma sobası", "equipment", "AV-001");
  await api("POST", `${W}/documents/receipt`, {
    comment: "", legalEntityId, warehouseId, priceMode: "on_top", ...(await partner("Avadanlıq Mərkəzi MMC", "1500112231", "supplier", "9")), date: `${inMonth(1, 12)}T11:20:00`, incomingNumber: "MT261112000094", incomingDate: inMonth(1, 12), post: true,
    lines: [{ itemId: roaster, quantity: "1", price: "18000", vatRate: "18" }],
  });
}

if (stage === "novat") {
  const parties = listOf(await api("GET", `${W}/counterparties`), "counterparties", "items"), beans = listOf(await api("GET", `${W}/nomenclature`), "items").find((one) => one.name === "Qəhvə dənəli 1 kq").id;
  for (const [kind, who, quantity, price] of [["receipt", "Kofe İdxal", "10", "12"], ["sale", "Sahil", "2", "18"]]) await api("POST", `${W}/documents/${kind}`, {
    comment: "", legalEntityId, warehouseId, priceMode: "on_top", counterpartyId: parties.find((one) => one.name.startsWith(who)).id, date: `${day(1)}T10:00:00`, post: false, lines: [{ itemId: beans, quantity, price, vatRate: "18" }],
  });
}

if (stage === "accountable") {
  const who = async (name) => (await api("POST", `${A}/accountable/people`, { name, userId: null })).person.id;
  const rauf = await who("Rauf Qasımov"), nigar = await who("Nigar Səfərova"), elchin = await who("Elçin Rzayev");
  const give = (personId, amount, on, purpose) => api("POST", `${A}/payments/cash_out`, { legalEntityId, date: `${on}T09:30:00`, operation: "accountable_given", personId, amount, costAccount: "244.01", purpose, lines: [], post: true });
  const tell = (personId, on, more) => api("POST", `${A}/accountable/reports`, { legalEntityId, personId, warehouseId, date: `${on}T17:00:00`, post: true, ...more });
  await give(rauf, "200", day(6), "Benzin və xırda xərclər");
  await give(nigar, "80", day(9), "Dəftərxana");
  await tell(nigar, day(7), { expenses: [{ spentOn: "office", name: "Kağız və qovluqlar", amount: "94.50", paper: "2206" }] });
  await give(elchin, "120", day(12), "Təmir");
  await tell(elchin, day(10), { expenses: [{ spentOn: "repair", name: "Qapının təmiri", amount: "120", paper: "318" }] });
}

if (stage === "dollars") {
  await api("PUT", `${A}/opening`, { legalEntityId, openingOn: lastOf(1) });
  await api("POST", `${A}/bank-accounts`, { legalEntityId, bankName: "Nümunə Bank ASC", accountNumber: "AZ66NUMN38060019787300938802", currency: "USD" });
  for (const on of [lastOf(1), day(0)]) await api("PUT", `${A}/currency/rates`, { currency: "USD", day: on, rate: "1.7000" });
  await api("POST", `${W}/counterparties`, { name: "Anadolu Makina A.Ş.", voen: "", phone: "" });
}

if (stage === "forms") await api("PUT", `${A}/ban`, { legalEntityId, section: "", scope: "all", until: null, reason: "Nizamnamə kapitalı yazılır" });

if (stage === "abroad") {
  const euros = await api("POST", `${A}/bank-accounts`, { legalEntityId, bankName: "Nümunə Bank ASC", accountNumber: "AZ66NUMN38060019787300938802", currency: "EUR" });
  for (const [back, rate] of [[24, "1.9720"], [18, "1.9735"], [9, "1.9810"], [0, "1.9890"]]) await api("PUT", `${A}/currency/rates`, { currency: "EUR", day: day(back), rate });
  const trieste = await partner("Trieste Caffè S.r.l.", "", "supplier", "EX-14", { currency: "EUR" });
  const beans = listOf(await api("GET", `${W}/nomenclature`), "items").find((one) => one.name === "Qəhvə dənəli 1 kq").id;
  const bring = (on, quantity, price) => api("POST", `${W}/documents/receipt`, { comment: "", legalEntityId, warehouseId, ...trieste, date: `${on}T12:10:00`, post: true, lines: [{ itemId: beans, quantity, price }] });
  await bring(day(18), "200", "6.50");
  await api("POST", `${A}/currency/payments`, { legalEntityId, date: `${day(9)}T12:00:00`, operation: "currency_buy", bankAccountId: listOf(await api("GET", `${A}/bank-accounts`), "accounts", "items").find((one) => one.kind === "settlement" && (one.currency ?? "AZN") === "AZN").id, otherBankAccountId: (euros.account ?? euros).id, amount: "500", manats: "995", post: true });
  // The carrier has carried once already: the form offers him by himself.
  const carrier = await partner("Yol Loqistika MMC", "1700998871", "supplier", "21");
  const before = (await api("GET", `${A}/landed/place`)).sources.find((one) => one.counterpartyName.startsWith("Kofe"));
  await api("POST", `${A}/landed`, { way: "carriage", sourceId: before.id, counterpartyId: carrier.counterpartyId, contractId: carrier.contractId, date: `${before.date.slice(0, 10)}T18:00:00`, paperNumber: "77", lines: [{ part: "service", name: "Daşınma", amount: "60" }], post: true });
}
console.log(JSON.stringify({ stage, legalEntityId, today: TODAY }));
