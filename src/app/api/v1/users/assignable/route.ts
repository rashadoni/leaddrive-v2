import { workingAs } from "@/lib/role-ids"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { checkRateLimit } from "@/lib/rate-limit"
import { withRlsAuth } from "@/lib/with-rls"
import { boardPeopleIds } from "@/lib/tasks/board-people"
import { idsOpeningModule } from "@/lib/module-people"
import { peopleListModule } from "@/lib/user-module-access"

/**
 * GET /api/v1/users/assignable
 *
 * Returns a minimal list of users in the current org for assignment dropdowns
 * (task assignee, deal owner, etc.). Gated on `tasks:read` so sales/support
 * roles can use it — unlike /api/v1/users which requires `settings:read`
 * (admin/manager only).
 *
 * Rate-limit: 120 req/min per user (Roadmap #16). A normal session triggers
 * this on every TaskForm open + lead/deal/contact detail page mount — call
 * counts of 20-40 per active hour are plausible. 120/min leaves ample
 * headroom for power users while throttling a compromised JWT enumerating
 * the user directory at high speed.
 *
 * `?divisionId=<board>` narrows the list to that board's own people
 * (src/lib/tasks/board-people.ts): a board task is given to its board's
 * members, not to the whole company. It only ever narrows what the caller
 * could read in full, so it needs no access check of its own.
 *
 * `?module=<id>` narrows it to the people who can open that module (lib/module-people.ts, owner
 * 2026-12-10: a person the boards are not given to is not offered on the boards; so in every
 * module). A board's list (`divisionId`) is the boards' — `module=boards` goes without saying.
 *
 * Returns: [{ id, name, email, avatar }]
 */
/** The ids in both lists; a missing list narrows nothing. */
function intersect(a: string[] | null, b: string[] | null): string[] {
  if (!a) return b ?? []
  if (!b) return a
  const inB = new Set(b)
  return a.filter((id) => inB.has(id))
}

export const GET = withRlsAuth("tasks", "read", async (req, authResult) => {
  const orgId = authResult.orgId
  const query = new URL(req.url).searchParams
  const requestedRole = query.get("role")
  const divisionId = query.get("divisionId")
  const peopleModule = divisionId ? "boards" : peopleListModule(query.get("module"))

  if (!checkRateLimit(`users-assignable:${authResult.userId}`, { maxRequests: 120, windowMs: 60_000 })) {
    console.warn(`[users/assignable GET] 429 rate-limit hit for user ${authResult.userId}`)
    return NextResponse.json({ error: "Too many requests" }, { status: 429 })
  }

  try {
    const [boardPeople, opening] = await Promise.all([
      divisionId ? boardPeopleIds(prisma, orgId, divisionId) : Promise.resolve(null),
      peopleModule ? idsOpeningModule(prisma, orgId, peopleModule) : Promise.resolve(null),
    ])
    const users = await prisma.user.findMany({
      where: {
        organizationId: orgId,
        isActive: true,
        ...(boardPeople || opening ? { id: { in: intersect(boardPeople, opening) } } : {}),
        // An outside reviewer is never an assignee.
        ...(requestedRole ? workingAs(requestedRole) : { role: { not: "reviewer" } }),
      },
      select: { id: true, name: true, email: true, avatar: true },
      orderBy: { name: "asc" },
    })

    return NextResponse.json({ success: true, data: users })
  } catch (e) {
    console.error("[users/assignable GET]", e)
    return NextResponse.json({ error: "Failed to fetch assignable users" }, { status: 500 })
  }
})
