import { COMPANY_EMAIL } from "@/lib/constants"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { sendDemoOpenedNotification } from "./email"

export type DemoEmailConfirmation = "confirmed" | "already_confirmed" | "failed"

/**
 * The request's address is proven: the prospect opened the link that was sent
 * only to that mailbox and pressed the button on the page. The request is
 * marked, and the owner hears that the demo he allowed is being looked at —
 * exactly once, whoever wins the claim.
 *
 * Until 2026-12-27 this was the first the owner heard of a request at all.
 * Since then the request itself asks him first (src/lib/access-gate), and
 * there is no link to open before he has said yes.
 *
 * Never throws: the prospect's demo does not wait on the owner's inbox. If
 * the notification fails, the request is still confirmed in Demo Center.
 */
export async function confirmDemoRequestEmail(requestId: string, now: Date = new Date()): Promise<DemoEmailConfirmation> {
  try {
    const claimed = await runWithRlsBypass(() =>
      prisma.demoRequest.updateMany({
        where: { id: requestId, emailConfirmedAt: null },
        data: { emailConfirmedAt: now },
      }),
    )
    if (!claimed.count) return "already_confirmed"

    const request = await runWithRlsBypass(() =>
      prisma.demoRequest.findUnique({
        where: { id: requestId },
        select: { id: true, name: true, company: true, email: true, phone: true },
      }),
    )
    if (!request) return "failed"

    const delivery = await sendDemoOpenedNotification({
      to: COMPANY_EMAIL,
      requestId: request.id,
      name: request.name,
      company: request.company,
      email: request.email,
      phone: request.phone,
    })
    if (!delivery.success) {
      console.error("[demo-email-confirmation] owner notification not delivered", { requestId, error: delivery.error })
    }
    return "confirmed"
  } catch (error) {
    console.error("[demo-email-confirmation] could not confirm", { requestId }, error)
    return "failed"
  }
}
