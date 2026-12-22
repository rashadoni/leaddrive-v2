/**
 * The customer said they will complain — the people who lead hear of it by themselves (owner 2026-12-23: «если клиент
 * … хочет пожаловаться, то сразу мы видим в аналитике … уведомлением»). Until then the call stood first in the queue
 * of «Söhbət analitikası» and waited for somebody to open the section.
 *
 * Told from the job that analyses calls, right after the verdict is stored: a few minutes after the call. A call is
 * judged once, so it is told once. A call that ended long ago (the job catching up on a week) is not news and is not told.
 *
 * Who: the working managers and administrators who have the telephony module open, each in their own language; the row
 * opens the call's card, where the customer's words stand with «Düzdür / Səhvdir» — the transcript may have misheard.
 * What: when and with whom, never the customer's words or number — a push is read on a locked screen.
 */
import { prisma } from "@/lib/prisma"
import { isManagerOrAbove } from "@/lib/constants"
import { complaintOnCallNotice } from "@/lib/notifications/crm-notice-text"
import { notifyPeopleInLanguage } from "@/lib/notifications/notify-in-language"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { userOpensModule } from "@/lib/user-module-access"
import type { SignalKind } from "./types"

export const CALL_COMPLAINT_ENTITY = "call_quality_complaint"
export const CALL_COMPLAINT_KIND = "call_quality.complaint"
/** Older than this is the job catching up, not something that happened now. */
export const COMPLAINT_NEWS_MS = 24 * 60 * 60_000

type Person = { id: string; role: string; name: string | null; isActive: boolean; hiddenModules: string[] }

export interface ComplaintCall { id: string; organizationId: string; createdAt: Date; callMode: string | null; userId: string | null }

/** Best effort: a notice that failed never costs the call its analysis. */
export async function tellSupervisorsOfComplaint(call: ComplaintCall, signals: ReadonlyArray<{ kind: SignalKind }>, organizationSettings: unknown, now: Date): Promise<void> {
  if (!signals.some((signal) => signal.kind === "complaint_intent")) return
  if (now.getTime() - call.createdAt.getTime() > COMPLAINT_NEWS_MS) return
  try {
    const people: Person[] = await prisma.user.findMany({
      where: { organizationId: call.organizationId, platformSupport: false },
      select: { id: true, role: true, name: true, isActive: true, hiddenModules: true },
    })
    const operator = call.callMode === "ai" ? null : people.find((person) => person.id === call.userId)?.name ?? null
    const at = new Intl.DateTimeFormat("ru-RU", {
      timeZone: organizationTimezone(organizationSettings) ?? "Asia/Baku", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
    }).format(call.createdAt)
    await notifyPeopleInLanguage({
      organizationId: call.organizationId,
      userIds: people.filter((person) => person.isActive && isManagerOrAbove(person.role) && userOpensModule(person, "voip")).map((person) => person.id),
      type: "warning",
      entityType: CALL_COMPLAINT_ENTITY,
      entityId: call.id,
      kind: CALL_COMPLAINT_KIND,
      push: true,
      text: complaintOnCallNotice({ at, ai: call.callMode === "ai", operator }),
    })
  } catch (error) {
    console.error("[call-quality] supervisors were not told of a complaint", error instanceof Error ? error.name : "unknown")
  }
}
