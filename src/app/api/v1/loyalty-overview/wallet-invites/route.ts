/**
 * «Отправить ссылку» on the wallet, on the loyalty dashboard (owner 2026-12-15).
 *
 * GET  → what a press would do now: how many members have the card in no phone
 *        wallet, who is not written to and why, the invite text's status at Meta
 *        (submitted on the first GET).
 * POST → the press: invite the ready members, at most a hundred of them.
 *
 * Only those who change the loyalty program press it (`loyalty` write); every
 * rule is in src/lib/loyalty/wallet-invites.ts.
 */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { planWalletInvites, sendWalletInvites } from "@/lib/loyalty/wallet-invites"

export const GET = withRlsAuth("loyalty", "write", async (_req, auth) => {
  try {
    return NextResponse.json({ success: true, data: await planWalletInvites(auth.orgId) })
  } catch (error) {
    console.error("[loyalty wallet invites] plan failed", error instanceof Error ? error.name : typeof error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const POST = withRlsAuth("loyalty", "write", async (_req, auth) => {
  try {
    const result = await sendWalletInvites(auth.orgId)
    if (!result.ok) return NextResponse.json({ success: false, code: result.code }, { status: result.code === "NOBODY" || result.code === "NO_WALLET" ? 409 : 422 })
    return NextResponse.json({ success: true, data: { sent: result.sent, failed: result.failed, skipped: result.skipped, left: result.left } })
  } catch (error) {
    console.error("[loyalty wallet invites] send failed", error instanceof Error ? error.name : typeof error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
