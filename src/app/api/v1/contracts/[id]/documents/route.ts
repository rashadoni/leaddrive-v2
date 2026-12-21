/**
 * A contract's document chain (src/lib/clm/contract-documents.ts).
 *
 * GET  — the price protocols and acceptance acts, the contract's invoices
 *        with whether each has an act, and the protocol whose prices hold today;
 *        `nextInvoice` — the draft invoice waiting to be sent, and why «Выставить
 *        счёт» would make none now (src/lib/clm/contract-money.ts `invoiceNowRefusal`).
 * POST { kind: "price_protocol", source?: "auto" | "deal" | "previous" | "empty" }
 *        — a draft protocol, numbered Əlavə №N. «auto» copies the latest
 *        protocol when there is one, else the deal's product lines.
 * POST { kind: "acceptance_act", invoiceId }
 *        — a draft act from that invoice of this contract; the invoice's
 *        open act is returned instead of a second one.
 * POST { kind: "amendment", changeKind? | changes? } — `changes`: what it changes, one to three of lines / term / text
 *        — a draft amendment of a contract in force (src/lib/clm/contract-amendment.ts).
 *        Without a kind: of lines when the contract has a signed protocol — the
 *        newest one's lines copied, each pointing at the line it may change —
 *        else of a clause. From the first day of next month, not before that
 *        protocol's own start. One amendment of lines at a time: while one is
 *        a draft or out for signature, a second is 409 AMENDMENT_OPEN (asked
 *        for by kind) or, without a kind, an amendment of a clause.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission, type Role } from "@/lib/permissions"
import {
  activeProtocol,
  documentTotals,
  lineAmount,
  linesFromDeal,
  linesFromInvoice,
  nextNumber,
  type DocumentLine,
} from "@/lib/clm/contract-documents"
import {
  DOCUMENT_SELECT,
  LINE_SELECT,
  documentRow,
  lineRow,
  loadContractForDocuments,
  loadInvoiceSettings,
} from "@/lib/clm/contract-documents-server"
import { toNumber } from "@/lib/clm/contract-documents"
import { NO_DISCOUNTS, discountsOf, discountsToStore, protocolTotals, type SectionDiscounts } from "@/lib/clm/payment-schedule"
import { contractMoney, invoiceNowRefusal } from "@/lib/clm/contract-money"
import { protocolForRefusal, protocolInvoiceOf } from "@/lib/clm/next-invoice-server"
import { contractPartsOf } from "@/lib/clm/contract-parts-server"
import { CHANGE_KINDS, changeKindValue, changeKindsOf, type ChangeKind } from "@/lib/clm/contract-amendment"
import { amendableProtocol, openLinesAmendment } from "@/lib/clm/contract-amendment-server"
import { readerHasModule } from "@/lib/org-module-check"

type Params = { params: Promise<{ id: string }> }

/**
 * Whether this person sees invoices here: the right to read them AND «Финансы» on for them — the organization
 * has the module and it is not hidden on their card (as ../debt and ./timeline ask). The right alone was not
 * enough: every role's matrix carries it, whether or not the organization has the module.
 */
const seesInvoices = async (auth: { orgId: string; role: string; hiddenModules?: string[] }) =>
  checkPermission(auth.role as Role, "invoices", "read") && (await readerHasModule(auth, "finance"))

export const GET = withRlsAuth("contracts", "read", async (_req, auth, { params }: Params) => {
  const { orgId } = auth
  const { id: contractId } = await params
  try {
    const contract = await loadContractForDocuments(orgId, contractId)
    if (!contract) return NextResponse.json({ error: "Not found" }, { status: 404 })
    const [documents, invoices] = await Promise.all([
      prisma.contractDocument.findMany({
        where: { organizationId: orgId, contractId },
        orderBy: [{ kind: "asc" }, { number: "desc" }],
        select: { ...DOCUMENT_SELECT, _count: { select: { lines: true } } },
      }),
      (await seesInvoices(auth))
        ? prisma.invoice.findMany({
            where: { organizationId: orgId, contractId },
            orderBy: { createdAt: "asc" },
            select: { id: true, invoiceNumber: true, status: true, totalAmount: true, paidAmount: true, balanceDue: true, currency: true, issueDate: true, dueDate: true },
          })
        : Promise.resolve(null),
    ])
    const rows = documents.map((d: Record<string, unknown>) => documentRow(d))
    const protocols = rows.filter((d: { kind: unknown }) => d.kind === "price_protocol") as Array<ReturnType<typeof documentRow> & { id: string; number: number; status: string; validFrom: Date | null; validTo: Date | null; documentDate: Date }>
    const active = activeProtocol(protocols, new Date())
    // The active protocol's lines: an invoice of this contract compares its prices with them.
    const activeLines = active
      ? (
          await prisma.contractDocumentLine.findMany({
            where: { organizationId: orgId, documentId: active.protocol.id },
            orderBy: { position: "asc" },
            select: LINE_SELECT,
          })
        ).map(lineRow)
      : []
    type InvoiceRead = { id: string; invoiceNumber: string; status: string; totalAmount: unknown; paidAmount: unknown; balanceDue: unknown; currency: string; issueDate: Date; dueDate: Date | null }
    const invoiceRows = invoices
      ? (invoices as InvoiceRead[]).map((inv) => ({
          ...inv,
          totalAmount: toNumber(inv.totalAmount) ?? 0,
          paidAmount: toNumber(inv.paidAmount) ?? 0,
          balanceDue: toNumber(inv.balanceDue) ?? 0,
        }))
      : null
    const acts = rows.filter((d: { kind: unknown; status: unknown }) => d.kind === "acceptance_act" && d.status !== "cancelled") as Array<{ invoiceId: string | null; id: string; status: string }>
    // What the card's «Что сделать сейчас» offers about invoices: the oldest draft waits to be sent, and «Выставить
    // счёт» is offered only when the route would make one (`invoiceNowRefusal` — the rule it refuses by).
    const draftInvoice = invoiceRows?.find((inv) => inv.status === "draft") ?? null
    const nextInvoice = invoiceRows
      ? {
          draft: draftInvoice ? { id: draftInvoice.id, invoiceNumber: draftInvoice.invoiceNumber } : null,
          refusal: invoiceNowRefusal({
            contract: { status: contract.status, valueAmount: toNumber(contract.valueAmount), currency: contract.currency },
            protocol: protocolForRefusal(await protocolInvoiceOf(orgId, contractId)),
            invoices: invoiceRows,
          }),
        }
      : null
    return NextResponse.json({
      success: true,
      data: {
        contract: { id: contract.id, contractNumber: contract.contractNumber, title: contract.title, status: contract.status, signedAt: contract.signedAt },
        documents: rows,
        activeProtocol: active ? { id: active.protocol.id, number: active.protocol.number, signed: active.signed, vatRate: active.protocol.vatRate, lines: activeLines } : null,
        // null: this person does not see invoices — the chain says so instead of «0».
        invoices: invoiceRows
          ? invoiceRows.map((inv) => {
              const act = acts.find((a) => a.invoiceId === inv.id)
              return { ...inv, act: act ? { id: act.id, status: act.status } : null }
            })
          : null,
        // «Деньги по договору» (src/lib/clm/contract-money.ts) — only for those who see invoices.
        money: invoiceRows
          ? contractMoney({ valueAmount: toNumber(contract.valueAmount), currency: contract.currency }, invoiceRows)
          : null,
        // null for those who do not see invoices.
        nextInvoice,
        // A contract in two parts (src/lib/clm/contract-parts-server.ts): the money block's «one-time X · monthly Y × N»
        // and the advance «Создать документы» invoices — for those who see invoices.
        parts: invoiceRows ? await contractPartsOf(orgId, contract) : null,
      },
    })
  } catch (e) {
    console.error("[contracts/:id/documents GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

/** The invoice's act that is not cancelled: an invoice has one act. */
const openAct = (db: Prisma.TransactionClient | typeof prisma, orgId: string, contractId: string, invoiceId: string) =>
  db.contractDocument.findFirst({
    where: { organizationId: orgId, contractId, kind: "acceptance_act", invoiceId, status: { not: "cancelled" } },
    select: { ...DOCUMENT_SELECT },
  })

const bodySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("price_protocol"), source: z.enum(["auto", "deal", "previous", "empty"]).default("auto") }),
  z.object({ kind: z.literal("acceptance_act"), invoiceId: z.string().min(1).max(64) }),
  z.object({
    kind: z.literal("amendment"),
    changeKind: z.enum(CHANGE_KINDS).optional(),
    // Several at once (owner 2026-12-20): wins over changeKind.
    changes: z.array(z.enum(CHANGE_KINDS)).min(1).max(CHANGE_KINDS.length).optional(),
  }),
])

export const POST = withRlsAuth("contracts", "write", async (req, auth, { params }: Params) => {
  const { orgId, userId } = auth
  const { id: contractId } = await params
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  const input = parsed.data

  try {
    const contract = await loadContractForDocuments(orgId, contractId)
    if (!contract) return NextResponse.json({ error: "Not found" }, { status: 404 })
    if (["draft", "rejected", "cancelled", "terminated"].includes(contract.status)) {
      // Documents follow an agreed contract: a draft is still being written, a dead one is over.
      return NextResponse.json({ error: "The contract is not in force", code: "CONTRACT_NOT_IN_FORCE", status: contract.status }, { status: 409 })
    }
    const settings = await loadInvoiceSettings(orgId)
    const today = new Date()
    today.setUTCHours(0, 0, 0, 0)

    let lines: DocumentLine[] = []
    let vatRate = settings.defaultVatRate
    let invoiceId: string | null = null
    let currency = contract.currency
    let billing: { billingDay: number | null; paymentDays: number } | null = null
    // A protocol in sections keeps its sections' discounts when the next one is made from it.
    let discounts: SectionDiscounts = NO_DISCOUNTS
    let amendment: { changeKind: string; kinds: ChangeKind[]; baseDocumentId: string | null; validFrom: Date; baseLineIds: Array<string | null> } | null = null

    if (input.kind === "amendment") {
      // An amendment changes a contract in force: a draft is still edited as itself, an ended one is over.
      if (contract.status !== "active" && contract.status !== "renewing") {
        return NextResponse.json({ error: "The contract is not in force", code: "CONTRACT_NOT_IN_FORCE", status: contract.status }, { status: 409 })
      }
      // Two amendments of lines open at once would both start from the same protocol, and the one signed
      // second would bring back the prices the first changed. The term or a clause can still be amended.
      const asked: ChangeKind[] | null = input.changes ? changeKindsOf(input.changes) : input.changeKind ? [input.changeKind] : null
      const wantsLines = asked === null || asked.includes("lines")
      const open = wantsLines ? await openLinesAmendment(prisma, orgId, contractId) : null
      if (open && asked?.includes("lines")) {
        return NextResponse.json({ error: "An amendment of lines is not signed yet", code: "AMENDMENT_OPEN", number: open.number }, { status: 409 })
      }
      const protocol = !open && wantsLines ? await amendableProtocol(prisma, orgId, contractId, today) : null
      const kinds: ChangeKind[] = asked ?? [protocol ? "lines" : "text"]
      const withLines = kinds.includes("lines")
      const nextMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1))
      if (withLines && protocol) {
        lines = protocol.lines.map(lineRow)
        vatRate = toNumber(protocol.vatRate) ?? vatRate
        currency = protocol.currency
      }
      // New prices cannot start before the prices they change do.
      const baseStart = withLines ? protocol?.validFrom ?? null : null
      amendment = {
        changeKind: changeKindValue(kinds),
        kinds,
        baseDocumentId: withLines ? protocol?.id ?? null : null,
        validFrom: baseStart && baseStart.getTime() > nextMonth.getTime() ? baseStart : nextMonth,
        baseLineIds: withLines && protocol ? protocol.lines.map((l: { id: string }) => l.id) : [],
      }
    } else if (input.kind === "price_protocol") {
      const previous =
        input.source === "auto" || input.source === "previous"
          ? await prisma.contractDocument.findFirst({
              where: { organizationId: orgId, contractId, kind: "price_protocol", status: { not: "cancelled" } },
              orderBy: { number: "desc" },
              select: { vatRate: true, billingDay: true, paymentDays: true, oneTimeDiscountPct: true, monthlyDiscountPct: true, lines: { orderBy: { position: "asc" }, select: LINE_SELECT } },
            })
          : null
      if (previous) {
        // Its sections and monthly day too; not its schedule — the one-time part was the previous one's.
        lines = previous.lines.map(lineRow)
        vatRate = toNumber(previous.vatRate) ?? vatRate
        billing = { billingDay: previous.billingDay, paymentDays: previous.paymentDays }
        discounts = discountsOf(previous)
      } else if ((input.source === "auto" || input.source === "deal") && contract.dealId) {
        const items = await prisma.dealLineItem.findMany({
          where: { organizationId: orgId, dealId: contract.dealId },
          orderBy: { sortOrder: "asc" },
          select: { productId: true, name: true, quantity: true, unitPrice: true, discountPct: true, product: { select: { unit: true } } },
        })
        lines = linesFromDeal(items)
      }
    } else {
      if (!(await seesInvoices(auth))) {
        return NextResponse.json({ error: "No right to read invoices", code: "INVOICES_READ_DENIED" }, { status: 403 })
      }
      const invoice = await prisma.invoice.findFirst({
        where: { id: input.invoiceId, organizationId: orgId },
        select: {
          id: true,
          contractId: true,
          currency: true,
          includeVat: true,
          taxRate: true,
          status: true,
          discountAmount: true,
          items: { orderBy: { sortOrder: "asc" }, select: { productId: true, name: true, quantity: true, unitPrice: true, discount: true } },
        },
      })
      if (!invoice) return NextResponse.json({ error: "Invoice not found" }, { status: 404 })
      if (invoice.contractId !== contractId) {
        return NextResponse.json({ error: "The invoice is not this contract's", code: "INVOICE_OTHER_CONTRACT" }, { status: 409 })
      }
      if (invoice.status === "cancelled" || invoice.status === "refunded") {
        return NextResponse.json({ error: "The invoice is cancelled", code: "INVOICE_CANCELLED" }, { status: 409 })
      }
      const open = await openAct(prisma, orgId, contractId, invoice.id)
      if (open) return NextResponse.json({ success: true, existing: true, data: documentRow(open) })
      // The invoice's own discount (a protocol section's, src/lib/clm/protocol-invoice.ts) is inside the act's prices.
      lines = linesFromInvoice(invoice.items, toNumber(invoice.discountAmount) ?? 0)
      vatRate = invoice.includeVat ? invoice.taxRate : 0
      invoiceId = invoice.id
      currency = invoice.currency
    }

    const totals = input.kind === "price_protocol" ? protocolTotals(lines, vatRate, discounts) : documentTotals(lines, vatRate)
    const outcome = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      // One number per contract and kind: two people pressing at once wait here.
      await tx.$queryRaw`SELECT id FROM "contracts" WHERE id = ${contractId} AND "organizationId" = ${orgId} FOR UPDATE`
      // What was asked before the lock is asked again under it: of two presses at once the second finds
      // the first one's act — or its amendment of lines — and makes no second one.
      if (invoiceId) {
        const existing = await openAct(tx, orgId, contractId, invoiceId)
        if (existing) return { existing } as const
      }
      if (amendment?.kinds.includes("lines")) {
        const open = await openLinesAmendment(tx, orgId, contractId)
        if (open) return { amendmentOpen: open } as const
      }
      const taken = await tx.contractDocument.findMany({
        where: { organizationId: orgId, contractId, kind: input.kind },
        select: { number: true },
      })
      const created = await tx.contractDocument.create({
        data: {
          organizationId: orgId,
          contractId,
          kind: input.kind,
          number: nextNumber(taken.map((t: { number: number }) => t.number)),
          status: "draft",
          documentDate: today,
          validFrom: input.kind === "price_protocol" ? today : amendment?.validFrom ?? null,
          validTo: input.kind === "price_protocol" ? contract.endDate : null,
          ...(amendment ? { changeKind: amendment.changeKind, baseDocumentId: amendment.baseDocumentId } : {}),
          invoiceId,
          currency,
          vatRate,
          ...totals,
          ...(input.kind === "price_protocol" ? discountsToStore(lines, discounts) : {}),
          ...(billing ?? {}),
          createdBy: userId,
          lines: {
            create: lines.map((line, position) => ({
              organizationId: orgId,
              position,
              productId: line.productId,
              name: line.name,
              unit: line.unit,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
              amount: lineAmount(line),
              section: line.section ?? null,
              ...(amendment ? { baseLineId: amendment.baseLineIds[position] ?? null } : {}),
            })),
          },
        },
        select: DOCUMENT_SELECT,
      })
      return { created } as const
    })
    if ("existing" in outcome) return NextResponse.json({ success: true, existing: true, data: documentRow(outcome.existing) })
    if ("amendmentOpen" in outcome) {
      return NextResponse.json({ error: "An amendment of lines is not signed yet", code: "AMENDMENT_OPEN", number: outcome.amendmentOpen.number }, { status: 409 })
    }
    const { created } = outcome
    logAudit(orgId, "create", "contract_document", created.id, `${input.kind} ${created.number}`, {
      newValue: { contractId, kind: input.kind, number: created.number, invoiceId, lines: lines.length, ...(amendment ? { changeKind: amendment.changeKind } : {}) },
      ...(userId ? { userId } : {}),
    })
    return NextResponse.json({ success: true, data: documentRow(created) }, { status: 201 })
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return NextResponse.json({ error: "Try again", code: "NUMBER_TAKEN" }, { status: 409 })
    }
    console.error("[contracts/:id/documents POST]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
