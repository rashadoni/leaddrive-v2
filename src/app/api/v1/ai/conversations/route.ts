import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { listConversations } from "@/lib/ai/conversations"

/** The reader's own conversations with Da Vinci, the newest first (src/lib/ai/conversations.ts). */
export const GET = withRlsAuth("ai", "read", async (req, { orgId, userId }) =>
  NextResponse.json({ success: true, data: await listConversations({ orgId, userId }, req.nextUrl.searchParams.get("before")) }))
