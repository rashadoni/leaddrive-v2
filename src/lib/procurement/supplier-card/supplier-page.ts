/** `/supplier/papers/<token>`: a supplier sends the papers they were asked for. No account; the token opens nothing but their own papers. */
import { prisma, logAudit } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { buyerOf, dayOf } from "@/lib/procurement/company"
import type { IncomingFile } from "@/lib/procurement/files"
import { TOKEN_SHAPE, inquiryLang } from "@/lib/procurement/inquiry/rules"
import { notifyProcurement, purchasersOf } from "@/lib/procurement/notify"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { isAsked, paperState, type PaperKind, type PapersView } from "./rules"
import { factsOf, putPaper } from "./store"

type Card = { organizationId: string; supplierId: string; papersLang: string; papersOpenedAt: Date | null; papersAskedById: string | null }
async function cardOf(token: string): Promise<Card | null> {
  if (!TOKEN_SHAPE.test(token)) return null
  return runWithRlsBypass(() => prisma.procurementSupplier.findUnique({ where: { papersToken: token }, select: { organizationId: true, supplierId: true, papersLang: true, papersOpenedAt: true, papersAskedById: true } }))
}
type Paper = Parameters<typeof factsOf>[0]

export async function readPapers(token: string, options: { countOpen: boolean; now?: Date }): Promise<PapersView | null> {
  const now = options.now ?? new Date(), card = await cardOf(token)
  return card && await runWithTenant(card.organizationId, async () => {
    const { organizationId: orgId, supplierId } = card
    const [organization, supplier, person, papers] = await Promise.all([
      prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { name: true, settings: true } }), prisma.company.findFirst({ where: { id: supplierId, organizationId: orgId }, select: { name: true } }),
      card.papersAskedById ? prisma.user.findFirst({ where: { id: card.papersAskedById, organizationId: orgId, isActive: true }, select: { name: true, email: true, phone: true } }) : null,
      prisma.procurementSupplierPaper.findMany({ where: { organizationId: orgId, supplierId }, orderBy: { createdAt: "asc" } }) as Promise<Paper[]>,
    ])
    const files: { id: string; originalName: string; paperId: string | null }[] = await prisma.procurementFile.findMany({ where: { organizationId: orgId, paperId: { in: papers.map((one) => one.id) }, uploadedById: null }, orderBy: { createdAt: "desc" }, select: { id: true, originalName: true, paperId: true } })
    if (options.countOpen && !card.papersOpenedAt) await prisma.procurementSupplier.updateMany({ where: { organizationId: orgId, supplierId, papersOpenedAt: null }, data: { papersOpenedAt: now } })
    const own = buyerOf(organization), today = dayOf(now, organizationTimezone(organization.settings) ?? "Asia/Baku")
    return {
      buyer: { name: own.name, phone: person?.phone ?? own.phone, email: person?.email ?? own.email, person: person?.name ?? null }, supplier: supplier?.name ?? "", lang: inquiryLang(card.papersLang), today,
      // What the company put there itself is its own; the supplier sees what was asked of them and what they sent.
      papers: papers.flatMap((one) => {
        const facts = factsOf(one), asked = isAsked(facts, today), file = files.find((own) => own.paperId === one.id)
        return !asked && !one.bySupplier ? [] : [{ id: one.id, kind: one.kind as PaperKind, name: one.name, asked, state: paperState(facts, today), validUntil: facts.validUntil, refusedReason: facts.refusedReason, file: file ? { id: file.id, name: file.originalName } : null }]
      }),
    }
  })
}

export type PaperOutcome = { ok: true } | { ok: false; code: "INVALID" | "DAY" | "TOO_MANY" | "ACCEPTED" }
export async function sendPaper(token: string, paperId: string, validUntil: string, file: IncomingFile, now = new Date()): Promise<PaperOutcome> {
  const card = await cardOf(token)
  const outcome = card && await runWithTenant(card.organizationId, async (): Promise<PaperOutcome> => {
    const { organizationId: orgId, supplierId } = card
    const [organization, paper, supplier] = await Promise.all([
      prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { settings: true } }), prisma.procurementSupplierPaper.findFirst({ where: { id: paperId, organizationId: orgId, supplierId } }) as Promise<Paper | null>,
      prisma.company.findFirst({ where: { id: supplierId, organizationId: orgId }, select: { name: true } }),
    ])
    if (!paper) return { ok: false, code: "INVALID" }
    const today = dayOf(now, organizationTimezone(organization.settings) ?? "Asia/Baku")
    if (validUntil && (!/^\d{4}-\d{2}-\d{2}$/.test(validUntil) || Number.isNaN(Date.parse(`${validUntil}T00:00:00Z`)) || validUntil < today)) return { ok: false, code: "DAY" }
    // A paper the company has taken is not changed behind its back.
    if (paper.acceptedAt && !isAsked(factsOf(paper), today)) return { ok: false, code: "ACCEPTED" }
    if (await putPaper(orgId, paper.id, file, { validUntil: validUntil || null, userId: null, now }) === "TOO_MANY") return { ok: false, code: "TOO_MANY" }
    logAudit(orgId, "file_added", "company", supplierId, supplier?.name ?? "—", { newValue: { by: "supplier", paper: paper.name || paper.kind } })
    // Said once when nothing more is asked for, not with every file.
    const rest = (await prisma.procurementSupplierPaper.findMany({ where: { organizationId: orgId, supplierId } }) as Paper[]).filter((one) => isAsked(factsOf(one), today)).length
    if (rest === 0) await notifyProcurement({ orgId, recipients: [card.papersAskedById, ...(card.papersAskedById ? [] : await purchasersOf(orgId))], entityType: "procurement_supplier", entityId: supplierId, event: { kind: "paper.sent", supplier: supplier?.name ?? "—" } })
    return { ok: true }
  })
  return outcome ?? { ok: false, code: "INVALID" }
}
