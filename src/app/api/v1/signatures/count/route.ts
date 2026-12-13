import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { countMyTurn } from "@/lib/sign-docs/list"

/** GET /api/v1/signatures/count — documents waiting for this person's own signature: the number in the menu. */
export const GET = withRlsAuth("signatures", "read", async (_req, auth) => {
  const count = auth.userId ? await countMyTurn(auth.orgId, auth.userId, new Date()) : 0
  return NextResponse.json({ success: true, data: { count } })
})
