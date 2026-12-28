/**
 * An envelope that will not be full by its day is told of a week before (docs/mockups/funds): once for each day it is due,
 * in the morning, where the company hears of coming deadlines (the finance job, every six hours). The mark is taken before
 * anything is sent: of two runs at once one tells.
 */
import { prisma } from "@/lib/prisma"
import { readFinanceNotifSettings } from "@/lib/finance/notification-settings"
import { dayAt } from "@/lib/finance/forecast/weeks"
import { notifyEnvelopeShort } from "@/lib/finance/telegram-notify"
import { organizationToday } from "@/lib/finance/today"
import { daysTo, stateOf } from "./plan"
import { envelopeScene, loadPace, openEnvelopes } from "./store"

const [FIRST_HOUR, LAST_HOUR] = [8, 14]
export const TELL_DAYS = 7

export async function tellOfShortEnvelopes(org: { id: string; settings: unknown }, now: Date): Promise<number> {
  const { hour } = organizationToday(org.settings, now)
  if (hour < FIRST_HOUR || hour >= LAST_HOUR || !readFinanceNotifSettings(org.settings).advance.enabled) return 0
  const scene = await envelopeScene(org.id, now)
  const near = (await openEnvelopes(org.id, scene.today)).filter((one) => one.due && one.due >= scene.today && daysTo(scene.today, one.due) <= TELL_DAYS)
  if (near.length === 0) return 0
  const pace = await loadPace(org.id, scene)
  let told = 0
  for (const one of near) {
    const state = stateOf(one, pace[one.currency]?.perDay ?? 0, scene.today)
    if (state.id !== "short" || state.lack < 0.01) continue
    const due = dayAt(one.due!)
    const mine = await prisma.fundPlan.updateMany({ where: { fundId: one.id, organizationId: org.id, OR: [{ toldFor: null }, { toldFor: { not: due } }] }, data: { toldFor: due } })
    if (mine.count === 0) continue
    await notifyEnvelopeShort({ id: one.id, name: one.name, lack: state.lack, currency: one.currency, days: daysTo(scene.today, one.due!) }, org.id)
    told++
  }
  return told
}
