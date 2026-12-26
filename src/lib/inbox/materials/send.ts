/**
 * Sending a material to a customer: one message of its own per file, through the inbox's common sender
 * (lib/inbox/send-conversation-reply), which knows every channel's transport, window and row. Whether the channel
 * carries the file is asked first (materialGoes) — one it does not carry is not tried.
 */
import { createHash } from "node:crypto"
import { prisma } from "@/lib/prisma"
import { readInboxAttachment } from "@/lib/inbox-attachment"
import { materialGoes, materialLinkText } from "@/lib/inbox/materials/limits"
import { providerRefFresh, readProviderRefs, type ProviderMediaRefs } from "@/lib/inbox/materials/provider-refs"
import { readMaterials, type MaterialRow, type MaterialSender } from "@/lib/inbox/materials/store"
import { sendConversationReply, type ConversationReplyAttachment, type ConversationReplyChannel } from "@/lib/inbox/send-conversation-reply"
import { notifyInboxTeam } from "@/lib/inbox/escalation"
import { materialNotDeliveredNotice } from "@/lib/notifications/crm-notice-text"
import { announcedFileName } from "@/lib/tasks/file-download-name"

/** The ids the channels gave this file, read and written on its row. */
function refsOf(material: MaterialRow, now: number): ProviderMediaRefs {
  const refs = readProviderRefs(material.providerRefs)
  return {
    // Telegram's id has no end; WhatsApp's lives thirty days.
    peek: (key) => (key.startsWith("tg:") || providerRefFresh(refs[key], now) ? refs[key]?.id ?? null : null),
    put: async (key, id) => {
      const value = { id, at: new Date().toISOString() }
      refs[key] = value
      // Only this key, only while the row still holds this very file: a replaced one has ids of its own.
      await prisma.$executeRaw`
        UPDATE inbox_materials SET "providerRefs" = "providerRefs" || ${JSON.stringify({ [key]: value })}::jsonb
        WHERE id = ${material.id} AND "organizationId" = ${material.organizationId} AND "fileUrl" = ${material.fileUrl}
      `
    },
    forget: async (key) => {
      delete refs[key]
      await prisma.$executeRaw`UPDATE inbox_materials SET "providerRefs" = "providerRefs" - ${key} WHERE id = ${material.id} AND "organizationId" = ${material.organizationId}`
    },
  }
}

/** A material as an attachment of the common sender; null for a link, which goes as text. */
export function materialAttachment(material: MaterialRow, now = Date.now()): ConversationReplyAttachment | null {
  const url = material.fileUrl
  if (!url) return null
  return {
    buffer: async () => {
      const file = await readInboxAttachment(url, material.organizationId)
      if (!file) throw new Error("The file is not on the disk")
      return file.buffer
    },
    mime: material.mimeType ?? "application/octet-stream",
    filename: announcedFileName(material.name, url),
    url,
    named: true,
    refs: refsOf(material, now),
  }
}

/** What the outbound row says about it; the library counts its uses by this. */
export const materialMark = (material: MaterialRow, by: MaterialSender) => ({ material: { id: material.id, name: material.name, kind: material.kind, by } })

export interface SendMaterialsResult {
  sent: string[]
  /** The channel was asked and did not take it. */
  failed: string[]
  /** This channel carries no such file: not tried. */
  skipped: string[]
}

export async function sendMaterials(opts: {
  orgId: string
  channel: string
  conversationId: string
  to: string
  contactId?: string | null
  channelConfigId?: string | null
  materials: readonly MaterialRow[]
  by: MaterialSender
  extraMetadata?: Record<string, unknown>
  /** One operation: a repeat of the same turn is the same send (TikTok's ledger asks for it). */
  operation: string
}): Promise<SendMaterialsResult> {
  const result: SendMaterialsResult = { sent: [], failed: [], skipped: [] }
  for (const material of opts.materials) {
    if (!materialGoes(material, opts.channel).ok) {
      result.skipped.push(material.id)
      continue
    }
    const reply = await sendConversationReply({
      organizationId: opts.orgId,
      channel: opts.channel as ConversationReplyChannel,
      to: opts.to,
      body: material.kind === "link" ? materialLinkText(material) : "",
      contactId: opts.contactId ?? null,
      conversationId: opts.conversationId,
      channelConfigId: opts.channelConfigId ?? null,
      attachment: materialAttachment(material),
      extraMetadata: { ...opts.extraMetadata, ...materialMark(material, opts.by) },
      deliveryIdempotency: {
        source: "chatbot",
        key: createHash("sha256").update(`material:v1\0${opts.orgId}\0${opts.conversationId}\0${opts.operation}\0${material.id}`).digest("hex"),
      },
    }).catch((error: unknown) => {
      console.error("[inbox materials] send failed:", error)
      return { success: false as const }
    })
    result[reply.success ? "sent" : "failed"].push(material.id)
  }
  return result
}

/** The customer was told of a file that did not go: the team sends it by hand. */
export async function reportLostMaterials(opts: { orgId: string; conversationId: string; channel: string; materials: readonly MaterialRow[]; lost: readonly string[] }): Promise<void> {
  const names = opts.materials.filter((material) => opts.lost.includes(material.id)).map((material) => material.name)
  if (names.length === 0) return
  await notifyInboxTeam({ orgId: opts.orgId, conversationId: opts.conversationId, text: materialNotDeliveredNotice({ material: names.join(", "), channel: opts.channel }) })
}

/**
 * The files of an «Автоответы» rule, after its text is with the customer. The team hears about a file the channel
 * refused: the customer was told it is coming. A file this channel does not carry is only left out — the rule's
 * own screen has said so.
 */
export async function sendRuleMaterials(opts: {
  orgId: string
  channel: string
  conversationId: string
  to: string
  contactId?: string | null
  channelConfigId?: string | null
  ruleId: string
  materialIds: readonly string[]
  operation: string
}): Promise<SendMaterialsResult> {
  const materials = await readMaterials(opts.orgId, opts.materialIds)
  const conversation: { channelConfigId: string | null } | null = opts.channelConfigId
    ? null
    : await prisma.socialConversation.findFirst({ where: { id: opts.conversationId, organizationId: opts.orgId }, select: { channelConfigId: true } })
  const result = await sendMaterials({
    orgId: opts.orgId, channel: opts.channel, conversationId: opts.conversationId, to: opts.to, contactId: opts.contactId,
    channelConfigId: opts.channelConfigId ?? conversation?.channelConfigId ?? null,
    materials, by: "rule", operation: opts.operation,
    extraMetadata: { autoReply: true, chatbotRuleId: opts.ruleId },
  })
  await reportLostMaterials({ orgId: opts.orgId, conversationId: opts.conversationId, channel: opts.channel, materials, lost: result.failed })
  return result
}

/** Sends in flight, for whoever has to wait until they are over (tests). */
const inFlight = new Set<Promise<unknown>>()
export function trackMaterialSend(send: Promise<unknown>): void {
  const settled = send.catch((error: unknown) => console.error("[inbox materials] rule files failed:", error)).finally(() => inFlight.delete(settled))
  inFlight.add(settled)
}
export async function materialSendsSettled(): Promise<void> {
  while (inFlight.size > 0) await Promise.all([...inFlight])
}
