/**
 * The example company of the loyalty program's help films («Panel», «Kassa», «Müştəri kartı necə alır», «Səviyyələr»,
 * «Xal qaydaları», «Promo kodlar»): a made-up coffee house in Baku with made-up guests. Nothing here is a customer's.
 *
 * Two months of the program go through the till's own functions — each purchase priced, awarded and written as the
 * till writes it, each reward handed over — and are then moved to their own day, so the panel's figures are the
 * module's, not typed here. No WhatsApp message leaves: this file sends none, and the stand answers Meta itself
 * (loyalty-campaign-film-hook.cjs).
 *
 *   DATABASE_URL=postgresql://…/stand FILM_DIR=<folder> FILM_SEED_PASSWORD=… npx tsx scripts/help-video/loyalty-program-film-seed.ts
 *
 * Writes only to a database on this computer. Run it again and the company is made anew. <FILM_DIR>/program.json
 * tells the scenarios who comes to the till and the address of the join page.
 */
import { randomUUID } from "node:crypto"
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import bcrypt from "bcryptjs"
import { prisma } from "../../src/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "../../src/lib/rls-context"
import { cardToken } from "../../src/lib/loyalty/card-link"
import { joinAdminState } from "../../src/lib/loyalty/self-join-store"
import { claimReward } from "../../src/lib/loyalty/till"
import { commitTillPurchase } from "../../src/lib/loyalty/till-purchase-store"
import { LOYALTY_TEMPLATE_NAMES } from "../../src/lib/loyalty/whatsapp-templates"

const ORG = "org-film-qehve-evi"
const SENDER = "org-film-sender"
export const PROGRAM_LOGIN = "sevda@qehve-evi.example"
const DIR = process.env.FILM_DIR ?? ""
const DAY = 86_400_000
const now = new Date()
/** The film's clock: `days` ago at that hour in Baku (UTC+4, no daylight saving). */
const at = (days: number, clock: string) => {
  const day = new Date(now.getTime() - days * DAY + 4 * 3_600_000).toISOString().slice(0, 10)
  return new Date(Date.parse(`${day}T${clock}:00+04:00`))
}

const SEVDA = "film-p-sevda"
const ORXAN = "film-p-orxan"
const LALE = "film-p-lale"
const PEOPLE = [
  { id: SEVDA, name: "Sevda Kərimova", role: "admin", email: PROGRAM_LOGIN },
  { id: ORXAN, name: "Orxan Nəbiyev", role: "sales", email: "orxan@qehve-evi.example" },
  { id: LALE, name: "Lalə Quliyeva", role: "sales", email: "lale@qehve-evi.example" },
]
/** The guests, and how often each one comes. */
const GUESTS: Array<[name: string, everyDays: number, spends: number]> = [
  ["Səidə Əliyeva", 3, 26], ["Tural Həsənov", 4, 31], ["Nigar Məmmədli", 4, 18], ["Elçin Abbasov", 5, 42], ["Günel Rzayeva", 5, 15],
  ["Fərid Babayev", 6, 22], ["Aytən Cəfərova", 6, 34], ["Murad Quliyev", 7, 19], ["Ləman Hüseynova", 7, 27], ["Rəşad Vəliyev", 8, 12],
  ["Aysel İbrahimova", 9, 24], ["Kamran Səfərov", 9, 38], ["Zeynəb Orucova", 10, 16], ["Emin Şirinov", 11, 21], ["Könül Nağıyeva", 12, 29],
  ["Vüsal Məlikov", 13, 14], ["Türkan Əsgərova", 14, 33], ["Samir Hacıyev", 16, 17], ["Pərvanə Süleymanova", 60, 25], ["Anar Kazımov", 60, 20],
  ["Mədinə Bağırova", 60, 13], ["İlqar Mustafayev", 60, 36],
]

const reading = (seed: number) => (((seed * 48271) % 2147483647) % 1000) / 1000

/** Rows written just now belong to that moment of the film's two months. */
async function stamp(when: Date) {
  const where = { organizationId: ORG, createdAt: { gte: now } }
  for (const table of [prisma.loyaltyTransaction, prisma.loyaltyTillPurchase, prisma.loyaltyRedemption, prisma.loyaltyAccount, prisma.promoCodeRedemption]) {
    await table.updateMany({ where, data: { createdAt: when } }).catch((error: unknown) => {
      // A redemption of a promo code carries its own date column.
      if (table !== prisma.promoCodeRedemption) throw error
    })
  }
}

function guard() {
  const host = new URL(process.env.DATABASE_URL ?? "postgresql://missing").hostname
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error(`refusing to write the film's example company to ${host}`)
  if (!DIR) throw new Error("FILM_DIR is required")
  if ((process.env.FILM_SEED_PASSWORD ?? "").length < 10) throw new Error("FILM_SEED_PASSWORD (10 characters or more) is required: the recorder logs in with it")
}

async function company() {
  // A stand made by `db push` has no key from these tables to the company: they do not leave with it.
  for (const table of [
    prisma.loyaltyTillPurchase, prisma.loyaltyRedemption, prisma.loyaltyWhatsAppMessage, prisma.loyaltyTillCode, prisma.loyaltyTransaction, prisma.loyaltyAccount,
    prisma.promoCodeRedemption, prisma.promoCode, prisma.loyaltyEarnRule, prisma.loyaltyReward, prisma.loyaltyTier, prisma.loyaltyJoinCode, prisma.auditLog, prisma.contact, prisma.whatsAppTemplate, prisma.channelConfig,
  ]) await table.deleteMany({ where: { organizationId: ORG } })
  await prisma.userPreference.deleteMany({ where: { organizationId: ORG } })
  await prisma.user.deleteMany({ where: { organizationId: ORG } })
  await prisma.organization.deleteMany({ where: { id: ORG } })
  if (!(await prisma.organization.findUnique({ where: { id: SENDER } }))) {
    await prisma.organization.create({ data: { id: SENDER, name: "LeadDrive (stand)", slug: "film-sender" } })
    await prisma.channelConfig.create({ data: { organizationId: SENDER, channelType: "whatsapp", configName: "Film", apiKey: "film", phoneNumberId: "pn-film", isActive: true } })
  }
  await prisma.organization.create({
    data: {
      id: ORG, name: "Nümunə Qəhvə Evi", slug: "qehve-evi", plan: "enterprise",
      modules: { crm: true, sales: true, loyalty: true, settings: true, omnichannel: true }, features: ["crm", "sales", "loyalty", "settings", "omnichannel"],
      settings: { language: "az", timezone: "Asia/Baku", invoice: { defaultCurrency: "AZN" }, loyaltyTill: { pointValue: "0.05" }, loyaltyGuard: { rewardCode: true }, loyaltyJoin: { enabled: true } },
    },
  })
  for (const person of PEOPLE) {
    await prisma.user.create({ data: { ...person, organizationId: ORG, preferredLanguage: "az", passwordHash: await bcrypt.hash(process.env.FILM_SEED_PASSWORD!, 10) } })
  }
  // «Bu bölmədə ilk dəfəsiniz» must not stand over the screen being filmed.
  await prisma.userPreference.create({ data: { organizationId: ORG, userId: SEVDA, data: { helpVideoSeen: ["loyalty-card", "loyalty-builder", "loyalty-dashboard", "loyalty-pos", "loyalty-tiers", "loyalty-earn-rules", "loyalty-promo-codes"] } } })
  const number = await prisma.channelConfig.create({
    data: { organizationId: ORG, channelType: "whatsapp", configName: "Nümunə Qəhvə Evi", apiKey: "film", accessToken: "film", phoneNumber: "+994 12 000 00 00", phoneNumberId: "pn-qehve", businessAccountId: "waba-qehve", isActive: true },
  })
  for (const name of Object.values(LOYALTY_TEMPLATE_NAMES)) {
    for (const language of ["az", "ru", "en"]) {
      await prisma.whatsAppTemplate.create({ data: { organizationId: ORG, channelConfigId: number.id, name, language, status: "APPROVED", category: "UTILITY", metaTemplateId: `film-${name}-${language}` } as never })
    }
  }
  await prisma.$executeRaw`UPDATE "organizations" SET "settings" = jsonb_set("settings", '{loyaltyWhatsApp}', ${JSON.stringify({ enabled: true, channelConfigId: number.id, enabledAt: at(60, "09:00").toISOString() })}::jsonb) WHERE "id" = ${ORG}`
}

async function main() {
  guard()
  mkdirSync(DIR, { recursive: true })
  await runWithRlsBypass(company)

  const film = await runWithTenant(ORG, async () => {
    const own = { organizationId: ORG, createdBy: SEVDA }
    for (const [code, name, minLifetimePoints, multiplier] of [["bronze", "Bürünc", 0, 1], ["silver", "Gümüş", 200, 1.1], ["gold", "Qızıl", 500, 1.25]] as const) {
      await prisma.loyaltyTier.create({ data: { ...own, code, name, minLifetimePoints, multiplier } })
    }
    await prisma.loyaltyEarnRule.create({ data: { ...own, name: "Hər alışa görə xal", trigger: "purchase", pointsRate: 1, priority: 0 } })
    await prisma.loyaltyEarnRule.create({ data: { ...own, name: "Qeydiyyat hədiyyəsi", trigger: "signup", pointsFlat: 20, applyTierMultiplier: false } })
    const rewards = []
    for (const [name, description, pointsCost] of [["Pulsuz qəhvə", "İstənilən ölçü", 60], ["Hədiyyə desert", "Günün deserti", 120], ["Termofincan", "Nümunə Qəhvə Evi fincanı", 400]] as const) {
      rewards.push(await prisma.loyaltyReward.create({ data: { ...own, name, description, pointsCost } }))
    }
    await prisma.promoCode.create({ data: { ...own, code: "SEHER10", description: "Səhər qəhvəsinə endirim", discountType: "percentage", discountValue: 10, validUntil: new Date(now.getTime() + 30 * DAY) } })
    await prisma.promoCode.create({ data: { ...own, code: "DOSTUM5", description: "Dostunu gətirənə", discountType: "fixed", discountValue: 5, currency: "AZN", minOrderAmount: 20, perCustomerLimit: 1 } })

    const guests = []
    for (const [index, [name, every, spends]] of GUESTS.entries()) {
      const contact = await prisma.contact.create({ data: { organizationId: ORG, fullName: name, phone: `+99450${2200100 + index * 1317}`, source: "loyalty" } })
      guests.push({ id: contact.id as string, name, every, spends, seed: index + 3 })
    }
    // Each guest's visits, oldest first: the till refuses a sixth award to one card in a day, and prices by the balance of that moment.
    const visits = guests.flatMap((guest) => {
      const days: number[] = []
      if (guest.every >= 60) days.push(47 - (guest.seed % 5), 39 - (guest.seed % 4))
      // The last ones came to the coffee house only this month: the panel's chart has both of its colours.
      else for (let day = guest.seed > 14 ? 22 - (guest.seed % 5) * 4 : 56 - (guest.seed % 9); day >= 1; day -= Math.max(2, Math.round(guest.every * (0.7 + reading(guest.seed * 31 + day) * 0.7)))) days.push(day)
      return days.map((day) => ({ guest, day, clock: `${String(8 + Math.floor(reading(guest.seed * 97 + day) * 12)).padStart(2, "0")}:${String(Math.floor(reading(guest.seed * 53 + day) * 60)).padStart(2, "0")}` }))
    }).sort((a, b) => at(b.day, b.clock).getTime() > at(a.day, a.clock).getTime() ? -1 : 1)
    let bought = 0
    const buy = async (guest: { id: string; spends: number; seed: number }, when: Date, promo: string | null = null) => {
      bought += 1
      const amount = Math.round((guest.spends * (0.6 + reading(guest.seed * 11 + bought) * 0.9)) * 10) * 10
      const made = await commitTillPurchase({
        orgId: ORG, contactId: guest.id, amountCents: amount, promoText: promo, pointsWanted: 0, now: when,
        userId: bought % 3 ? ORXAN : LALE, role: "sales", requestKey: randomUUID(), confirmation: null, typedCode: null, codeSecret: null,
      })
      if (!made.done) throw new Error(`the purchase was refused: ${JSON.stringify(made)}`)
      await stamp(when)
    }
    for (const visit of visits) await buy(visit.guest, at(visit.day, visit.clock), reading(visit.guest.seed * 7 + visit.day) > 0.88 ? "SEHER10" : null)

    // Rewards taken: most with the guest's code, one the administrator gave without it.
    const give = async (guest: (typeof guests)[number], reward: { id: string }, when: Date, confirmation: "code" | "admin") => {
      const given = await prisma.$transaction((tx: Parameters<typeof claimReward>[0]) => claimReward(tx, reward.id, { orgId: ORG, contactId: guest.id, origin: "till", issuedBy: confirmation === "admin" ? SEVDA : ORXAN, confirmation, now: when }))
      if (!given.ok) throw new Error(`the reward was refused: ${JSON.stringify(given)}`)
      await stamp(when)
    }
    await give(guests[1], rewards[0], at(18, "11:20"), "code")
    await give(guests[3], rewards[1], at(12, "18:05"), "code")
    await give(guests[6], rewards[0], at(8, "09:40"), "code")
    await give(guests[2], rewards[0], at(5, "10:15"), "code")
    await give(guests[8], rewards[1], at(2, "17:30"), "admin")
    // This morning at the till.
    for (const [index, clock] of [[9, "08:25"], [4, "08:52"], [12, "09:14"]] as const) await buy(guests[index], at(0, clock))

    // Known to the company, without a card yet: the card opens with the first purchase in the film.
    await prisma.contact.create({ data: { organizationId: ORG, fullName: "Kənan İsmayılov", phone: "+994505550142", source: "manual" } })
    const accounts: Array<{ id: string; contactId: string; points: number; cardLinkVersion: number }> = await prisma.loyaltyAccount.findMany({ where: { organizationId: ORG } })
    const seide = accounts.find((row) => row.contactId === guests[0].id)!
    const join = await joinAdminState(ORG)
    return {
      login: PROGRAM_LOGIN, members: accounts.length, purchases: bought, seidePhone: "050 220 01 00", seidePoints: seide.points,
      seideCard: cardToken(seide.id, seide.cardLinkVersion), join: join.url ? new URL(join.url).pathname : null,
    }
  })
  writeFileSync(path.join(DIR, "program.json"), JSON.stringify(film, null, 2))
  console.log(JSON.stringify({ ...film, seideCard: Boolean(film.seideCard) }))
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
