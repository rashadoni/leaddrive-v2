/**
 * One contract document (src/lib/clm/contract-documents.ts).
 *
 * GET    — the document, its lines and the facts its text names.
 * PUT    — a draft's date, period, VAT rate, note and lines (all lines at once); a protocol's
 *          sections, payment schedule and monthly invoice day (src/lib/clm/payment-schedule.ts);
 *          an amendment's kind of change, its day, new last day or clause (src/lib/clm/contract-amendment.ts).
 *          Anything but a draft is refused: what went to signing is what is signed.
 * DELETE — cancels a draft. The row stays: its number is not reused, and
 *          the chain shows it was cancelled.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission, type Role } from "@/lib/permissions"
import { documentTotals, lineAmount } from "@/lib/clm/contract-documents"
import {
  DOCUMENT_SELECT,
  LINE_SELECT,
  STAGE_SELECT,
  documentFacts,
  documentRow,
  lineRow,
  loadContractForDocuments,
  loadInvoiceSettings,
  protocolTerms,
  type StageRead,
} from "@/lib/clm/contract-documents-server"
import {
  LINE_SECTIONS,
  MAX_BILLING_DAY,
  MAX_PAYMENT_DAYS,
  MAX_STAGES,
  STAGE_TRIGGERS,
  discountsOf,
  discountsToStore,
  protocolTotals,
  scheduleProblem,
  sectionTotals,
  stageAmounts,
  stageState,
} from "@/lib/clm/payment-schedule"
import { CHANGE_KINDS, MAX_CLAUSE_CHARS, changeKindValue, changeKindsOf, type ChangeKind } from "@/lib/clm/contract-amendment"
import { DOCUMENT_COPY_PURPOSE, paperSignerUserId } from "@/lib/clm/paper-signature"
import { factsToPrint } from "@/lib/clm/document-snapshot"
import { amendableProtocol, amendmentBase, amendmentReadiness, openLinesAmendment } from "@/lib/clm/contract-amendment-server"

type Params = { params: Promise<{ id: string; docId: string }> }

async function loadDocument(orgId: string, contractId: string, docId: string) {
  return prisma.contractDocument.findFirst({
    where: { id: docId, contractId, organizationId: orgId },
    select: {
      ...DOCUMENT_SELECT,
      signedFacts: true,
      lines: { orderBy: { position: "asc" }, select: LINE_SELECT },
      paymentStages: { orderBy: { position: "asc" }, select: STAGE_SELECT },
      // Signed on paper: its scan (…/paper-signature).
      files: { where: { purpose: DOCUMENT_COPY_PURPOSE }, orderBy: { createdAt: "desc" }, take: 1, select: { fileName: true, originalName: true } },
    },
  })
}

type LoadedDocument = NonNullable<Awaited<ReturnType<typeof loadDocument>>>
type LineRead = Parameters<typeof lineRow>[0] & { id: string; position: number; baseLineId?: string | null }

/** A line as the editor reads it; an amendment's line names the protocol line it changes. */
const lineView = (kind: string) => (l: LineRead) => ({
  id: l.id,
  position: l.position,
  ...lineRow(l),
  ...(kind === "amendment" ? { baseLineId: l.baseLineId ?? null } : {}),
})

/** An amendment as its editor shows it: the protocol it changes, the contract's dates, what still keeps it from signing. */
async function amendmentView(orgId: string, contractId: string, doc: LoadedDocument) {
  const [base, contract, problem] = await Promise.all([
    amendmentBase(prisma, orgId, doc.baseDocumentId),
    prisma.contract.findFirst({ where: { id: contractId, organizationId: orgId }, select: { startDate: true, endDate: true } }),
    amendmentReadiness(prisma, orgId, contractId, doc),
  ])
  return {
    base,
    contractStart: contract?.startDate ?? null,
    contractEnd: contract?.endDate ?? null,
    problem,
  }
}

/**
 * The payment schedule as the protocol page shows it: each share's sum and where it stands
 * (src/lib/clm/payment-schedule.ts). Invoices are named only to whoever reads invoices.
 */
async function scheduleView(orgId: string, contractId: string, doc: LoadedDocument, role: Role) {
  const canSeeInvoices = checkPermission(role, "invoices", "read")
  if (doc.kind !== "price_protocol") return null
  const lines = doc.lines.map(lineRow)
  const terms = protocolTerms(doc)
  const vatRate = Number(doc.vatRate) || 0
  // Each section after its own discount: the shares are of what is paid (src/lib/clm/payment-schedule.ts).
  const totals = sectionTotals(lines, vatRate, discountsOf(doc))
  const amounts = stageAmounts(totals.one_time, terms.stages.map((s) => s.percent))
  const signedAct = terms.stages.some((s) => s.trigger === "act")
    ? (await prisma.contractDocument.count({ where: { organizationId: orgId, contractId, kind: "acceptance_act", status: "signed" } })) > 0
    : false
  return {
    sections: totals,
    billingDay: doc.billingDay,
    paymentDays: doc.paymentDays,
    billedMonth: doc.billedMonth,
    /** May this person invoice a share — the share's route asks the same. */
    canInvoice: checkPermission(role, "invoices", "write") && checkPermission(role, "contracts", "write"),
    stages: (doc.paymentStages as StageRead[]).map((stage, i) => ({
      id: stage.id,
      percent: Number(stage.percent),
      trigger: stage.trigger,
      eventText: stage.eventText,
      eventAt: stage.eventAt,
      amount: amounts[i],
      state: stageState({ trigger: stage.trigger as "signed" | "event" | "act", invoice: stage.invoice }, { protocolSigned: doc.status === "signed", signedAct }),
      invoice: canSeeInvoices && stage.invoice ? { id: stage.invoice.id, invoiceNumber: stage.invoice.invoiceNumber, status: stage.invoice.status } : null,
    })),
  }
}

export const GET = withRlsAuth("contracts", "read", async (_req, { orgId, role }, { params }: Params) => {
  const { id: contractId, docId } = await params
  try {
    const [doc, contract, settings] = await Promise.all([
      loadDocument(orgId, contractId, docId),
      loadContractForDocuments(orgId, contractId),
      loadInvoiceSettings(orgId),
    ])
    if (!doc || !contract) return NextResponse.json({ error: "Not found" }, { status: 404 })
    // The snapshot is read, not shown as a field: `facts` below is what the document names.
    const { signedFacts, ...row } = doc
    return NextResponse.json({
      success: true,
      data: {
        ...documentRow(row),
        lines: doc.lines.map(lineView(doc.kind)),
        // Out for signing or signed: the facts its text was frozen with (src/lib/clm/document-snapshot.ts).
        facts: factsToPrint({ status: doc.status, signedFacts }, documentFacts(doc, contract, settings)),
        contract: { id: contract.id, contractNumber: contract.contractNumber, title: contract.title, status: contract.status },
        schedule: await scheduleView(orgId, contractId, doc, role),
        // `amendment` is the relation (the amendment a protocol came from); the editor's view is its own key.
        amendmentView: doc.kind === "amendment" ? await amendmentView(orgId, contractId, doc) : null,
        paperSigned:
          doc.signedAt && paperSignerUserId(doc.signedBy) ? { signedAt: doc.signedAt, scan: (doc.files as Array<{ fileName: string; originalName: string }> | undefined)?.[0] ?? null } : null,
      },
    })
  } catch (e) {
    console.error("[contracts/:id/documents/:docId GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .transform((v) => new Date(`${v}T00:00:00Z`))

const lineSchema = z.object({
  productId: z.string().max(64).nullable().optional(),
  name: z.string().trim().min(1).max(500),
  unit: z.string().trim().max(40).nullable().optional(),
  quantity: z.number().finite().min(0).max(1e9).nullable(),
  unitPrice: z.number().finite().min(0).max(1e12),
  section: z.enum(LINE_SECTIONS).nullable().optional(),
  /** An amendment's line: the protocol line it changes. */
  baseLineId: z.string().max(64).nullable().optional(),
})

const stageSchema = z.object({
  percent: z.number().finite(),
  trigger: z.enum(STAGE_TRIGGERS),
  eventText: z.string().trim().max(300).nullable().optional(),
})

const putSchema = z
  .object({
    documentDate: day.optional(),
    validFrom: day.nullable().optional(),
    validTo: day.nullable().optional(),
    vatRate: z.number().min(0).max(1).optional(),
    note: z.string().max(2000).nullable().optional(),
    lines: z.array(lineSchema).max(500).optional(),
    stages: z.array(stageSchema).max(MAX_STAGES).optional(),
    billingDay: z.number().int().min(1).max(MAX_BILLING_DAY).nullable().optional(),
    paymentDays: z.number().int().min(0).max(MAX_PAYMENT_DAYS).optional(),
    /** A protocol in sections: each section's discount, percent (0 — none). */
    discounts: z.object({ one_time: z.number().finite().min(0).max(100), monthly: z.number().finite().min(0).max(100) }).optional(),
    // An amendment (src/lib/clm/contract-amendment.ts).
    changeKind: z.enum(CHANGE_KINDS).optional(),
    // What it changes, several at once (owner 2026-12-20): wins over changeKind.
    changes: z.array(z.enum(CHANGE_KINDS)).min(1).max(CHANGE_KINDS.length).optional(),
    newEndDate: day.nullable().optional(),
    clauseText: z.string().max(MAX_CLAUSE_CHARS).nullable().optional(),
  })
  .strict()

export const PUT = withRlsAuth("contracts", "write", async (req, { orgId, userId }, { params }: Params) => {
  const { id: contractId, docId } = await params
  const parsed = putSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  const input = parsed.data
  if (input.validFrom && input.validTo && input.validTo < input.validFrom) {
    return NextResponse.json({ error: "The period ends before it starts", code: "INVALID_PERIOD" }, { status: 400 })
  }

  try {
    const current = await loadDocument(orgId, contractId, docId)
    if (!current) return NextResponse.json({ error: "Not found" }, { status: 404 })
    if (current.status !== "draft") {
      return NextResponse.json({ error: "Only a draft is edited", code: "NOT_DRAFT", status: current.status }, { status: 409 })
    }
    const askedKinds: ChangeKind[] | null = input.changes ? changeKindsOf(input.changes) : input.changeKind ? [input.changeKind] : null
    const amendmentFields = askedKinds !== null || input.newEndDate !== undefined || input.clauseText !== undefined
    if (amendmentFields && current.kind !== "amendment") {
      return NextResponse.json({ error: "Only an amendment says what it changes", code: "NOT_AMENDMENT" }, { status: 400 })
    }
    // An amendment turned to lines changes the contract's newest signed protocol, starting from its lines —
    // and not from a day before that protocol's own prices start.
    let baseDocumentId = current.baseDocumentId
    let lines = input.lines
    let validFrom = input.validFrom
    const asksLines = current.kind === "amendment" && Boolean(askedKinds?.includes("lines"))
    const becomesLines = asksLines && !changeKindsOf(current.changeKind).includes("lines")
    if (asksLines && !baseDocumentId) {
      const protocol = await amendableProtocol(prisma, orgId, contractId, new Date())
      if (protocol) {
        baseDocumentId = protocol.id
        if (!lines) lines = protocol.lines.map((l: LineRead) => ({ ...lineRow(l), baseLineId: l.id }))
        const startsAt = validFrom === undefined ? current.validFrom : validFrom
        if (protocol.validFrom && startsAt && startsAt.getTime() < protocol.validFrom.getTime()) validFrom = protocol.validFrom
      }
    }
    if (current.kind === "amendment" && lines) {
      // A line points only at a line of its own base protocol.
      const base = await amendmentBase(prisma, orgId, baseDocumentId)
      const known = new Set((base?.lines ?? []).map((l) => l.id))
      lines = lines.map((l) => ({ ...l, baseLineId: l.baseLineId && known.has(l.baseLineId) ? l.baseLineId : null }))
    }
    // Lines are checked against this organisation's products: a foreign id is dropped, not linked.
    if (lines) {
      const ids = [...new Set(lines.map((l) => l.productId).filter((id): id is string => Boolean(id)))]
      const known = ids.length
        ? new Set(
            (await prisma.product.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true } })).map(
              (p: { id: string }) => p.id,
            ),
          )
        : new Set<string>()
      lines = lines.map((l) => ({ ...l, productId: l.productId && known.has(l.productId) ? l.productId : null }))
    }
    const vatRate = input.vatRate ?? Number(current.vatRate)
    const totalsFrom: Array<{ quantity: number | null; unitPrice: number; section?: "one_time" | "monthly" | null }> = lines
      ? lines.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice, section: l.section ?? null }))
      : current.lines.map((l: Parameters<typeof lineRow>[0]) => lineRow(l))
    if (input.discounts && current.kind !== "price_protocol" && (input.discounts.one_time > 0 || input.discounts.monthly > 0)) {
      return NextResponse.json({ error: "Only a price protocol has section discounts", code: "NOT_PROTOCOL" }, { status: 400 })
    }
    // A protocol's section discounts: as sent, else as kept — and only on a section the lines still have.
    const discounts = current.kind === "price_protocol" ? input.discounts ?? discountsOf(current) : null
    const totals = discounts ? protocolTotals(totalsFrom, vatRate, discounts) : documentTotals(totalsFrom, vatRate)
    const storedDiscounts = discounts ? discountsToStore(totalsFrom, discounts) : {}

    // The payment schedule is checked against the lines it will be read with.
    const stages = input.stages?.map((s) => ({ percent: s.percent, trigger: s.trigger, eventText: s.trigger === "event" ? s.eventText?.trim() || null : null }))
    if (current.kind !== "price_protocol" && (stages?.length || input.billingDay)) {
      return NextResponse.json({ error: "Only a price protocol has a payment schedule", code: "NOT_PROTOCOL" }, { status: 400 })
    }
    const readLines: Array<{ quantity: number | null; unitPrice: number; section?: "one_time" | "monthly" | null }> =
      lines ?? current.lines.map((l: Parameters<typeof lineRow>[0]) => lineRow(l))
    const scheduleLines = readLines.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice, section: l.section ?? null }))
    const problem = scheduleProblem(stages ?? protocolTerms(current).stages, scheduleLines)
    if (problem) return NextResponse.json({ error: "The payment schedule does not add up", code: problem }, { status: 400 })

    const updated = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      // One amendment of lines at a time (../route.ts): asked under the contract's row lock, as there.
      if (becomesLines) {
        await tx.$queryRaw`SELECT id FROM "contracts" WHERE id = ${contractId} AND "organizationId" = ${orgId} FOR UPDATE`
        const open = await openLinesAmendment(tx, orgId, contractId, docId)
        if (open) return { open }
      }
      // Only a draft, checked again under the write: a send for signing may have just started.
      const res = await tx.contractDocument.updateMany({
        where: { id: docId, contractId, organizationId: orgId, status: "draft" },
        data: {
          ...(input.documentDate ? { documentDate: input.documentDate } : {}),
          ...(validFrom !== undefined ? { validFrom } : {}),
          ...(input.validTo !== undefined ? { validTo: input.validTo } : {}),
          ...(input.note !== undefined ? { note: input.note?.trim() || null } : {}),
          ...(input.billingDay !== undefined ? { billingDay: input.billingDay } : {}),
          ...(input.paymentDays !== undefined ? { paymentDays: input.paymentDays } : {}),
          ...(askedKinds ? { changeKind: changeKindValue(askedKinds) } : {}),
          ...(baseDocumentId !== current.baseDocumentId ? { baseDocumentId } : {}),
          ...(input.newEndDate !== undefined ? { newEndDate: input.newEndDate } : {}),
          ...(input.clauseText !== undefined ? { clauseText: input.clauseText?.trim() || null } : {}),
          vatRate,
          ...totals,
          ...storedDiscounts,
        },
      })
      if (res.count !== 1) return null
      if (stages) {
        await tx.contractPaymentStage.deleteMany({ where: { organizationId: orgId, documentId: docId } })
        if (stages.length > 0) {
          await tx.contractPaymentStage.createMany({
            data: stages.map((stage, position) => ({ organizationId: orgId, contractId, documentId: docId, position, percent: stage.percent, trigger: stage.trigger, eventText: stage.eventText })),
          })
        }
      }
      if (lines) {
        await tx.contractDocumentLine.deleteMany({ where: { organizationId: orgId, documentId: docId } })
        if (lines.length > 0) {
          await tx.contractDocumentLine.createMany({
            data: lines.map((l, position) => ({
              organizationId: orgId,
              documentId: docId,
              position,
              productId: l.productId ?? null,
              name: l.name,
              unit: l.unit?.trim() || null,
              quantity: l.quantity,
              unitPrice: l.unitPrice,
              amount: lineAmount({ quantity: l.quantity, unitPrice: l.unitPrice }),
              section: l.section ?? null,
              ...(current.kind === "amendment" ? { baseLineId: l.baseLineId ?? null } : {}),
            })),
          })
        }
      }
      return true
    })
    if (!updated) return NextResponse.json({ error: "Only a draft is edited", code: "NOT_DRAFT" }, { status: 409 })
    if (updated !== true) {
      return NextResponse.json({ error: "An amendment of lines is not signed yet", code: "AMENDMENT_OPEN", number: updated.open.number }, { status: 409 })
    }
    logAudit(orgId, "update", "contract_document", docId, `${current.kind} ${current.number}`, {
      newValue: { ...input, lines: lines?.length, stages: stages?.length },
      ...(userId ? { userId } : {}),
    })
    const fresh = await loadDocument(orgId, contractId, docId)
    return NextResponse.json({
      success: true,
      data: {
        ...documentRow(fresh!),
        lines: fresh!.lines.map(lineView(fresh!.kind)),
        ...(fresh!.kind === "amendment" ? { amendmentView: await amendmentView(orgId, contractId, fresh!) } : {}),
      },
    })
  } catch (e) {
    console.error("[contracts/:id/documents/:docId PUT]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const DELETE = withRlsAuth("contracts", "write", async (_req, { orgId, userId }, { params }: Params) => {
  const { id: contractId, docId } = await params
  try {
    const res = await prisma.contractDocument.updateMany({
      where: { id: docId, contractId, organizationId: orgId, status: "draft" },
      data: { status: "cancelled" },
    })
    if (res.count !== 1) {
      const exists = await prisma.contractDocument.findFirst({ where: { id: docId, contractId, organizationId: orgId }, select: { status: true } })
      if (!exists) return NextResponse.json({ error: "Not found" }, { status: 404 })
      return NextResponse.json({ error: "Only a draft is cancelled", code: "NOT_DRAFT", status: exists.status }, { status: 409 })
    }
    logAudit(orgId, "cancel", "contract_document", docId, docId, userId ? { userId } : undefined)
    return NextResponse.json({ success: true })
  } catch (e) {
    console.error("[contracts/:id/documents/:docId DELETE]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
