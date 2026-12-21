/**
 * «Razı deyiləm» reaches the people who decide it (owner 2026-12-21: «Колокольчик и пуш»). Until then a
 * disagreement was only a bar on «Operatorlar» and in the call's card: nobody was told, and the employee
 * waited for somebody to happen to open the section.
 *
 * Who is told: the working managers and administrators of the organization who have the telephony module
 * open — the people `decideDispute` takes a decision from — and never the employee who disagreed, even when
 * that employee is a manager. Each in their own language; the row opens the call's card.
 *
 * What is said: who disagreed, and nothing of what they wrote — a push is read on a locked screen.
 * After the commit and best effort: a notice that failed never undoes a disagreement.
 */
import { prisma } from "@/lib/prisma"
import { isManagerOrAbove } from "@/lib/constants"
import { checklistDisputeNotice } from "@/lib/notifications/crm-notice-text"
import { notifyPeopleInLanguage } from "@/lib/notifications/notify-in-language"
import { userOpensModule } from "@/lib/user-module-access"

export const CALL_DISPUTE_ENTITY = "call_quality_dispute"
export const CALL_DISPUTE_KIND = "call_quality.dispute"

type Person = { id: string; role: string; name: string | null; hiddenModules: string[] }

export async function tellSupervisorsOfDispute(input: { organizationId: string; callId: string; operatorId: string }): Promise<void> {
  try {
    const people: Person[] = await prisma.user.findMany({
      where: { organizationId: input.organizationId, isActive: true, platformSupport: false },
      select: { id: true, role: true, name: true, hiddenModules: true },
    })
    const operator = people.find((person) => person.id === input.operatorId)?.name ?? null
    const supervisors = people
      .filter((person) => person.id !== input.operatorId && isManagerOrAbove(person.role) && userOpensModule(person, "voip"))
      .map((person) => person.id)
    await notifyPeopleInLanguage({
      organizationId: input.organizationId,
      userIds: supervisors,
      type: "warning",
      entityType: CALL_DISPUTE_ENTITY,
      entityId: input.callId,
      kind: CALL_DISPUTE_KIND,
      push: true,
      text: checklistDisputeNotice({ operator }),
    })
  } catch (error) {
    console.error("[call-quality] supervisors were not told of a disagreement", error instanceof Error ? error.name : "unknown")
  }
}
