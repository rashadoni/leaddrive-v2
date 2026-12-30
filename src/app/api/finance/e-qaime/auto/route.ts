import { NextResponse } from "next/server"
import { z } from "zod"
import { AutoError, loadAuto, saveAuto } from "@/lib/finance/e-qaime-auto/store"
import { EVERY, HOURS, PEOPLE_MAX, type Every } from "@/lib/finance/e-qaime-auto/rules"
import { checkPermission } from "@/lib/permissions"
import { withRlsAuth } from "@/lib/with-rls"

/** «Qaimələr özü yenilənir»: how it stands now, the line of the day and what is chosen. */
export const GET = withRlsAuth("finance", "read", async (_req, { orgId, role }) => NextResponse.json({ data: await loadAuto(orgId, checkPermission(role, "finance", "write")) }))

const hour = z.number().int().min(HOURS.first).max(HOURS.last)
const chosen = z.object({
  on: z.boolean(), every: z.number().refine((value): value is Every => (EVERY as readonly number[]).includes(value)), from: hour, to: hour,
  days: z.enum(["work", "all"]), people: z.array(z.string().min(1).max(100)).max(PEOPLE_MAX), push: z.boolean(),
}).strict().refine((value) => value.from < value.to)

export const PUT = withRlsAuth("finance", "write", async (req, { orgId, userId, role }) => {
  const parsed = chosen.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed", code: "BAD_REQUEST" }, { status: 400 })
  try {
    await saveAuto(orgId, userId, { ...parsed.data, every: parsed.data.every as Every, people: [...new Set(parsed.data.people)] })
  } catch (error) {
    if (error instanceof AutoError) return NextResponse.json({ error: error.code, code: error.code }, { status: 400 })
    throw error
  }
  return NextResponse.json({ data: await loadAuto(orgId, checkPermission(role, "finance", "write")) })
})
