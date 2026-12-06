/**
 * «Код и название сделки» — the organisation's one rule (src/lib/deals/deal-naming.ts).
 *
 * GET — the rule, the code the next deal will get, and whether this person may change it. Anyone
 *       who reads deals: the form, the card and the list all draw by it.
 * PUT — the administrator only. Turning codes on gives every deal without one a code, oldest
 *       first, in the same transaction; names of existing deals are not touched.
 */
import { NextResponse, type NextRequest } from "next/server"
import type { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { loadOwnFields } from "@/lib/custom-fields/own-fields-store"
import { checkDealNaming, dealNamingInputSchema, formatDealCode, readDealNaming } from "@/lib/deals/deal-naming"
import { backfillDealCodes } from "@/lib/deals/deal-naming-store"

const mayEdit = (role: string) => role === "admin" || role === "superadmin"

async function current(db: Pick<Prisma.TransactionClient, "organization">, orgId: string) {
  const org = await db.organization.findUnique({ where: { id: orgId }, select: { settings: true, dealCodeLast: true } })
  const naming = readDealNaming(org?.settings)
  return { naming, nextCode: formatDealCode(naming.code, (org?.dealCodeLast ?? 0) + 1) }
}

export const GET = withRlsAuth("deals", "read", async (_req: NextRequest, auth) => {
  try {
    const { naming, nextCode } = await current(prisma, auth.orgId)
    // The reader's own name: a new deal is theirs, so the form shows it in the «owner» part.
    const me = auth.userId
      ? await prisma.user.findFirst({ where: { id: auth.userId, organizationId: auth.orgId }, select: { name: true } })
      : null
    return NextResponse.json({ success: true, data: { ...naming, nextCode, canEdit: mayEdit(auth.role), actorName: me?.name ?? null } })
  } catch (e) {
    console.error("[deals/naming GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const PUT = withRlsAuth("deals", "write", async (req: NextRequest, auth) => {
  if (!mayEdit(auth.role)) return NextResponse.json({ error: "Only an administrator changes this", code: "ADMIN_ONLY" }, { status: 403 })
  const parsed = dealNamingInputSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  try {
    const ownFields = await loadOwnFields(prisma, auth.orgId, "deal")
    const checked = checkDealNaming(parsed.data, ownFields.map((field) => field.fieldName))
    if (!checked.ok) {
      return NextResponse.json(
        { error: checked.problem === "NO_PARTS" ? "Choose at least one part of the name" : `Unknown part of the name: ${checked.part}`, code: checked.problem },
        { status: 422 },
      )
    }
    const { naming } = checked
    const result = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const before = (await current(tx, auth.orgId)).naming
      // One key of the settings, merged in the database: a save of another part of the
      // organisation's settings at the same moment is not undone by this one.
      await tx.$executeRaw`
        UPDATE "organizations"
           SET "settings" = jsonb_set(COALESCE("settings", '{}'::jsonb), '{dealNaming}', ${JSON.stringify(naming)}::jsonb, true)
         WHERE "id" = ${auth.orgId}`
      const coded = await backfillDealCodes(tx, auth.orgId, naming)
      const after = await current(tx, auth.orgId)
      return { before, coded, nextCode: after.nextCode }
    })
    logAudit(auth.orgId, "update", "organization", auth.orgId, "deals: code and name", {
      oldValue: { dealNaming: result.before },
      newValue: { dealNaming: naming, codedDeals: result.coded },
      ...(auth.userId ? { userId: auth.userId } : {}),
    })
    return NextResponse.json({ success: true, data: { ...naming, nextCode: result.nextCode, canEdit: true, coded: result.coded } })
  } catch (e) {
    console.error("[deals/naming PUT]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
