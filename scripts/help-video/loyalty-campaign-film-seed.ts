/**
 * The example company of the «Kampaniyalar» help films: a made-up tea and coffee brand in Baku, made-up stores,
 * shoppers and receipts. Nothing here is a customer's.
 *
 * The campaign's two weeks go through the module's own functions — the code, the receipt, the checks, the box, the
 * hand-over, the proposed change — each at its own moment. Only two outsides are stand-ins: no WhatsApp message leaves,
 * and what the reader would have read is taken from the receipt drawn here.
 *
 *   DATABASE_URL=postgresql://…/stand FILM_DIR=<folder> FILM_SEED_PASSWORD=… npx tsx scripts/help-video/loyalty-campaign-film-seed.ts
 *
 * It needs the stand's own NEXTAUTH_SECRET, TENANT_PII_MASTER_KEY, LEADDRIVE_RUNTIME_DIR and
 * MTM_LOGIN_CODE_SENDER_* (org-film-sender / pn-film). Writes only to a database on this computer. Run it again and the
 * company is made anew. <FILM_DIR>/film.json tells the scenarios what they need: the QR's address, a waiting prize code.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import bcrypt from "bcryptjs"
import sharp from "sharp"
import { prisma } from "../../src/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "../../src/lib/rls-context"
import { actOnCampaign, createCampaign, decideEntry, prizeByCode, saveCampaign, type StaffActor } from "../../src/lib/loyalty/campaign/admin"
import { dayInZone } from "../../src/lib/loyalty/campaign/rules"
import { confirmCampaignCode, openBox, requestCampaignCode, submitReceipt } from "../../src/lib/loyalty/campaign/store"
import { campaignToken } from "../../src/lib/loyalty/campaign/tokens"

const ORG = "org-film-numune-cay"
const SENDER = "org-film-sender"
export const FILM_LOGIN = "rehber@numune-cay.example"
const DIR = process.env.FILM_DIR ?? ""
const ZONE = "Asia/Baku"
const DAY = 86_400_000
const now = new Date()
/** The film's clock: `days` ago at that hour in Baku (UTC+4, no daylight saving). */
const at = (days: number, clock: string) => new Date(Date.parse(`${dayInZone(new Date(now.getTime() - days * DAY), ZONE)}T${clock}:00+04:00`))
const day = (days: number) => dayInZone(new Date(now.getTime() + days * DAY), ZONE)

const AYNUR: StaffActor = { userId: "film-c-aynur", mayManage: true, mayHand: true }
const RAUF: StaffActor = { userId: "film-c-rauf", mayManage: true, mayHand: true }
const PEOPLE = [
  { id: AYNUR.userId, name: "Aynur Həsənova", role: "admin", email: FILM_LOGIN },
  { id: RAUF.userId, name: "Rauf Qasımov", role: "manager", email: "rauf@numune-cay.example" },
]

/* ---------- receipts ---------- */

type Line = [printed: string, quantity: number, price: number, product: number]
interface Receipt { store: string; address?: string; when: Date; number: number; lines: Line[]; look?: "sharp" | "blurred" | "hand" }

const fiscalId = (seed: number) => {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789"
  let state = seed * 7919 + 104729
  return Array.from({ length: 12 }, () => letters[(state = (state * 48271) % 2147483647) % letters.length]).join("")
}
const escape = (text: string) => text.replace(/[&<>]/g, (letter) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[letter]!)

function facts(receipt: Receipt) {
  const total = receipt.lines.reduce((sum, [, quantity, price]) => sum + quantity * price, 0).toFixed(2)
  const [date, time] = [dayInZone(receipt.when, ZONE), new Intl.DateTimeFormat("ru-RU", { timeZone: ZONE, hour: "2-digit", minute: "2-digit" }).format(receipt.when)]
  return { total, date, time, fiscal: fiscalId(receipt.number) }
}

async function picture(receipt: Receipt): Promise<Buffer> {
  const { total, date, time, fiscal } = facts(receipt)
  const hand = receipt.look === "hand"
  const rows = [
    [receipt.store.toUpperCase(), "", 30, true], [receipt.address ?? "", "", 20, false], ["VÖEN 1700000001", "", 20, false], [`Çek № ${receipt.number}`, `${date.split("-").reverse().join(".")} ${time}`, 20, false], ["", "", 14, false],
    ...receipt.lines.map(([name, quantity, price]) => [`${name}  x${quantity}`, (quantity * price).toFixed(2), 23, false]),
    ["", "", 14, false], ["CƏMİ", total, 30, true], ["", "", 10, false], [hand ? "" : `Fiskal ID: ${fiscal}`, "", 20, false], ["TƏŞƏKKÜR EDİRİK!", "", 20, false],
  ] as Array<[string, string, number, boolean]>
  let y = 78
  const text = rows.map(([left, right, size, bold], index) => {
    y += size + 16
    const style = hand && index > 4 && index < rows.length - 2 ? `font-family="Z003, URW Chancery L, DejaVu Serif" font-style="italic" fill="#1f5c9c" font-size="${size + 6}"` : `font-family="DejaVu Sans Mono" fill="#222" font-size="${size}"`
    return `<text x="44" y="${y}" ${style} font-weight="${bold ? 700 : 400}">${escape(left)}</text>${right ? `<text x="556" y="${y}" text-anchor="end" ${style} font-weight="${bold ? 700 : 400}">${escape(right)}</text>` : ""}`
  }).join("")
  const height = y + 60
  const tilt = ((receipt.number % 5) - 2) * 0.9
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="820" height="${height + 220}"><defs><linearGradient id="t" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#b98f63"/><stop offset="1" stop-color="#8f6a44"/></linearGradient></defs>
    <rect width="100%" height="100%" fill="url(#t)"/><g stroke="#7d5b39" stroke-opacity=".28">${Array.from({ length: 14 }, (_, i) => `<path d="M0 ${40 + i * 78}q410 ${i % 2 ? 26 : -22} 820 6" fill="none"/>`).join("")}</g>
    <g transform="translate(110 110) rotate(${tilt} 300 ${height / 2})"><rect x="7" y="10" width="600" height="${height}" fill="#000" opacity=".2"/><rect width="600" height="${height}" fill="#fdfdf9"/>${text}</g></svg>`
  const image = sharp(Buffer.from(svg))
  return (receipt.look === "blurred" ? image.blur(11) : image).jpeg({ quality: 88 }).toBuffer()
}

/** What the reader says about the receipt it is shown. */
function reading(receipt: Receipt) {
  const { total, date, time, fiscal } = facts(receipt)
  if (receipt.look === "blurred") return { readable: false, handwritten: false, items: [] }
  return {
    readable: true, handwritten: receipt.look === "hand", store: receipt.store, address: receipt.address, date, time, number: String(receipt.number), fiscalId: receipt.look === "hand" ? undefined : fiscal, total,
    items: receipt.lines.map(([text, quantity, price, product]) => ({ text, quantity, price: price.toFixed(2), sum: (quantity * price).toFixed(2), product })),
  }
}

let code = ""
let next: unknown = null
const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  if (url.startsWith("https://graph.facebook.com")) {
    code = JSON.parse(String(init?.body)).template.components.find((component: { type: string }) => component.type === "body").parameters[0].text
    return answer({ messages: [{ id: `wamid.film.${Date.now()}` }] })
  }
  if (url.startsWith("https://api.anthropic.com")) return answer({ id: "film", type: "message", role: "assistant", model: "film", stop_reason: "tool_use", stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 }, content: [{ type: "tool_use", id: "film", name: "receipt", input: next }] })
  throw new Error(`the film's seed asks nothing outside: ${new URL(url).host}`)
}) as typeof fetch

/* ---------- the company and its two weeks ---------- */

function guard() {
  const host = new URL(process.env.DATABASE_URL ?? "postgresql://missing").hostname
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error(`refusing to write the film's example company to ${host}`)
  if (!DIR) throw new Error("FILM_DIR is required")
  if ((process.env.FILM_SEED_PASSWORD ?? "").length < 10) throw new Error("FILM_SEED_PASSWORD (10 characters or more) is required: the recorder logs in with it")
}

const TEA: Line = ["CAY NUMUNE 100Q", 2, 3.2, 1]
const COFFEE: Line = ["QEHVE NUMUNE 95Q", 1, 7.4, 2]
/** What each store asks, by the printed name: the same goods, three shelves. Another brand's tea stands beside ours. */
const SHELF: Array<{ address: string; ask: Record<string, number> }> = [
  { address: "Bakı ş., Yasamal r., Şərifzadə küç. 118", ask: { "CAY NUMUNE 100Q": 3.6, "QEHVE NUMUNE 95Q": 7.9, "CAY SULTAN 100Q": 2.9 } },
  { address: "Xırdalan ş., Heydər Əliyev pr. 14", ask: { "CAY NUMUNE 100Q": 3.4, "QEHVE NUMUNE 95Q": 7.4, "CAY SULTAN 100Q": 3.1 } },
  { address: "Sumqayıt ş., Nizami küç. 32", ask: { "CAY NUMUNE 100Q": 3.2, "QEHVE NUMUNE 95Q": 7.2, "CAY SULTAN 100Q": 3.5 } },
]
const RIVAL: Line = ["CAY SULTAN 100Q", 1, 3.1, 0]
const priced = (store: number, lines: Line[]): Line[] => lines.map(([name, quantity, price, product]) => [name, quantity, SHELF[store].ask[name] ?? price, product])
const BREAD: Line = ["COREK ZAVOD", 1, 0.7, 0]
const SUGAR: Line = ["SEKER TOZU 1KQ", 1, 2.1, 0]

/** The journal says when a thing happened in the film's two weeks, not when this script wrote it. */
const stamp = (when: Date) => prisma.auditLog.updateMany({ where: { organizationId: ORG, createdAt: { gte: now } }, data: { createdAt: when } })

async function main() {
  guard()
  mkdirSync(DIR, { recursive: true })
  await runWithRlsBypass(async () => {
    // A stand made by `db push` has no key from these tables to the company: they do not leave with it.
    await prisma.loyaltyCampaignEntry.deleteMany({ where: { organizationId: ORG } })
    await prisma.loyaltyCampaignPlayer.deleteMany({ where: { organizationId: ORG } })
    await prisma.loyaltyCampaign.deleteMany({ where: { organizationId: ORG } })
    await prisma.auditLog.deleteMany({ where: { organizationId: ORG } })
    // «Konstruktor» is filmed from an empty program.
    for (const table of [prisma.promoCode, prisma.loyaltyEarnRule, prisma.loyaltyReward, prisma.loyaltyTier]) await table.deleteMany({ where: { organizationId: ORG } })
    await prisma.userPreference.deleteMany({ where: { organizationId: ORG } })
    await prisma.user.deleteMany({ where: { organizationId: ORG } })
    for (const id of [ORG, SENDER]) await prisma.organization.deleteMany({ where: { id } })
    await prisma.organization.create({ data: { id: SENDER, name: "LeadDrive (stand)", slug: "film-sender" } })
    await prisma.channelConfig.create({ data: { organizationId: SENDER, channelType: "whatsapp", configName: "Film", apiKey: "film", phoneNumberId: "pn-film", isActive: true } })
    await prisma.organization.create({
      data: { id: ORG, name: "Nümunə Çay MMC", slug: "numune-cay", plan: "enterprise", modules: { crm: true, sales: true, loyalty: true, settings: true }, features: ["crm", "sales", "loyalty", "settings"], settings: { language: "az", timezone: ZONE, invoice: { defaultCurrency: "AZN" } } },
    })
    for (const person of PEOPLE) {
      await prisma.user.create({ data: { ...person, organizationId: ORG, preferredLanguage: "az", passwordHash: await bcrypt.hash(person.id === AYNUR.userId ? process.env.FILM_SEED_PASSWORD! : `${person.id}-${process.env.FILM_SEED_PASSWORD}`, 10) } })
    }
    // «Bu bölmədə ilk dəfəsiniz» must not stand over the screen being filmed.
    await prisma.userPreference.create({ data: { organizationId: ORG, userId: AYNUR.userId, data: { helpVideoSeen: ["loyalty-campaigns", "loyalty-card", "loyalty-builder"] } } })
  })

  const film = await runWithTenant(ORG, async () => {
    const made = await createCampaign(ORG, AYNUR, {
      name: "Al və Qazan", startsOn: day(-14), endsOn: day(31), collectUntil: day(45), minItems: 3, dailyReceipts: 3, collectNote: "Qəbzi aldığınız mağazada.",
      products: [{ name: "Nümunə çay 100 q", printed: ["CAY NUMUNE 100Q", "ÇAY NÜM. 100"] }, { name: "Nümunə qəhvə 95 q", printed: ["QEHVE NUMUNE 95Q"] }],
      prizes: [{ name: "Simsiz qulaqlıq", total: 20, chance: 200, daily: 1 }, { name: "Termos", total: 150, chance: 1500, daily: 10 }, { name: "Pambıq çanta", total: 600, chance: 3000, daily: 40 }],
      stores: [{ name: "Nur market · Yasamal" }, { name: "Günay market · Xırdalan" }, { name: "Araz · Sumqayıt" }],
    })
    if (made.kind !== "saved") throw new Error(`the campaign was not made: ${JSON.stringify(made)}`)
    const id = made.id
    await stamp(at(15, "16:40"))
    await actOnCampaign(ORG, id, AYNUR, "start", at(14, "09:10"))
    await stamp(at(14, "09:10"))
    const campaign = await prisma.loyaltyCampaign.findFirst({ where: { id, organizationId: ORG } })
    const stores = campaign.stores as Array<{ id: string; name: string }>

    let phone = 2130040
    let number = 1180
    const shopper = async (when: Date, store: number) => {
      phone += 1237
      const own = `${["050", "055", "070"][phone % 3]}${phone}`
      const asked = await requestCampaignCode(ORG, { campaignId: id, storeId: stores[store].id, phone: own, locale: "az" }, when)
      if (asked.kind !== "sent") throw new Error(`no code: ${JSON.stringify(asked)}`)
      const signed = await confirmCampaignCode(ORG, { campaignId: id, phone: own, code, deviceKey: String(phone).padStart(32, "0") }, new Date(when.getTime() + 40_000))
      if (signed.kind !== "in") throw new Error(`not signed in: ${JSON.stringify(signed)}`)
      return { session: signed.session, store }
    }
    const send = async (who: Awaited<ReturnType<typeof shopper>>, when: Date, lines: Line[], look: Receipt["look"] = "sharp", bought = when) => {
      const basket = number % 3 === 0 && look === "sharp" ? [...lines, RIVAL] : lines
      const receipt: Receipt = { store: stores[who.store].name.split(" · ")[0], address: SHELF[who.store].address, when: new Date(bought.getTime() - 20 * 60_000), number: (number += 7), lines: priced(who.store, basket), look }
      next = reading(receipt)
      const sent = await submitReceipt(ORG, { campaignId: id, storeId: stores[who.store].id, session: who.session, bytes: await picture(receipt), type: "image/jpeg" }, when)
      if (sent.kind !== "entry") throw new Error(`the receipt was not taken: ${JSON.stringify(sent)}`)
      return sent.entry
    }

    // Two weeks: more receipts towards the weekend, some refused, most boxes opened.
    const perDay = [4, 6, 5, 7, 9, 12, 11, 6, 7, 8, 10, 13, 12, 7]
    const codes: Array<{ code: string; when: Date }> = []
    for (const [index, count] of perDay.entries()) {
      const ago = perDay.length - index
      for (let i = 0; i < count; i += 1) {
        const when = at(ago, `${String(10 + Math.floor((i * 10) / count)).padStart(2, "0")}:${String((i * 17 + index * 5) % 60).padStart(2, "0")}`)
        const who = await shopper(when, (i + index) % 3)
        const turn = (index * 5 + i) % 13
        const entry = turn === 4 ? await send(who, when, [["CAY NUMUNE 100Q", 1, 3.2, 1], BREAD, SUGAR]) : turn === 9 ? await send(who, when, [TEA, COFFEE], "sharp", at(ago + 30, "15:20")) : await send(who, when, turn % 2 ? [TEA, COFFEE, BREAD] : [["CAY NUMUNE 100Q", 3, 3.2, 1], SUGAR])
        if (entry.state !== "box") continue
        const opened = await openBox(ORG, { campaignId: id, session: who.session, entryId: entry.id }, new Date(when.getTime() + 90_000))
        await stamp(new Date(when.getTime() + 90_000))
        if (opened.kind === "drawn" && opened.entry.code) codes.push({ code: opened.entry.code, when })
      }
    }
    // Most prizes have been handed over; the newest ones wait for their winners.
    for (const [index, prize] of codes.slice(0, -4).entries()) {
      if (index % 4 === 0) continue
      const when = new Date(prize.when.getTime() + 5 * 3_600_000)
      await prizeByCode(ORG, { campaignId: id, code: prize.code, give: true, actor: index % 2 ? RAUF : AYNUR }, when)
      await stamp(when)
    }
    await prisma.$executeRaw`UPDATE "loyalty_campaigns" SET "scans" = 214 WHERE "id" = ${id} AND "organizationId" = ${ORG}`

    // Decided by a person during the two weeks, and three that wait now.
    const old = await send(await shopper(at(3, "12:05"), 0), at(3, "12:10"), [TEA, COFFEE], "blurred")
    await decideEntry(ORG, { campaignId: id, entryId: old.id, actor: RAUF, decision: { approve: true } }, at(3, "13:00"))
    await stamp(at(3, "13:00"))
    await send(await shopper(at(0, "09:12"), 1), at(0, "09:14"), [["QARA CAY NMN YRP", 3, 3.2, 1], BREAD])
    await send(await shopper(at(0, "09:31"), 2), at(0, "09:33"), [["Çay Nümunə 100", 3, 3.2, 1], ["Şəkər", 1, 2.1, 0]], "hand")
    await send(await shopper(at(0, "09:48"), 0), at(0, "09:50"), [TEA, COFFEE], "blurred")

    // Rauf asks for more flasks: the change waits for Aynur.
    const { products, prizes } = campaign
    const asked = await saveCampaign(ORG, id, RAUF, {
      name: campaign.name, startsOn: campaign.startsOn, endsOn: campaign.endsOn, collectUntil: campaign.collectUntil, minItems: campaign.minItems, dailyReceipts: campaign.dailyReceipts, collectNote: campaign.collectNote, products, stores,
      prizes: (prizes as Array<{ name: string; total: number }>).map((prize) => (prize.name === "Termos" ? { ...prize, total: 200 } : prize)),
    }, at(0, "10:05"))
    if (asked.kind !== "proposed") throw new Error(`the change was not proposed: ${JSON.stringify(asked)}`)
    await stamp(at(0, "10:05"))

    // What the shopper's film sends: a receipt with enough products, and one without.
    const shown = async (file: string, lines: Line[]) => {
      const receipt: Receipt = { store: "Nur market", address: SHELF[0].address, when: at(0, "09:58"), number: (number += 7), lines: priced(0, lines) }
      writeFileSync(path.join(DIR, `${file}.jpg`), await picture(receipt))
      return reading(receipt)
    }
    return {
      login: FILM_LOGIN, campaign: id, shopper: `/k/win/${campaignToken(ORG, id, stores[0].id)}`, waiting: codes.at(-1)!.code, winners: codes.length,
      good: await shown("receipt-good", [TEA, COFFEE, BREAD]), few: await shown("receipt-few", [["CAY NUMUNE 100Q", 1, 3.2, 1], BREAD, SUGAR]),
    }
  })
  writeFileSync(path.join(DIR, "film.json"), JSON.stringify(film, null, 2))
  console.log(JSON.stringify({ login: film.login, campaign: film.campaign, winners: film.winners, waiting: film.waiting }))
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
    process.exit(process.exitCode ?? 0)
  })
