import { NextResponse } from "next/server"
import { checkPermission } from "@/lib/permissions"
import { withRlsAuth } from "@/lib/with-rls"
import { logAudit } from "@/lib/prisma"
import { withConversationChannelAccess } from "@/lib/inbox/channel-access"
import { withInboxSessionWrite } from "@/lib/inbox/route-auth"
import { forgetConversation, readMemoryView } from "@/lib/inbox/ai-memory-view"

/**
 * «Что ИИ помнит» of one conversation (lib/inbox/ai-memory-view): the summary the model reads, how many
 * of the messages it reads and which CRM facts stand in its card. `mayForget` — whether this person's
 * «Yaddaşı sil» would be accepted, so the panel draws no button the server refuses.
 */
export const GET = withRlsAuth("inbox", "read", withConversationChannelAccess(async (_req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const view = await readMemoryView({ organizationId: auth.orgId, conversationId: id })
  if (!view) return NextResponse.json({ error: "Not found" }, { status: 404 })
  return NextResponse.json({ success: true, data: { ...view, mayForget: checkPermission(auth.role, "inbox", "write") } })
}))

/**
 * «Yaddaşı sil»: from this moment the AI reads nothing written in the conversation before. No message
 * is deleted. A person's action — browser session and inbox write, like every inbox mutation.
 */
export const DELETE = withInboxSessionWrite(withConversationChannelAccess(async (_req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const forgotten = await forgetConversation({ organizationId: auth.orgId, conversationId: id, userId: auth.userId })
  if (!forgotten) return NextResponse.json({ error: "Not found" }, { status: 404 })
  void logAudit(auth.orgId, "update", "conversation", id, "AI memory erased", { userId: auth.userId })
  const view = await readMemoryView({ organizationId: auth.orgId, conversationId: id })
  return NextResponse.json({ success: true, data: view ? { ...view, mayForget: true } : null })
}))
