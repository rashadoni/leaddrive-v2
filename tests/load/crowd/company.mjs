/**
 * The made-up company of the crowd test (docs: README-crowd.md), the size of a large customer: 140 office people, 60 field
 * agents, boards of 900 tasks, 12 000 messages, 3 000 invoices, a month of the agents' GPS.
 *
 *   DATABASE_URL=<superuser, local> LOAD_PASSWORD=<password> node tests/load/crowd/company.mjs
 *
 * Nobody here exists. Writes only to an empty database on this machine.
 */
import bcrypt from "bcryptjs"
import { PrismaClient } from "@prisma/client"
import { AGENTS, BOARDS, ORG, OFFICE, SLUG, agentId, boardId, customerAt, customerId, emailOf, officeRole, userId } from "./names.mjs"

const url = process.env.DATABASE_URL || ""
const password = process.env.LOAD_PASSWORD || ""
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) throw new Error("DATABASE_URL must be a local database")
if (password.length < 10) throw new Error("LOAD_PASSWORD: ten characters or more")

const db = new PrismaClient({ datasourceUrl: url })
if (await db.organization.count()) throw new Error("the database must be empty")

const now = Date.now(), MIN = 60_000, DAY = 86_400_000
const ago = (ms) => new Date(now - ms)
const today = new Date(new Date(now + 4 * 3_600_000).toISOString().slice(0, 10) + "T00:00:00Z")
const daysBack = (n) => new Date(today.getTime() - n * DAY)
const list = (n, make) => Array.from({ length: n }, (_, i) => make(i))
// The same company in every run: two runs are compared with each other.
let state = 20270101
const random = () => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return state / 0x7fffffff }
const pick = (array) => array[Math.floor(random() * array.length)]
const put = async (model, rows, size = 2000) => { for (let i = 0; i < rows.length; i += size) await db[model].createMany({ data: rows.slice(i, i + size) }) }
const org = { organizationId: ORG }

const FIRST = ["Aynur", "Kamran", "Leyla", "Rauf", "Nigar", "Elçin", "Sevda", "Orxan", "Günel", "Tural"]
const LAST = ["Nümunəli", "Misalova", "Sınaqov", "Örnəkli", "Təcrübəli"]
const person = (i) => `${FIRST[i % 10]} ${LAST[Math.floor(i / 10) % 5]} ${i}`

const names = ["crm", "sales", "boards", "omnichannel", "finance", "mtm", "support", "analytics", "voip", "contracts", "settings"]
await db.organization.create({ data: {
  id: ORG, name: "Nümunə Distribusiya MMC", slug: SLUG, plan: "enterprise", maxUsers: 1000, maxContacts: 100_000,
  features: names, modules: Object.fromEntries(names.map((one) => [one, true])), settings: { language: "az", timezone: "Asia/Baku", invoice: { companyName: "Nümunə Distribusiya MMC", defaultCurrency: "AZN", defaultTaxRate: 0.18 } },
} })
const passwordHash = await bcrypt.hash(password, 4)
await put("user", list(OFFICE, (i) => ({ ...org, id: userId(i), name: person(i), email: emailOf("office", i), passwordHash, role: officeRole(i), preferredLanguage: "az" })))

// Boards
await put("division", list(BOARDS, (i) => ({ ...org, id: boardId(i), key: `BRD${i}`, name: `Lövhə ${i + 1}`, sortOrder: i })))
const STAGES = [["todo", "Yeni"], ["in_progress", "İşdə"], ["review", "Yoxlama"], ["done", "Hazır"]]
await put("boardColumn", list(BOARDS, (i) => STAGES.map(([key, label], n) => ({ ...org, divisionId: boardId(i), key: `c_${key}`, label, sortOrder: n, mapsToStatus: key }))).flat())
const may = { canView: true, canEdit: true, canCreateTask: true, canComment: true, canMoveToTodo: true, canMoveToInProgress: true, canMoveToTesting: true, canMoveToReview: true, canMoveBack: true, canMoveToDone: true }
await put("boardPermission", list(BOARDS, (b) => list(OFFICE, (u) => ({ ...org, userId: userId(u), divisionId: boardId(b), ...may }))).flat())
await put("task", list(BOARDS * 900, (i) => {
  const status = pick(["todo", "todo", "in_progress", "review", "done", "done"]), b = i % BOARDS
  return { ...org, id: `load-task-${i}`, divisionId: boardId(b), taskKey: `BRD${b}-${i}`, title: `Müştəriyə təklif hazırlamaq və razılaşdırmaq ${i}`, description: "Sənədləri yoxlamaq, qiyməti dəqiqləşdirmək və müştəriyə göndərmək. ".repeat(4),
    status, boardColumnKey: `c_${status}`, boardPosition: i, priority: pick(["low", "medium", "high"]), assignedTo: userId(i % OFFICE), createdBy: userId((i * 7) % OFFICE), dueDate: new Date(now + (random() * 40 - 20) * DAY), createdAt: ago(random() * 120 * DAY), ...(status === "done" ? { completedAt: ago(random() * 60 * DAY) } : {}) }
}))

// Customers and sales
await put("company", list(1500, (i) => ({ ...org, id: `load-company-${i}`, name: `Nümunə Market ${i}`, city: "Bakı", phone: `+99412${5000000 + i}` })))
await put("contact", list(5000, (i) => ({ ...org, id: `load-contact-${i}`, fullName: person(i), companyId: `load-company-${i % 1500}`, phone: `+99450${1000000 + i}` })))
await db.pipeline.create({ data: { ...org, id: "load-pipeline", name: "Satış", isDefault: true } })
const DEAL = [["LEAD", "Yeni", 10], ["QUALIFIED", "Uyğun", 30], ["PROPOSAL", "Təklif", 50], ["NEGOTIATION", "Danışıq", 70], ["WON", "Qazanıldı", 100], ["LOST", "Uduzdu", 0]]
await put("pipelineStage", DEAL.map(([name, displayName, probability], n) => ({ ...org, pipelineId: "load-pipeline", name, displayName, probability, sortOrder: n, isWon: name === "WON", isLost: name === "LOST" })))
await put("deal", list(2000, (i) => { const [stage, , probability] = pick(DEAL); return { ...org, name: `Tədarük ${i}`, companyId: `load-company-${i % 1500}`, contactId: `load-contact-${i}`, pipelineId: "load-pipeline", stage, probability, valueAmount: 500 + Math.floor(random() * 20000), currency: "AZN", assignedTo: userId(i % OFFICE), createdAt: ago(random() * 180 * DAY), stageChangedAt: ago(random() * 60 * DAY), expectedClose: new Date(now + random() * 60 * DAY) } }))
await put("lead", list(1000, (i) => ({ ...org, contactName: person(i), companyName: `Yeni Market ${i}`, phone: `+99455${1000000 + i}`, status: pick(["new", "contacted", "qualified", "lost"]), source: pick(["website", "instagram", "referral"]), assignedTo: userId(i % OFFICE), createdAt: ago(random() * 90 * DAY) })))
await put("ticket", list(800, (i) => ({ ...org, ticketNumber: `TK-${1000 + i}`, subject: `Çatdırılma sualı ${i}`, status: pick(["new", "in_progress", "resolved", "closed"]), contactId: `load-contact-${i}`, assignedTo: userId(i % OFFICE), createdAt: ago(random() * 60 * DAY) })))

// Conversations
await db.channelConfig.create({ data: { ...org, id: "load-channel", channelType: "instagram", configName: "numune.market", pageId: "100000000000001", isActive: true } })
await put("socialConversation", list(600, (i) => ({ ...org, id: `load-talk-${i}`, platform: "instagram", externalId: `ig-${i}`, channelConfigId: "load-channel", contactId: `load-contact-${i}`, contactName: person(i), lastMessage: "Salam, çatdırılma nə vaxtdır?", lastMessageAt: ago(i * 7 * MIN), unreadCount: i % 4 ? 0 : 1, assignedTo: i % 3 ? userId(i % OFFICE) : null })))
await put("channelMessage", list(12_000, (i) => {
  const talk = i % 600, back = Math.floor(i / 600), inbound = back % 2 === 0
  return { ...org, id: `load-message-${i}`, channelConfigId: "load-channel", channelType: "instagram", conversationId: `load-talk-${talk}`, contactId: `load-contact-${talk}`, direction: inbound ? "inbound" : "outbound", from: inbound ? `ig-${talk}` : "100000000000001", to: inbound ? "100000000000001" : `ig-${talk}`,
    body: inbound ? "Salam, sifarişim haqqında məlumat ala bilərəm? Çatdırılma nə vaxt olacaq?" : "Salam! Sifarişiniz yoldadır, sabah saat 12-yə qədər çatdırılacaq.", status: inbound && back === 0 && talk % 4 === 0 ? "delivered" : "read", createdAt: ago(talk * 7 * MIN + back * 47 * MIN) }
}))

// Money
await db.bankAccount.create({ data: { ...org, id: "load-bank", accountName: "Əsas hesab", bankName: "Nümunə Bank ASC", currency: "AZN", isDefault: true } })
const paid = (i) => i % 5 !== 0, sum = (i) => 118 + (i % 90) * 23.6
await put("invoice", list(3000, (i) => ({ ...org, id: `load-invoice-${i}`, invoiceNumber: `INV-${10000 + i}`, title: `Mal təchizatı ${i}`, companyId: `load-company-${i % 1500}`, recipientName: `Nümunə Market ${i % 1500}`, status: paid(i) ? "paid" : "sent", currency: "AZN", taxRate: 0.18, subtotal: sum(i) / 1.18, taxAmount: sum(i) - sum(i) / 1.18, totalAmount: sum(i), paidAmount: paid(i) ? sum(i) : 0, balanceDue: paid(i) ? 0 : sum(i), issueDate: ago(i * 0.12 * DAY), dueDate: ago((i * 0.12 - 15) * DAY) })))
await put("invoicePayment", list(3000, (i) => i).filter(paid).map((i) => ({ ...org, id: `load-pay-${i}`, invoiceId: `load-invoice-${i}`, amount: sum(i), currency: "AZN", paymentDate: ago(Math.max(0, i * 0.12 - 5) * DAY) })))
await put("bill", list(600, (i) => ({ ...org, id: `load-bill-${i}`, billNumber: `B-${i}`, vendorName: `Təchizatçı ${i % 40}`, title: `Alış ${i}`, status: i % 3 ? "paid" : "pending", totalAmount: 400 + i, paidAmount: i % 3 ? 400 + i : 0, balanceDue: i % 3 ? 0 : 400 + i, currency: "AZN", issueDate: ago(i * 0.6 * DAY), dueDate: ago((i * 0.6 - 20) * DAY) })))
await put("billPayment", list(600, (i) => i).filter((i) => i % 3).map((i) => ({ ...org, billId: `load-bill-${i}`, amount: 400 + i, currency: "AZN", paymentDate: ago(i * 0.6 * DAY), bankAccountId: "load-bank" })))
await db.bankStatement.create({ data: { ...org, id: "load-statement", bankAccountId: "load-bank", fileName: "numune.csv", fileKey: "load", format: "table", currency: "AZN", lineCount: 2440, addedCount: 2440, periodFrom: ago(360 * DAY), periodTo: ago(DAY), openingBalance: 10_000, closingBalance: 84_000 } })
await put("bankStatementLine", list(3000, (i) => i).filter(paid).map((i) => ({ ...org, bankAccountId: "load-bank", statementId: "load-statement", lineKey: `line-${i}`, bookedAt: ago(Math.max(0, i * 0.12 - 5) * DAY), direction: "in", amount: sum(i), currency: "AZN", counterpartyName: `Nümunə Market ${i % 1500}`, purpose: `INV-${10000 + i} üzrə ödəniş`, status: "done", outcome: "invoice", invoicePaymentId: `load-pay-${i}`, decidedAt: ago(DAY) })))
await put("bankStatementLine", list(40, (i) => ({ ...org, bankAccountId: "load-bank", statementId: "load-statement", lineKey: `wait-${i}`, bookedAt: ago((1 + i % 6) * DAY), direction: i % 2 ? "in" : "out", amount: 90 + i, currency: "AZN", counterpartyName: `Nümunə Market ${i}`, purpose: "Ödəniş", status: "new" })))

// The field
// Everybody who opens the map has a card of their own there, and sees the whole field.
await put("mtmAgent", list(OFFICE, (i) => i).filter((i) => officeRole(i) !== "sales").map((i) => ({ ...org, id: `load-field-${i}`, userId: userId(i), name: person(i), role: i ? "ADMIN" : "MANAGER", status: "ACTIVE" })))
await put("mtmAgent", list(AGENTS, (i) => ({ ...org, id: agentId(i), name: `Agent ${person(i)}`, email: emailOf("agent", i), passwordHash, role: "AGENT", status: "ACTIVE", managerId: "load-field-0", canSelfPublishRoutes: true })))
await put("mtmCustomer", list(900, (i) => ({ ...org, id: customerId(i), name: `Nümunə Aptek ${i}`, objectType: i % 2 ? "PHARMACY" : "CLINIC", status: "ACTIVE", address: `Bakı, Nümunə küçəsi ${i}`, city: "Bakı", ...customerAt(i) })))
await put("mtmCustomerAgentAssignment", list(900, (i) => ({ ...org, customerId: customerId(i), agentId: agentId(i % AGENTS), effectiveFrom: daysBack(90) })))
await put("mtmContact", list(3700, (i) => ({ ...org, id: `load-doctor-${i}`, firstName: FIRST[i % 10], lastName: LAST[i % 5], displayName: person(i), type: "DOCTOR", status: "ACTIVE", specialtyName: pick(["Terapevt", "Kardioloq", "Pediatr"]) })))
await put("mtmContactWorkplace", list(3700, (i) => ({ ...org, contactId: `load-doctor-${i}`, customerId: customerId(i % 900), isPrimary: true })))
await put("mtmContactAgentAssignment", list(3700, (i) => ({ ...org, contactId: `load-doctor-${i}`, agentId: agentId((i % 900) % AGENTS), effectiveFrom: daysBack(90) })))
for (let back = 30; back >= 0; back -= 1) {
  const date = daysBack(back), start = back ? date.getTime() + 5 * 3_600_000 : now - 20 * MIN
  await put("mtmAgentWorkday", list(AGENTS, (a) => ({ ...org, id: `load-day-${back}-${a}`, agentId: agentId(a), workDate: date, startedAt: new Date(start), ...(back ? { status: "COMPLETED", completedAt: new Date(start + 9 * 3_600_000) } : { status: "STARTED" }) })))
  await put("mtmRoute", list(AGENTS, (a) => ({ ...org, id: `load-route-${back}-${a}`, agentId: agentId(a), date, name: "Günün marşrutu", status: back ? "COMPLETED" : "IN_PROGRESS", totalPoints: 10, visitedPoints: back ? 10 : 0, publishedAt: new Date(start) })))
  const stops = list(AGENTS, (a) => list(10, (s) => ({ a, s, c: a + AGENTS * ((s + back) % 15) }))).flat()
  await put("mtmRoutePoint", stops.map(({ a, s, c }) => ({ ...org, id: `load-stop-${back}-${a}-${s}`, routeId: `load-route-${back}-${a}`, customerId: customerId(c), orderIndex: s, status: back ? "VISITED" : "PENDING" })))
  if (!back) continue
  await put("mtmVisit", stops.map(({ a, s, c }) => { const at = start + s * 50 * MIN, here = customerAt(c); return { ...org, agentId: agentId(a), customerId: customerId(c), routeId: `load-route-${back}-${a}`, routePointId: `load-stop-${back}-${a}-${s}`, status: "CHECKED_OUT", checkInAt: new Date(at), checkOutAt: new Date(at + 20 * MIN), duration: 20, checkInLat: here.latitude, checkInLng: here.longitude } }))
  await put("mtmAgentLocation", list(AGENTS, (a) => list(60, (p) => { const here = customerAt(a + AGENTS * (Math.floor(p / 6) % 15)); return { ...org, agentId: agentId(a), workdayId: `load-day-${back}-${a}`, latitude: here.latitude + random() * 0.002, longitude: here.longitude + random() * 0.002, accuracy: 12, recordedAt: new Date(start + p * 9 * MIN) } })).flat(), 4000)
}
await put("mtmAgentLatestLocation", list(AGENTS, (a) => ({ ...org, agentId: agentId(a), ...customerAt(a), accuracy: 12, recordedAt: ago(MIN) })))
await put("notification", list(OFFICE * 40, (i) => ({ ...org, userId: userId(i % OFFICE), type: "info", title: "Yeni tapşırıq", message: `Tapşırıq ${i}`, entityType: "task", entityId: `load-task-${i}`, isRead: i % 3 > 0, createdAt: ago(i * MIN) })))
await db.$executeRawUnsafe("ANALYZE")
console.log("company:", Object.fromEntries(await Promise.all(["user", "task", "channelMessage", "invoice", "mtmContact", "mtmVisit", "mtmAgentLocation"].map(async (one) => [one, await db[one].count()]))))
await db.$disconnect()
