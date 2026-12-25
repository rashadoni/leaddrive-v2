import { prisma } from "@/lib/prisma"
import { readReplyTone } from "./model"
import type { ReplyTone } from "./options"

const VOICE: Record<ReplyTone, string> = {
  warm: "Sounds warm and personal, as a kind person of the company would write; no officialese.",
  formal: "Sounds formal and restrained: the polite form of address, full sentences, no colloquial words and no exclamation marks.",
  short: "Is as short as it can be: one or two brief sentences, under 120 characters.",
}

/** The rule for the prompt, in the company's chosen tone; none chosen, or not read — the draft is written as before. */
export async function companyReplyVoice(organizationId: string): Promise<string | null> {
  try {
    const organization: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } })
    const tone = readReplyTone(organization?.settings)
    return tone && VOICE[tone]
  } catch (error) {
    console.error("[social-reply] the tone was not read", error instanceof Error ? error.name : typeof error)
    return null
  }
}
