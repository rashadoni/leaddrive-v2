/**
 * The local stand of the film «demo-campaigns»: the organization `demo` with the made-up team of the demonstration, and
 * — after scripts/seeds/demo-journey-clips.mjs has written its campaigns — the letter the sent campaign went out with.
 *   demo-campaign-film-seed.ts org      before demo-journey-clips.mjs --slug=demo
 *   demo-campaign-film-seed.ts letter   after it
 * Writes to a database on localhost only. FILM_SEED_PASSWORD — the password of the film's user.
 */
import bcrypt from "bcryptjs"
import { prisma } from "../../src/lib/prisma"
import { runWithRlsBypass } from "../../src/lib/rls-context"

const host = new URL(process.env.DATABASE_URL ?? "").hostname
if (!["localhost", "127.0.0.1"].includes(host)) throw new Error(`the film's stand is local, not ${host}`)
const step = process.argv[2]
const LETTER = "Payız kolleksiyası"
const MODULES = ["crm", "sales", "boards", "marketing", "campaigns", "omnichannel", "tasks", "settings", "support", "analytics"]

async function organization() {
  if (await prisma.organization.findUnique({ where: { slug: "demo" } })) return
  const password = process.env.FILM_SEED_PASSWORD
  if (!password) throw new Error("FILM_SEED_PASSWORD: the password of the film's user")
  const org = await prisma.organization.create({
    data: {
      name: "Demo Mebel", slug: "demo", plan: "enterprise", features: MODULES,
      modules: Object.fromEntries(MODULES.map((name) => [name, true])), settings: { language: "az", timezone: "Asia/Baku" },
    },
  })
  const passwordHash = await bcrypt.hash(password, 10)
  const team: [string, string, string, string][] = [
    ["Demo İstifadəçi", "rehber@demo-mebel.example", "admin", passwordHash],
    ["Aynur Həsənli", "aynur@demo-mebel.example", "sales", "-"],
    ["Tural Kərimov", "tural@demo-mebel.example", "sales", "-"],
    ["Səbinə Rzayeva", "sebine@demo-mebel.example", "manager", "-"],
  ]
  for (const [name, email, role, hash] of team) {
    await prisma.user.create({ data: { organizationId: org.id, name, email, role, isActive: true, passwordHash: hash, preferredLanguage: "az" } })
  }
  await prisma.pipeline.create({ data: { organizationId: org.id, name: "Satış", isDefault: true, sortOrder: 0 } })
}

async function letter() {
  const org = await prisma.organization.findUniqueOrThrow({ where: { slug: "demo" } })
  await prisma.emailTemplate.deleteMany({ where: { organizationId: org.id, name: LETTER } })
  const template = await prisma.emailTemplate.create({
    data: {
      organizationId: org.id, name: LETTER, language: "az", subject: "Payız kolleksiyası gəldi: divanlara 12 ay hissə-hissə ödəniş",
      htmlBody: "<h2>Payız kolleksiyası gəldi</h2><p>Salam! Yeni divan və kreslolar artıq sərgi salonundadır. Ödənişi 12 aya bölmək olar.</p><p>Şənbə və bazar günü saat 10-dan 20-yə qədər gözləyirik.</p>",
    },
  })
  const { count } = await prisma.campaign.updateMany({ where: { organizationId: org.id, type: "email", status: "sent" }, data: { templateId: template.id } })
  if (count === 0) throw new Error("no sent campaign: run scripts/seeds/demo-journey-clips.mjs --slug=demo first")
}

const run = { org: organization, letter }[step as "org" | "letter"]
if (!run) throw new Error("say which step: org or letter")
runWithRlsBypass(run).then(() => prisma.$disconnect(), (error) => { console.error(error); process.exit(1) })
