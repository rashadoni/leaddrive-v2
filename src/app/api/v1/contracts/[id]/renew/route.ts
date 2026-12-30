/**
 * «Продлить» — POST /api/v1/contracts/:id/renew { startDate, endDate, valueAmount? }
 * (owner 2026-11-26, mock «Продление»; rules in src/lib/clm/contract-renewal.ts).
 *
 * Makes the renewal DRAFT of an active, renewing or expired contract: the same parties, type,
 * currency, template and text, the dates and amount given, `renewalSourceContractId` → this one,
 * a number «<old>/<year>» made free, version 1 of its text. An active source becomes «Продлевается».
 * The old contract's price protocol comes along as the renewal's draft Əlavə №1 for the new dates (owner
 * 2026-12-07): until then the renewal had no prices, and once it took effect nothing invoiced it monthly.
 * It is signed like any protocol; the finance job then invoices the months from the renewal's start.
 * One open renewal at a time: a second press answers 409 RENEWAL_EXISTS with the open one's id.
 * One transaction under the source's row lock; an audit row on each contract.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { createContractDraft } from "@/lib/clm/create-contract-draft"
import { OPEN_RENEWAL_STATUSES, isRenewable, renewalNumberBase } from "@/lib/clm/contract-renewal"
import { parseCalendarDay } from "@/lib/clm/contract-closing"
import { nonNegativeFinancialAmountSchema } from "@/lib/validation/numeric"
import { activeProtocol, lineAmount, toNumber } from "@/lib/clm/contract-documents"
import { discountsOf, discountsToStore, protocolTotals } from "@/lib/clm/payment-schedule"
import { LINE_SELECT, lineRow } from "@/lib/clm/contract-documents-server"

const bodySchema = z.object({
  startDate: z.string(),
  endDate: z.string(),
  valueAmount: nonNegativeFinancialAmountSchema.optional(),
})

class Refused extends Error {
  constructor(readonly code: string, readonly status: number, readonly extra: Record<string, unknown> = {}) { super(code) }
}

export const POST = withRlsAuth("contracts", "write", async (req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const orgId = auth.orgId
  const { userId } = auth
  const { id } = await params
  if (!userId || auth.principalType === "api_key") return NextResponse.json({ error: "USER_REQUIRED", code: "USER_REQUIRED" }, { status: 403 })

  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "RENEWAL_DATES_INVALID", code: "RENEWAL_DATES_INVALID" }, { status: 400 })
  const start = parseCalendarDay(parsed.data.startDate)
  const end = parseCalendarDay(parsed.data.endDate)
  if (!start.ok || !end.ok || end.date.getTime() < start.date.getTime()) {
    return NextResponse.json({ error: "RENEWAL_DATES_INVALID", code: "RENEWAL_DATES_INVALID" }, { status: 400 })
  }

  try {
    const created = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw`SELECT id FROM "contracts" WHERE id = ${id} AND "organizationId" = ${orgId} FOR UPDATE`
      const source = await tx.contract.findFirst({
        where: { id, organizationId: orgId },
        select: {
          id: true, contractNumber: true, title: true, type: true, side: true, status: true, currency: true, valueAmount: true,
          companyId: true, dealId: true, contactId: true, templateId: true, templateVersion: true,
          renderedBody: true, bodyHtml: true,
          // The clause «renews by itself» is in the text the renewal copies (contract-auto-renewal.ts).
          autoRenewMonths: true, autoRenewNoticeDays: true, autoRenewTermAmount: true,
        },
      })
      if (!source) throw new Refused("NOT_FOUND", 404)
      if (!isRenewable(source.status)) throw new Refused("NOT_RENEWABLE", 409, { status: source.status })
      const open = await tx.contract.findFirst({
        where: { organizationId: orgId, renewalSourceContractId: id, status: { in: [...OPEN_RENEWAL_STATUSES] } },
        select: { id: true, contractNumber: true },
      })
      if (open) throw new Refused("RENEWAL_EXISTS", 409, { renewal: open })

      const renewal = await createContractDraft(tx, {
        organizationId: orgId,
        userId,
        contractNumber: renewalNumberBase(source.contractNumber, start.day),
        numberGenerated: true,
        title: source.title,
        type: source.type ?? "other",
        ...(source.side === "buy" ? { side: "buy" as const } : {}),
        renderedBody: source.renderedBody ?? "",
        templateId: source.templateId,
        templateVersion: source.templateVersion,
        companyId: source.companyId,
        dealId: source.dealId,
        contactId: source.contactId,
        startDate: start.date,
        endDate: end.date,
        // One term's amount: a contract that has renewed by itself carries the total of all its terms.
        valueAmount:
          parsed.data.valueAmount ??
          (source.autoRenewTermAmount !== null ? Number(source.autoRenewTermAmount) : source.valueAmount === null ? undefined : Number(source.valueAmount)),
        currency: source.currency ?? undefined,
        // The same text carries the same clause — also when somebody said «не продлевать» for the old term.
        autoRenew:
          source.autoRenewMonths !== null && source.autoRenewNoticeDays !== null
            ? { months: source.autoRenewMonths, noticeDays: source.autoRenewNoticeDays }
            : null,
      })
      await tx.contract.update({
        where: { id: renewal.id },
        data: { renewalSourceContractId: id, ...(source.bodyHtml ? { bodyHtml: source.bodyHtml } : {}) },
      })
      // Its prices: the protocol whose prices hold today, else the newest signed one — its lines, sections, VAT
      // and monthly day, for the renewal's dates; not its payment schedule (the one-time part was the old term's).
      const signedProtocols = await tx.contractDocument.findMany({
        where: { organizationId: orgId, contractId: id, kind: "price_protocol", status: "signed" },
        select: {
          id: true, number: true, status: true, validFrom: true, validTo: true, documentDate: true,
          currency: true, vatRate: true, billingDay: true, paymentDays: true, oneTimeDiscountPct: true, monthlyDiscountPct: true,
          lines: { orderBy: { position: "asc" }, select: LINE_SELECT },
        },
      })
      const priceList = activeProtocol(signedProtocols, new Date())?.protocol ?? [...signedProtocols].sort((a, b) => b.number - a.number)[0]
      let protocolCopied: { lines: number } | null = null
      if (priceList && priceList.lines.length > 0) {
        const lines = priceList.lines.map(lineRow)
        const vatRate = toNumber(priceList.vatRate) ?? 0
        const today = new Date()
        today.setUTCHours(0, 0, 0, 0)
        await tx.contractDocument.create({
          data: {
            organizationId: orgId,
            contractId: renewal.id,
            kind: "price_protocol",
            number: 1,
            status: "draft",
            documentDate: today,
            validFrom: start.date,
            validTo: end.date,
            currency: priceList.currency,
            vatRate,
            // Its sections' discounts too (src/lib/clm/payment-schedule.ts): the renewal keeps the agreed prices.
            ...protocolTotals(lines, vatRate, discountsOf(priceList)),
            ...discountsToStore(lines, discountsOf(priceList)),
            billingDay: priceList.billingDay,
            paymentDays: priceList.paymentDays,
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
              })),
            },
          },
        })
        protocolCopied = { lines: lines.length }
      }
      // An active source is «Продлевается»; an expired one stays as it is (a closed state).
      const movedSource = source.status === "active"
        ? (await tx.contract.updateMany({ where: { id, organizationId: orgId, status: "active" }, data: { status: "renewing" } })).count === 1
        : false
      await logAudit(orgId, "update", "contract", id, source.title, {
        oldValue: movedSource ? { status: { old: "active", new: "renewing" } } : { status: source.status },
        newValue: { reason: "renewal_created", renewalContractId: renewal.id, renewalNumber: renewal.contractNumber },
        userId,
      }, tx)
      await logAudit(orgId, "create", "contract", renewal.id, renewal.title, {
        newValue: {
          reason: "renewal_of", sourceContractId: id, sourceNumber: source.contractNumber, startDate: start.day, endDate: end.day,
          ...(protocolCopied ? { priceProtocol: { from: priceList!.number, lines: protocolCopied.lines } } : {}),
        },
        userId,
      }, tx)
      return { id: renewal.id, contractNumber: renewal.contractNumber, priceProtocol: protocolCopied !== null }
    })
    return NextResponse.json({ success: true, data: created }, { status: 201 })
  } catch (e) {
    if (e instanceof Refused) return NextResponse.json({ error: e.code, code: e.code, ...e.extra }, { status: e.status })
    console.error("[contracts/:id/renew POST]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
