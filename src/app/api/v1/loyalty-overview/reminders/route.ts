/**
 * «Напомнить в WhatsApp» on the loyalty dashboard (owner 2026-12-07).
 *
 * GET  → what a press would do now: how many members, who is not written to
 *        and why, the reminder text's status at Meta (submitted on the first GET).
 * POST → the press: remind the ready members, at most a hundred of them.
 *
 * Only those who change the loyalty program press it (`loyalty` write); every
 * rule is in src/lib/loyalty/reward-reminders.ts.
 */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { planRewardReminders, sendRewardReminders } from "@/lib/loyalty/reward-reminders"

export const GET = withRlsAuth("loyalty", "write", async (_req, auth) => {
  try {
    return NextResponse.json({ success: true, data: await planRewardReminders(auth.orgId) })
  } catch (error) {
    console.error("[loyalty reminders] plan failed", error instanceof Error ? error.name : typeof error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const POST = withRlsAuth("loyalty", "write", async (_req, auth) => {
  try {
    const result = await sendRewardReminders(auth.orgId)
    if (!result.ok) return NextResponse.json({ success: false, code: result.code }, { status: result.code === "NO_REWARD" ? 409 : 422 })
    return NextResponse.json({ success: true, data: { sent: result.sent, failed: result.failed, skipped: result.skipped, left: result.left } })
  } catch (error) {
    console.error("[loyalty reminders] send failed", error instanceof Error ? error.name : typeof error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
