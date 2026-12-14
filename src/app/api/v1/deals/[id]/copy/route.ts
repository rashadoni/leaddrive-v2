/**
 * POST — «Сделать копию»: a new deal from this one (src/lib/deals/deal-copy.ts decides what goes
 * over). The deal is made by `createDealCommand` — the same code, name, field permissions and own
 * fields' requirements as the form, and its own «created» line in the journal — and its product
 * lines are copied in the same transaction, so a copy never exists without the lines its amount was
 * the sum of.
 */
import { NextResponse, type NextRequest } from "next/server"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { getFieldPermissions, filterWritableFields } from "@/lib/field-filter"
import { createRestActorContext } from "@/lib/crm-commands/actor-context"
import { createDealCommand } from "@/lib/crm-commands/deal/create-deal"
import { CrmCommandError } from "@/lib/crm-commands/errors"
import {
  dispatchCollectedCommandEffects,
  type CrmCommandPostCommitEffect,
} from "@/lib/crm-commands/execution-context"
import { changesLockedOwnFields } from "@/lib/custom-fields/own-fields"
import { loadOwnFields, ownFieldProblemOf } from "@/lib/custom-fields/own-fields-store"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { copiesLines, dealCopyInput } from "@/lib/deals/deal-copy"

export const POST = withRlsAuth("deals", "write", async (req: NextRequest, auth, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  try {
    const source = await prisma.deal.findFirst({
      where: { id, organizationId: auth.orgId },
      select: {
        id: true, name: true, nameNote: true, companyId: true, contactId: true, pipelineId: true,
        valueAmount: true, currency: true, tags: true, customFields: true,
      },
    })
    if (!source) return NextResponse.json({ error: "Deal not found" }, { status: 404 })

    const pipeline = source.pipelineId
      ? await prisma.pipeline.findFirst({ where: { id: source.pipelineId, organizationId: auth.orgId, isActive: true }, select: { id: true } })
      : null
    const firstOpen = pipeline
      ? await prisma.pipelineStage.findFirst({
          where: { organizationId: auth.orgId, pipelineId: pipeline.id, isActive: true, isWon: false, isLost: false },
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
          select: { name: true },
        })
      : null
    const [permissions, ownDefs] = await Promise.all([
      getFieldPermissions(auth.orgId, auth.role, "deal"),
      loadOwnFields(prisma, auth.orgId, "deal"),
    ])
    const input = dealCopyInput(
      { ...source, valueAmount: decimalToNumber(source.valueAmount) },
      {
        pipelineId: pipeline?.id ?? null,
        firstOpenStage: firstOpen?.name ?? null,
        ownDefs,
        mayChangeLocked: changesLockedOwnFields(auth.role),
        writable: (field) => field in filterWritableFields({ [field]: true }, permissions, auth.role),
      },
    )

    const effects: CrmCommandPostCommitEffect[] = []
    const actor = createRestActorContext({
      organizationId: auth.orgId,
      userId: auth.userId,
      role: auth.role,
      requestId: req.headers.get("x-request-id"),
    })
    const created = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const result = await createDealCommand(actor, input, { transaction: tx, postCommitEffects: effects })
      let lines = 0
      if (copiesLines(input)) {
        const sourceLines = await tx.dealLineItem.findMany({
          where: { organizationId: auth.orgId, dealId: source.id },
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
          select: { productId: true, name: true, sku: true, quantity: true, unitPrice: true, discountPct: true, plannedUnitCost: true, billingPeriod: true, sortOrder: true },
        })
        if (sourceLines.length > 0) {
          await tx.dealLineItem.createMany({
            data: sourceLines.map((line) => ({ ...line, organizationId: auth.orgId, dealId: result.entity.id })),
          })
        }
        lines = sourceLines.length
      }
      return { deal: result.entity, lines }
    })
    await dispatchCollectedCommandEffects(effects)
    return NextResponse.json(
      { success: true, data: { id: created.deal.id, name: created.deal.name, code: created.deal.code, lines: created.lines } },
      { status: 201 },
    )
  } catch (error) {
    if (error instanceof CrmCommandError) {
      const ownField = ownFieldProblemOf(error)
      return NextResponse.json({ error: error.message, code: error.code, ...(ownField ? { ownField } : {}) }, { status: error.status })
    }
    console.error("[deals/copy POST]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
