#!/usr/bin/env node
/**
 * The company of the «Merçendayzinq» film: «Nümunə Təchizat» MMC, which supplies pharmacies. Every pharmacy, brand and
 * person is made up; phone numbers are nobody's (+994 50 000 03 xx).
 *
 *   DATABASE_URL=postgresql://…@127.0.0.1/film NEXTAUTH_URL=http://localhost:4551 FILM_SEED_PASSWORD=… \
 *     node scripts/help-video/merch-film-seed.mjs [new]
 *
 * On the day of the film the section already works: Aysel's pharmacies were counted yesterday, Elvin's a week ago. Elvin
 * has begun his day and stands in «Aptek Günəş», his visit open: what he writes there on the phone is the film. The
 * office's own part (products, stands, levels) goes through the stand's routes. Only a database and a stand on this computer.
 */
import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import bcrypt from "bcryptjs"
import { makeScriptPrisma } from "../_rls.mjs"

const BASE = process.env.NEXTAUTH_URL, PASSWORD = process.env.FILM_SEED_PASSWORD, LANG = process.env.FILM_LANGUAGE || "az"
for (const url of [process.env.DATABASE_URL, BASE]) if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname)) throw new Error("Only a stand on this computer")
if (!PASSWORD || PASSWORD.length < 10) throw new Error("FILM_SEED_PASSWORD")
if (!["az", "ru", "en"].includes(LANG)) throw new Error("FILM_LANGUAGE: az, ru or en")
const SLUG = "numune-techizat", LOGIN = "nergiz@numune.example", ORG = `org-film-merch-${Date.now().toString(36)}`
const db = await makeScriptPrisma()
const hour = 3_600_000, dayMs = 24 * hour, ago = (ms) => new Date(Date.now() - ms)
/** The company's day, `n` days back, as a date column keeps it. */
const day = (n = 0) => new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Baku" }).format(ago(n * dayMs))}T00:00:00Z`)

const jar = new Map()
async function call(method, path, body, form) {
  const answer = await fetch(BASE + path, { method, redirect: "manual", body: form ? new URLSearchParams(form) : body ? JSON.stringify(body) : undefined, headers: { origin: BASE, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), "content-type": form ? "application/x-www-form-urlencoded" : "application/json" } })
  for (const line of answer.headers.getSetCookie()) { const [pair] = line.split(";"), cut = pair.indexOf("="); jar.set(pair.slice(0, cut), pair.slice(cut + 1)) }
  const data = await answer.json().catch(() => null)
  if (!form && !answer.ok) throw new Error(`${method} ${path} → ${answer.status} ${JSON.stringify(data).slice(0, 300)}`)
  return data?.data ?? data
}

// ── The company, its people and pharmacies ───────────────────────────────────
// An earlier take's company steps aside.
await db.organization.updateMany({ where: { slug: SLUG }, data: { slug: `old-${Date.now().toString(36)}`, isActive: false } })
await db.user.updateMany({ where: { email: LOGIN }, data: { email: `old-${Date.now().toString(36)}@numune.example`, isActive: false } })
await db.organization.create({ data: { id: ORG, name: "Nümunə Təchizat MMC", slug: SLUG, plan: "enterprise", maxUsers: 50, features: ["crm", "mtm"], modules: { crm: true, mtm: true, "route-field": true }, settings: { language: "az", timezone: "Asia/Baku", invoice: { companyName: "Nümunə Təchizat MMC", defaultCurrency: "AZN" } } } })
const hash = await bcrypt.hash(PASSWORD, 8)
await db.user.create({ data: { organizationId: ORG, name: "Nərgiz Məmmədova", email: LOGIN, role: "admin", passwordHash: hash, preferredLanguage: LANG } })
// `new` — the company on its first day, for the film about setting the module up: nobody, no place and no answer yet.
if (process.argv[2] === "new") {
  console.log(JSON.stringify({ organization: ORG, slug: SLUG, login: LOGIN, new: true }))
  await db.$disconnect()
  process.exit(0)
}
await db.mtmSetting.createMany({ data: [["timezone", "Asia/Baku"], ["merchandisingEnabled", true], ["merchStock", "required"], ["merchStands", "ask"], ["merchVinyl", "ask"]].map(([key, value]) => ({ organizationId: ORG, key, value })) })

const PEOPLE = { elvin: ["Elvin Quliyev", "+994500000301"], aysel: ["Aysel Həsənova", "+994500000302"] }
const agents = {}
for (const [key, [name, phone]] of Object.entries(PEOPLE)) agents[key] = (await db.mtmAgent.create({ data: { organizationId: ORG, name, phone, passwordHash: hash, role: "AGENT", status: "ACTIVE" } })).id
const STORES = {
  gunes: ["Aptek Günəş", "Nizami küç. 14", "elvin", 40.3777, 49.8412], lale: ["Aptek Lalə", "Bakıxanov küç. 27", "elvin", 40.3965, 49.8527], bahar: ["Aptek Bahar", "Təbriz küç. 8", "elvin", 40.4031, 49.8702],
  ulduz: ["Aptek Ulduz", "Azadlıq pr. 61", "aysel", 40.4102, 49.8441], zanbaq: ["Aptek Zanbaq", "28 May küç. 5", "aysel", 40.3797, 49.8486], nergiz: ["Aptek Nərgiz", "Xətai pr. 32", "aysel", 40.3834, 49.8719],
}
const stores = {}
for (const [key, [name, address, who, latitude, longitude]] of Object.entries(STORES)) {
  stores[key] = (await db.mtmCustomer.create({ data: { organizationId: ORG, name, address, city: "Bakı", objectType: "PHARMACY", latitude, longitude } })).id
  await db.mtmCustomerAgentAssignment.create({ data: { organizationId: ORG, customerId: stores[key], agentId: agents[who], effectiveFrom: new Date("2026-01-01") } })
}
for (const name of ["Vitarel C 1000 №20", "Vitarel D3 2000 №60", "Vitarel Kids şərbət", "Dermavia əl kremi 75 ml", "Dermavia balzam 40 ml", "Respilux burun spreyi"]) await db.product.create({ data: { organizationId: ORG, name, price: 9.5, currency: "AZN", priceMode: "fixed", isActive: true } })

// ── What the office has set, through its own screens' routes ─────────────────
const { csrfToken } = await call("GET", "/api/auth/csrf")
await call("POST", "/api/auth/callback/credentials", null, { csrfToken, email: LOGIN, password: PASSWORD, organizationSlug: SLUG, redirect: "false", json: "true" })
const session = await call("GET", "/api/auth/session")
if (session?.user?.organizationId !== ORG) throw new Error(`the stand did not sign in: ${JSON.stringify(session).slice(0, 200)}`)
// Every lesson was seen: the window «first time here» would cover the page.
const lessons = [...readFileSync(new URL("../../src/content/help/video-assets.ts", import.meta.url), "utf8").matchAll(/slug: "(mtm-[a-z-]+)"/g)].map((one) => one[1])
await call("PUT", "/api/v1/users/me/preferences", { helpVideoSeen: [...new Set(lessons)] })
const found = (await Promise.all(["Vitarel", "Dermavia"].map((word) => call("GET", `/api/v1/mtm/merch/catalog?q=${word}`)))).flatMap((one) => one.items)
if (found.length < 5) throw new Error(`the catalogue gave ${found.length} products`)
const take = (brand, category, words) => call("POST", "/api/v1/mtm/merch/products", { brand, category, externalIds: found.filter((one) => words.some((word) => one.name.includes(word))).map((one) => one.externalId) })
await take("Vitarel", "Vitaminlər", ["Vitarel C", "Vitarel D3"])
await take("Dermavia", "Dəri baxımı", ["Dermavia"])
const day10 = day(77).toISOString().slice(0, 10)
await call("POST", "/api/v1/mtm/merch/stands", { name: "Döşəmə stendi", givenOn: day10, customerIds: ["gunes", "ulduz", "zanbaq"].map((key) => stores[key]) })

// ── What agents wrote before the day of the film ─────────────────────────────
const products = Object.fromEntries((await db.mtmMerchProduct.findMany({ where: { organizationId: ORG } })).map((one) => [one.name.split(" ").slice(0, 2).join(" "), one.id]))
const standsOf = await db.mtmMerchStand.findMany({ where: { organizationId: ORG } })
async function told(store, daysBack, stock, stand, vinyl) {
  const agentId = agents[STORES[store][2]], customerId = stores[store], madeAt = ago(daysBack * dayMs - hour)
  const visit = await db.mtmVisit.create({ data: { organizationId: ORG, agentId, customerId, status: "CHECKED_OUT", checkInAt: ago(daysBack * dayMs), checkOutAt: ago(daysBack * dayMs - 2 * hour) } })
  const own = { organizationId: ORG, visitId: visit.id, agentId, madeAt }
  await db.mtmMerchStockCount.createMany({ data: Object.entries(stock).map(([name, quantity]) => ({ ...own, customerId, productId: products[name], quantity })) })
  const given = standsOf.find((one) => one.customerId === customerId)
  if (stand && given) await db.mtmMerchStandCheck.create({ data: { ...own, standId: given.id, state: stand } })
  if (vinyl) await db.mtmMerchVinylCheck.create({ data: { ...own, customerId, quantity: vinyl[0], condition: vinyl[1], comment: vinyl[2] ?? null } })
}
// A visit before the last one, so that every number has its difference.
await told("gunes", 21, { "Vitarel C": 10, "Vitarel D3": 12, "Dermavia əl": 9, "Dermavia balzam": 8 }, "OK", [3, "GOOD"])
await told("lale", 20, { "Vitarel C": 11, "Vitarel D3": 9, "Dermavia əl": 7, "Dermavia balzam": 7 }, null, [2, "GOOD"])
await told("bahar", 19, { "Vitarel C": 6, "Vitarel D3": 8, "Dermavia əl": 5, "Dermavia balzam": 7 }, null, [1, "GOOD"])
await told("ulduz", 15, { "Vitarel C": 12, "Vitarel D3": 9, "Dermavia əl": 4, "Dermavia balzam": 6 }, "OK", [4, "GOOD"])
await told("zanbaq", 15, { "Vitarel C": 9, "Vitarel D3": 6, "Dermavia əl": 10, "Dermavia balzam": 3 }, "OK", [2, "GOOD"])
await told("gunes", 7, { "Vitarel C": 14, "Vitarel D3": 9, "Dermavia əl": 6, "Dermavia balzam": 11 }, "OK", [3, "GOOD"])
await told("lale", 6, { "Vitarel C": 8, "Vitarel D3": 12, "Dermavia əl": 5, "Dermavia balzam": 7 }, null, [2, "GOOD"])
await told("bahar", 5, { "Vitarel C": 10, "Vitarel D3": 4, "Dermavia əl": 9, "Dermavia balzam": 3 }, null, [1, "WORN", "Rəngi solub"])
await told("ulduz", 1, { "Vitarel C": 16, "Vitarel D3": 7, "Dermavia əl": 0, "Dermavia balzam": 4 }, "OK", [4, "GOOD"])
await told("zanbaq", 1, { "Vitarel C": 5, "Vitarel D3": 11, "Dermavia əl": 8, "Dermavia balzam": 6 }, "MISSING", [2, "GOOD"])

// ── Elvin's day: he has begun it, and the visit to «Aptek Günəş» is open ─────
await db.mtmAgentWorkday.create({ data: { organizationId: ORG, agentId: agents.elvin, workDate: day(), status: "STARTED", startedAt: ago(3 * hour) } })
const route = await db.mtmRoute.create({ data: { organizationId: ORG, agentId: agents.elvin, date: day(), name: "Aptek marşrutu", status: "IN_PROGRESS", publishedAt: ago(20 * hour), startedAt: ago(2.8 * hour), totalPoints: 3 } })
const points = []
for (const [orderIndex, key] of ["gunes", "lale", "bahar"].entries()) points.push(await db.mtmRoutePoint.create({ data: { organizationId: ORG, routeId: route.id, customerId: stores[key], orderIndex, status: "PENDING" } }))
await db.mtmVisit.create({ data: { id: randomUUID(), organizationId: ORG, agentId: agents.elvin, customerId: stores.gunes, routePointId: points[0].id, status: "CHECKED_IN", checkInAt: ago(6 * 60_000), checkInLat: STORES.gunes[3], checkInLng: STORES.gunes[4] } })
console.log(JSON.stringify({ organization: ORG, slug: SLUG, login: LOGIN, stores: Object.keys(stores).length, products: Object.keys(products) }))
await db.$disconnect()
