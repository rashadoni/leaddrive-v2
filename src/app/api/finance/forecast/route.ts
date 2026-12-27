import { NextResponse } from "next/server"
import { z } from "zod"
import { saveReserve } from "@/lib/finance/forecast/settings"
import { loadForecast } from "@/lib/finance/forecast/store"
import { RESERVE_MAX } from "@/lib/finance/forecast/weeks"
import { withRlsAuth } from "@/lib/with-rls"

/** GET — what the thirteen weeks of «Pul proqnozu» are counted from (`?currency=`). The screen lays them out itself. */
export const GET = withRlsAuth("finance", "read", async (req, auth) =>
  NextResponse.json({ data: await loadForecast(auth, req.nextUrl.searchParams.get("currency")) }))

/** PUT — the reserve: less than this on the accounts is a warning. */
export const PUT = withRlsAuth("finance", "write", async (req, { orgId, userId }) => {
  const parsed = z.object({ reserve: z.number().min(0).max(RESERVE_MAX) }).strict().safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 400 })
  await saveReserve(orgId, userId || null, Math.round(parsed.data.reserve))
  return NextResponse.json({ success: true })
})
