import { NextResponse } from "next/server"
import { withRlsSessionAuth } from "@/lib/with-rls"

/**
 * Returns the VAPID public key so the browser can call pushManager.subscribe.
 * Any signed-in person may ask: see ../subscribe/route.ts.
 */
export const GET = withRlsSessionAuth(async () => {
  const key = process.env.VAPID_PUBLIC_KEY
  if (!key) {
    return NextResponse.json({ success: false, error: "VAPID not configured" }, { status: 503 })
  }
  return NextResponse.json({ success: true, data: { publicKey: key } })
})
