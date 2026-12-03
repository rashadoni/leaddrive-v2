/**
 * GET /api/v1/contracts/people — who of our people a contract's deadline or a template's clause may be given to
 * (audit 2026-12-03, «договоры без других модулей»).
 *
 * Both pickers asked `/api/v1/users/assignable`, which is the boards' list (tasks:read): an organization with
 * Contracts and no boards got 403 and an empty «Ответственный». This is the contracts module's own list. By the rule
 * of a section's list of people (CLAUDE.md, «Список людей раздела — только те, кому раздел открыт») a picker offers
 * only those who open Contracts — an administrator, or someone whose card does not hide the module — since the person
 * watching a deadline marks it done here. Everyone working here comes back, with `opens`, so a deadline given to
 * someone the module was hidden from later still shows their name. No outside reviewer is ever one.
 *
 * Returns: [{ id, name, email, opens }]
 */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { userOpensModule } from "@/lib/user-module-access"

export const GET = withRlsAuth("contracts", "read", async (_req, { orgId }) => {
  try {
    const users: Array<{ id: string; name: string | null; email: string; role: string; hiddenModules: unknown }> = await prisma.user.findMany({
      where: { organizationId: orgId, isActive: true, role: { not: "reviewer" } },
      select: { id: true, name: true, email: true, role: true, hiddenModules: true },
      orderBy: { name: "asc" },
    })
    const data = users.map(({ id, name, email, role, hiddenModules }) => ({ id, name, email, opens: userOpensModule({ role, hiddenModules }, "contracts") }))
    return NextResponse.json({ success: true, data })
  } catch (e) {
    console.error("[contracts/people GET]", e)
    return NextResponse.json({ error: "Failed to fetch people" }, { status: 500 })
  }
})
