import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { loadReminderChat, type ChatAuth } from "@/lib/invoices/whatsapp/chat"

/** What was written and answered in WhatsApp around the reminders of this invoice; `null` — nothing, or not this reader's to see. */
export const GET = withRlsAuth("invoices", "read", async (_req, auth, { params }: { params: Promise<{ id: string }> }) =>
  NextResponse.json({ success: true, data: await loadReminderChat(auth as ChatAuth, (await params).id) }))
