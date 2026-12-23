/**
 * «AI fayl göndərir» beside the database (rules — lib/inbox/materials/ai-files).
 *
 * Both live reply paths take their files here and nowhere else: the reply engine of the social channels
 * (lib/social/ai-autoreply) and the WhatsApp assistant (api/v1/webhooks/whatsapp). `loadAiFiles` reads what the
 * model may choose from; `sendAiFiles` sends what was chosen, after the words, through the library's own sender.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import {
  aiFilesPrompt, aiSendsFilesOn, pickMaterials, readAiFilesSetting, settleFiles,
  type FileLanguage, type SettledFiles, type ShownMaterial,
} from "@/lib/inbox/materials/ai-files"
import { listMaterials, readMaterials, type MaterialRow } from "@/lib/inbox/materials/store"
import { reportLostMaterials, sendMaterials } from "@/lib/inbox/materials/send"

export interface AiFiles {
  shown: ShownMaterial<MaterialRow>[]
  /** What joins the rules of the prompt, after the company's facts were taken. */
  prompt: string
  settle: (reply: string) => SettledFiles<MaterialRow>
}

type Turn = { role: string; content: string }

/** The answer before the customer's message, and the last of the talk as text. */
function earlierTalk(turns: readonly Turn[]): { previousReply: string; earlier: string } {
  const before = turns.at(-1)?.role === "user" ? turns.slice(0, -1) : turns
  const last = before.at(-1)
  return { previousReply: last?.role === "assistant" ? last.content : "", earlier: before.slice(-4).map((turn) => turn.content).join("\n") }
}

/**
 * The files of this turn, or null: the organization's AI sends none, the channel takes none, or they could not be
 * read — the answer then goes as it always did.
 */
export async function loadAiFiles(input: {
  organizationId: string
  conversationId: string | null | undefined
  channel: string
  customerText: string
  turns: readonly Turn[]
  language: FileLanguage
}): Promise<AiFiles | null> {
  const { organizationId, conversationId, channel, customerText, language } = input
  if (!conversationId || !aiSendsFilesOn(channel)) return null
  try {
    const organization: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } })
    if (!readAiFilesSetting(organization?.settings).enabled) return null
    const [materials, sent] = await Promise.all([
      listMaterials(organizationId),
      prisma.$queryRaw(Prisma.sql`
        SELECT DISTINCT metadata->'material'->>'id' AS id FROM channel_messages
        WHERE "organizationId" = ${organizationId} AND "conversationId" = ${conversationId}
          AND direction = 'outbound' AND status <> 'failed' AND metadata->'material'->>'id' IS NOT NULL
      `) as Promise<Array<{ id: string }>>,
    ])
    const { previousReply, earlier } = earlierTalk(input.turns)
    const shown = pickMaterials({ materials, channel, customerText, earlier, language, alreadySent: new Set(sent.map((row) => row.id)) })
    return { shown, prompt: aiFilesPrompt(shown), settle: (reply) => settleFiles({ reply, shown, customerText, previousReply, language }) }
  } catch (error) {
    console.error("[inbox ai files] not read:", error instanceof Error ? error.message : error)
    return null
  }
}

/** The files after the words, one message each. One that did not go is red in the conversation, and the team is told. */
export async function sendAiFiles(opts: {
  orgId: string
  channel: string
  conversationId: string
  to: string
  contactId?: string | null
  channelConfigId?: string | null
  materialIds: readonly string[]
  /** The turn they belong to. */
  operation: string
  /** The answer handed the customer to a person: a file after it is no answer to them either. */
  escalated?: boolean
  /** A draft an employee let go: who. */
  approvedBy?: string
}): Promise<void> {
  const materials = await readMaterials(opts.orgId, opts.materialIds)
  const result = await sendMaterials({
    orgId: opts.orgId, channel: opts.channel, conversationId: opts.conversationId, to: opts.to, contactId: opts.contactId,
    channelConfigId: opts.channelConfigId, materials, by: "ai", operation: opts.operation,
    // Not `aiAutoReply`: the limits of answers an hour and a month count answers, not the files that go with them.
    extraMetadata: {
      autoReply: true, authorType: "ai", sentVia: "leaddrive_inbox", sentOnBehalfOfCompany: true,
      ...(opts.escalated ? { escalated: true } : {}),
      ...(opts.approvedBy ? { aiDraftApproved: true, approvedBy: opts.approvedBy } : {}),
    },
  })
  await reportLostMaterials({ orgId: opts.orgId, conversationId: opts.conversationId, channel: opts.channel, materials, lost: [...result.failed, ...result.skipped] })
}
