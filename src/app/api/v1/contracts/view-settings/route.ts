/**
 * «Простой вид договоров» — the organization's one switch (src/lib/clm/simple-view.ts).
 *
 * GET — whether it is on, and whether this person may change it. Anyone who
 *       reads contracts: the card, the list and the menu all draw by it.
 * PUT { simpleView } — the organization's administrator only.
 */
import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import type { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { withRlsAuth } from "@/lib/with-rls"
import { contractsSimpleViewOf, withContractsSimpleView } from "@/lib/clm/simple-view"

const mayEdit = (role: string) => role === "admin" || role === "superadmin"

async function settingsOf(orgId: string): Promise<unknown> {
  // `organizations` is not a tenant table: the row is read by its id, which the session already vouches for.
  const org = await runWithRlsBypass(() => prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }))
  return org?.settings ?? null
}

export const GET = withRlsAuth("contracts", "read", async (_req: NextRequest, auth) => {
  try {
    return NextResponse.json({ success: true, data: { simpleView: contractsSimpleViewOf(await settingsOf(auth.orgId)), canEdit: mayEdit(auth.role) } })
  } catch (e) {
    console.error("[contracts/view-settings GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

const bodySchema = z.object({ simpleView: z.boolean() })

export const PUT = withRlsAuth("contracts", "write", async (req: NextRequest, auth) => {
  if (!mayEdit(auth.role)) return NextResponse.json({ error: "Only an administrator changes this", code: "ADMIN_ONLY" }, { status: 403 })
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  const { simpleView } = parsed.data
  try {
    const before = await runWithRlsBypass(() =>
      prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        // The settings are one JSON value written back whole: the row is locked so this change and another
        // key's (hidden starters, the AI budget) do not lose one another — as setStarterHidden does.
        await tx.$queryRaw`SELECT 1 FROM "organizations" WHERE "id" = ${auth.orgId} FOR UPDATE`
        const org = await tx.organization.findUnique({ where: { id: auth.orgId }, select: { settings: true } })
        const was = contractsSimpleViewOf(org?.settings ?? null)
        await tx.organization.update({
          where: { id: auth.orgId },
          data: { settings: withContractsSimpleView(org?.settings ?? null, simpleView) as Prisma.InputJsonObject },
        })
        return was
      }),
    )
    if (before !== simpleView) {
      logAudit(auth.orgId, "update", "organization", auth.orgId, "contracts: simple view", {
        oldValue: { simpleView: before },
        newValue: { simpleView },
        ...(auth.userId ? { userId: auth.userId } : {}),
      })
    }
    return NextResponse.json({ success: true, data: { simpleView, canEdit: true } })
  } catch (e) {
    console.error("[contracts/view-settings PUT]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
