/**
 * «Materiallar» — the files and links a company sends to customers, in one place (owner 2026-12-23, plan
 * docs/module-plans/ai-agent-sales-gaps.md, step 4). A material is an inbox file (lib/inbox/inbox-upload) with a
 * name and one phrase «when to send it».
 *
 * The file is never overwritten: a message already sent points at it. A new file is a new address; the old one
 * leaves the disk only when no message carries it. Everything here runs in the caller's tenant context.
 */
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { readInboxAttachment } from "@/lib/inbox-attachment"
import { removeInboxFile } from "@/lib/inbox/inbox-upload"
import { utc } from "@/lib/inbox/follow-ups-sql"
import { validateUploadBytes } from "@/lib/upload-security"
import {
  MATERIAL_IMAGE_MAX_BYTES,
  MATERIAL_LANGUAGES,
  MATERIAL_MAX_BYTES,
  MATERIAL_NAME_MAX,
  MATERIAL_THUMB_MAX_BYTES,
  MATERIAL_WHEN_MAX,
  MATERIALS_PER_ORGANIZATION,
  MATERIALS_PER_REPLY,
  materialLink,
  materialTypeOf,
  videoCodecOf,
  type MaterialKind,
  type MaterialLanguage,
} from "@/lib/inbox/materials/limits"

export interface MaterialRow {
  id: string
  organizationId: string
  kind: MaterialKind
  name: string
  whenToSend: string
  language: MaterialLanguage
  fileUrl: string | null
  thumbUrl: string | null
  originalName: string | null
  mimeType: string | null
  sizeBytes: number | null
  videoCodec: string | null
  linkUrl: string | null
  providerRefs: unknown
  createdAt: Date
}

/** Who a material went out by. */
export const MATERIAL_SENDERS = ["staff", "rule", "ai"] as const
export type MaterialSender = (typeof MATERIAL_SENDERS)[number]

export type MaterialUse = { customers: number } & Record<MaterialSender, number>
/** What the screens get. The channels' own ids for the file stay on the server. */
export type MaterialView = Omit<MaterialRow, "organizationId" | "providerRefs"> & { sent?: MaterialUse; rules?: string[] }

const viewOf = ({ organizationId: _org, providerRefs: _refs, ...row }: MaterialRow): MaterialView => row

export async function listMaterials(orgId: string): Promise<MaterialRow[]> {
  return prisma.inboxMaterial.findMany({ where: { organizationId: orgId }, orderBy: [{ createdAt: "desc" }, { id: "asc" }] }) as Promise<MaterialRow[]>
}

export async function readMaterial(orgId: string, id: string): Promise<MaterialRow | null> {
  return prisma.inboxMaterial.findFirst({ where: { id, organizationId: orgId } }) as Promise<MaterialRow | null>
}

/** These materials in the order they were named; one that is gone is left out. */
export async function readMaterials(orgId: string, ids: readonly string[]): Promise<MaterialRow[]> {
  if (ids.length === 0) return []
  const rows = (await prisma.inboxMaterial.findMany({ where: { organizationId: orgId, id: { in: [...ids] } } })) as MaterialRow[]
  const byId = new Map(rows.map((row) => [row.id, row]))
  return ids.flatMap((id) => byId.get(id) ?? [])
}

const USE_DAYS = 30

/** The library as the page shows it: every material with whom it reached in thirty days and which rules send it. */
export async function materialsWithUse(orgId: string, now = new Date()): Promise<MaterialView[]> {
  const since = new Date(now.getTime() - USE_DAYS * 24 * 60 * 60 * 1000)
  const [rows, counts, rules] = await Promise.all([
    listMaterials(orgId),
    prisma.$queryRaw(Prisma.sql`
      SELECT metadata->'material'->>'id' AS id, metadata->'material'->>'by' AS by,
             COUNT(DISTINCT COALESCE("conversationId", "to"))::int AS customers
      FROM channel_messages
      WHERE "organizationId" = ${orgId} AND direction = 'outbound' AND status <> 'failed'
        AND "createdAt" >= ${utc(since)} AND metadata->'material'->>'id' IS NOT NULL
      GROUP BY GROUPING SETS ((metadata->'material'->>'id'), (metadata->'material'->>'id', metadata->'material'->>'by'))
    `) as Promise<Array<{ id: string; by: string | null; customers: number }>>,
    prisma.chatbotRule.findMany({ where: { organizationId: orgId, NOT: { materialIds: { isEmpty: true } } }, select: { name: true, materialIds: true } }) as Promise<Array<{ name: string; materialIds: string[] }>>,
  ])
  const use = new Map<string, MaterialUse>()
  for (const count of counts) {
    const entry = use.get(count.id) ?? { customers: 0, staff: 0, rule: 0, ai: 0 }
    if (count.by === null) entry.customers = count.customers
    else if ((MATERIAL_SENDERS as readonly string[]).includes(count.by)) entry[count.by as MaterialSender] = count.customers
    use.set(count.id, entry)
  }
  return rows.map((row) => ({
    ...viewOf(row),
    sent: use.get(row.id) ?? { customers: 0, staff: 0, rule: 0, ai: 0 },
    rules: rules.filter((rule) => rule.materialIds.includes(row.id)).map((rule) => rule.name),
  }))
}

/** What a person sends to keep a material. `field` names the place of the form a refusal belongs to. */
export type MaterialProblem = { field: "name" | "when" | "language" | "file" | "link" | "limit"; problem: string }
type Outcome = { ok: true; material: MaterialView } | { ok: false; error: MaterialProblem } | { ok: false; error: null }
const no = (field: MaterialProblem["field"], problem: string): { ok: false; error: MaterialProblem } => ({ ok: false, error: { field, problem } })

type Words = { name?: string; whenToSend?: string; language?: MaterialLanguage }
type Content = Pick<MaterialRow, "kind" | "fileUrl" | "thumbUrl" | "originalName" | "mimeType" | "sizeBytes" | "videoCodec" | "linkUrl">

function readWords(body: Record<string, unknown>, creating: boolean): { ok: true; words: Words } | { ok: false; error: MaterialProblem } {
  const words: Words = {}
  if (creating || body.name !== undefined) {
    const name = typeof body.name === "string" ? body.name.normalize("NFC").replace(/\s+/gu, " ").trim() : ""
    if (!name) return no("name", "empty")
    if (name.length > MATERIAL_NAME_MAX) return no("name", "long")
    words.name = name
  }
  if (creating || body.whenToSend !== undefined) {
    const when = typeof body.whenToSend === "string" ? body.whenToSend.normalize("NFC").replace(/\s+/gu, " ").trim() : ""
    if (!when) return no("when", "empty")
    if (when.length > MATERIAL_WHEN_MAX) return no("when", "long")
    words.whenToSend = when
  }
  if (body.language !== undefined) {
    if (!(MATERIAL_LANGUAGES as readonly unknown[]).includes(body.language)) return no("language", "unknown")
    words.language = body.language as MaterialLanguage
  }
  return { ok: true, words }
}

/**
 * The file or the link itself. The browser has uploaded the bytes and names only their address; what they are is
 * read here from the bytes, never taken from the request.
 */
async function readContent(orgId: string, body: Record<string, unknown>): Promise<{ ok: true; content: Content } | { ok: false; error: MaterialProblem }> {
  if (body.linkUrl !== undefined && body.linkUrl !== null) {
    const link = typeof body.linkUrl === "string" ? materialLink(body.linkUrl) : null
    if (!link) return no("link", "invalid")
    return { ok: true, content: { kind: "link", linkUrl: link, fileUrl: null, thumbUrl: null, originalName: null, mimeType: null, sizeBytes: null, videoCodec: null } }
  }
  const fileUrl = typeof body.fileUrl === "string" ? body.fileUrl : ""
  const type = materialTypeOf(fileUrl)
  const file = type ? await readInboxAttachment(fileUrl, orgId) : null
  if (!type || !file) return no("file", type ? "missing" : "type")
  const size = file.buffer.byteLength
  if (size > MATERIAL_MAX_BYTES) return no("file", "too_big")
  if (type.kind === "image" && size > MATERIAL_IMAGE_MAX_BYTES) return no("file", "image_too_big")
  if (validateUploadBytes(type.mime, file.buffer)) return no("file", "content")

  let thumbUrl: string | null = null
  if (typeof body.thumbUrl === "string" && body.thumbUrl) {
    const thumb = materialTypeOf(body.thumbUrl)?.mime === "image/jpeg" ? await readInboxAttachment(body.thumbUrl, orgId) : null
    // A tile without its small picture is drawn with an icon: not a reason to refuse the file.
    if (thumb && thumb.buffer.byteLength <= MATERIAL_THUMB_MAX_BYTES && !validateUploadBytes("image/jpeg", thumb.buffer)) thumbUrl = body.thumbUrl
  }
  const originalName = typeof body.originalName === "string" ? body.originalName.normalize("NFC").replace(/[\u0000-\u001f\u007f]/gu, " ").trim().slice(0, 255) || null : null
  return {
    ok: true,
    content: {
      kind: type.kind, fileUrl, thumbUrl, originalName, mimeType: type.mime, sizeBytes: size, linkUrl: null,
      videoCodec: type.kind === "video" ? videoCodecOf(file.buffer) : null,
    },
  }
}

const inBody = (body: Record<string, unknown>) => (body.fileUrl !== undefined && body.fileUrl !== null) || (body.linkUrl !== undefined && body.linkUrl !== null)

export async function createMaterial(orgId: string, userId: string, raw: unknown): Promise<Outcome> {
  const body = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
  const words = readWords(body, true)
  if (!words.ok) return words
  const content = await readContent(orgId, body)
  if (!content.ok) return content
  if ((await prisma.inboxMaterial.count({ where: { organizationId: orgId } })) >= MATERIALS_PER_ORGANIZATION) return no("limit", "many")
  const row = (await prisma.inboxMaterial.create({
    data: { organizationId: orgId, createdBy: userId, name: words.words.name!, whenToSend: words.words.whenToSend!, language: words.words.language ?? "any", ...content.content },
  })) as MaterialRow
  await logAudit(orgId, "create", "inbox_material", row.id, row.name, { userId, newValue: journal(row) })
  return { ok: true, material: viewOf(row) }
}

export async function updateMaterial(orgId: string, userId: string, id: string, raw: unknown): Promise<Outcome> {
  const before = await readMaterial(orgId, id)
  if (!before) return { ok: false, error: null }
  const body = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
  const words = readWords(body, false)
  if (!words.ok) return words
  let content: Content | null = null
  if (inBody(body) && !(body.fileUrl === before.fileUrl && before.fileUrl)) {
    const read = await readContent(orgId, body)
    if (!read.ok) return read
    content = read.content
  }
  const { count } = await prisma.inboxMaterial.updateMany({
    where: { id, organizationId: orgId },
    // The channels knew the old file by these ids.
    data: { ...words.words, ...(content ? { ...content, providerRefs: {} } : {}) },
  })
  if (count !== 1) return { ok: false, error: null }
  const after = (await readMaterial(orgId, id))!
  await logAudit(orgId, "update", "inbox_material", id, after.name, { userId, oldValue: journal(before), newValue: journal(after) })
  if (content) await dropFiles(orgId, before)
  return { ok: true, material: viewOf(after) }
}

/** Takes it out of the library and out of every rule that sent it. What customers already have stays with them. */
export async function deleteMaterial(orgId: string, userId: string, id: string): Promise<boolean> {
  const before = await readMaterial(orgId, id)
  if (!before) return false
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`UPDATE chatbot_rules SET "materialIds" = array_remove("materialIds", ${id}) WHERE "organizationId" = ${orgId} AND ${id} = ANY("materialIds")`
    await tx.inboxMaterial.deleteMany({ where: { id, organizationId: orgId } })
  })
  await logAudit(orgId, "delete", "inbox_material", id, before.name, { userId, oldValue: journal(before) })
  await dropFiles(orgId, before)
  return true
}

const journal = (row: MaterialRow) => ({ name: row.name, whenToSend: row.whenToSend, language: row.language, kind: row.kind, originalName: row.originalName, linkUrl: row.linkUrl })

/** The bytes of a material that is gone — unless a message still shows them. An internal price list put here by mistake does not stay on the disk. */
async function dropFiles(orgId: string, row: MaterialRow): Promise<void> {
  if (row.thumbUrl) await removeInboxFile(orgId, row.thumbUrl)
  if (!row.fileUrl) return
  const [message, material] = await Promise.all([
    prisma.channelMessage.findFirst({ where: { organizationId: orgId, mediaUrl: row.fileUrl }, select: { id: true } }),
    prisma.inboxMaterial.findFirst({ where: { organizationId: orgId, fileUrl: row.fileUrl }, select: { id: true } }),
  ])
  if (!message && !material) await removeInboxFile(orgId, row.fileUrl)
}

/** `materialIds` of a rule from a request: materials of THIS organization, three at most, in the order given. */
export async function readRuleMaterialIds(orgId: string, raw: unknown): Promise<{ ids: string[] } | { error: string }> {
  if (!Array.isArray(raw) || !raw.every((id) => typeof id === "string" && id.trim().length > 0)) return { error: "materialIds must be a list of material ids" }
  const ids = Array.from(new Set(raw.map((id: string) => id.trim())))
  if (ids.length > MATERIALS_PER_REPLY) return { error: `materialIds: at most ${MATERIALS_PER_REPLY} files` }
  const found = await readMaterials(orgId, ids)
  return found.length === ids.length ? { ids } : { error: "Invalid materialIds" }
}
