import { NextResponse } from "next/server"
import { locales, type Locale } from "@/i18n/routing"
import { readLetterPage, saveLetter, sendLetterToMe } from "@/lib/finance/forecast/letter-run"
import { withRlsAuth } from "@/lib/with-rls"

const localeOf = (value: string | null): Locale => ((locales as readonly string[]).includes(value ?? "") ? (value as Locale) : "az")

/** GET — the setting of Monday's letter and the letter itself as it would go now (`?lang=`). */
export const GET = withRlsAuth("finance", "read", async (req, { orgId }) => NextResponse.json({ data: await readLetterPage(orgId, localeOf(req.nextUrl.searchParams.get("lang"))) }))

/** PUT — switch it on or off, and to whom it goes. */
export const PUT = withRlsAuth("finance", "write", async (req, { orgId, userId }) => {
  const saved = await saveLetter(orgId, userId || null, await req.json().catch(() => null))
  return saved === "ok" ? NextResponse.json({ success: true }) : NextResponse.json({ error: "Validation failed", code: saved.toUpperCase() }, { status: 400 })
})

/** POST — the letter to whoever pressed. */
export const POST = withRlsAuth("finance", "write", async (req, { orgId, userId }) => {
  if (!userId) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  const sent = await sendLetterToMe(orgId, userId, localeOf(req.nextUrl.searchParams.get("lang")))
  return typeof sent === "string" ? NextResponse.json({ error: "Not sent", code: sent }, { status: sent === "NO_STATEMENT" ? 409 : 502 }) : NextResponse.json({ data: sent })
})
