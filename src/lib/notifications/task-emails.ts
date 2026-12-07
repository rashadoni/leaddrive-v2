/**
 * Письма о задачах на почту — один выключатель у каждого человека.
 *
 * Zeytun, 2026-12-07. Nazrin (head of marketing, the person who follows every
 * board task): «можно сделать так, чтобы я эти уведомления не получала? у меня
 * и так много мейлов». Owner: «Да, делай». Until this day the mail about a task
 * — a new task given to you, a task handed to you, a promise to a customer
 * written down after a call — went out whatever the person had set: the
 * notification settings governed only the push.
 *
 * One switch, kept by the person in `UserPreference.data.taskEmails`; it is on
 * until she switches it off. It silences the MAIL only: the bell row and the
 * push stay, so a task handed to her is still in front of her in the CRM.
 *
 * A new place that mails a person about a task asks `recipientWantsTaskEmails`
 * first. `createNotification` asks it for every mail about an entity of type
 * "task", so a call site that mails through it needs nothing more.
 */

import { prisma } from "@/lib/prisma"

export const TASK_EMAILS_KEY = "taskEmails"

/** On unless the person switched it off; anything but an explicit `false` keeps the mail. */
export function taskEmailsOn(preferenceData: unknown): boolean {
  if (!preferenceData || typeof preferenceData !== "object" || Array.isArray(preferenceData)) return true
  return (preferenceData as Record<string, unknown>)[TASK_EMAILS_KEY] !== false
}

/**
 * Whether this person still wants mail about tasks. A read that fails keeps the
 * mail — mailing a task was the rule before the switch existed, and a missed
 * task costs more than an unwanted letter.
 */
export async function recipientWantsTaskEmails(userId: string): Promise<boolean> {
  try {
    const row = await prisma.userPreference.findUnique({ where: { userId }, select: { data: true } })
    return taskEmailsOn(row?.data)
  } catch {
    return true
  }
}
