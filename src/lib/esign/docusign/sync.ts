/**
 * What happened at DocuSign, brought here.
 *
 * One function reads one envelope and applies it — whoever asked: DocuSign's call (the webhook) or the minute
 * task, which looks at every open envelope by itself every twenty minutes, as DocuSign asks of those who poll.
 * What is applied is only what DocuSign answered to our own key; the call's contents are never read.
 *
 * The minute task also finishes what a request could not:
 *   • an envelope void here (the contract withdrawn, terminated, signed on paper, sent again) is withdrawn there;
 *   • an envelope claimed here whose sending never finished is looked for under our id, and withdrawn;
 *   • the signed PDF of a completed envelope is fetched and kept as a file of the contract.
 */
import crypto from "node:crypto"
import path from "node:path"
import { mkdir, unlink, writeFile } from "node:fs/promises"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { withJobLease } from "@/lib/cron/job-lease"
import { sealTenantFile } from "@/lib/crypto/tenant-file-encryption"
import { SIGNED_COPY_PURPOSE } from "@/lib/clm/paper-signature"
import { buildAuditEvent } from "@/lib/esign/audit-event-builder"
import { SignConflictError, announceCompleted, announceDeclined, completeContractEnvelope, scheduleRenewalReminders } from "@/lib/esign/contract-completion"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { runtimePublicUploadDirectory } from "@/lib/runtime-paths"
import { DocuSignError, recipientIdOf, type DocuSignEnvelopeState } from "./client"
import { DOCUSIGN, openDocuSign } from "./config"

const OPEN = ["sent", "in_progress"]
/** DocuSign's rule for those who poll: not oftener than once in fifteen minutes an envelope; they advise twenty. */
const LOOK_AGAIN_MS = 20 * 60_000
/** A sending takes seconds; this old, it is over whatever became of it. */
const ABANDONED_MS = 10 * 60_000
/** DocuSign forgets our id after seven days. */
const TRANSACTION_MS = 7 * 86_400_000
const BATCH = 25
/** Not withdrawn at DocuSign yet: tried again with the pause of a look, not every minute. */
const WITHDRAW_FAILED = "withdraw_failed"
const SIGNED_AFTER_WITHDRAWAL = "signed_after_withdrawal"

export type SyncOutcome = "applied" | "unchanged" | "closed" | "not_connected"

/** Reads the envelope at DocuSign and applies it. In the organization's own scope. */
export async function syncDocuSignEnvelope(orgId: string, envelopeId: string, now = new Date()): Promise<SyncOutcome> {
  const row = await prisma.esignEnvelope.findFirst({
    where: { id: envelopeId, organizationId: orgId, provider: DOCUSIGN },
    select: { id: true, status: true, contractId: true, externalEnvelopeId: true, externalClosedAt: true },
  })
  if (!row?.externalEnvelopeId || !row.contractId || row.externalClosedAt || !OPEN.includes(row.status)) return "closed"
  const docuSign = await openDocuSign(orgId)
  if (!docuSign) return "not_connected"
  // Written before the question: an envelope that cannot be read waits its twenty minutes like any other.
  await prisma.esignEnvelope.updateMany({ where: { id: envelopeId, organizationId: orgId }, data: { externalCheckedAt: now } })
  const state = await docuSign.api.readEnvelope(row.externalEnvelopeId)
  const changed = await applyState(orgId, row.contractId, envelopeId, state, now)
  if (state.status === "completed") await fetchSignedFile(orgId, envelopeId).catch((error) => log("signed file", envelopeId, error))
  return changed ? "applied" : "unchanged"
}

interface SignerNow {
  id: string
  fullName: string
  role: string
  status: string
  viewedAt: Date | null
}

async function applyState(orgId: string, contractId: string, envelopeId: string, state: DocuSignEnvelopeState, now: Date): Promise<boolean> {
  let refusedBy: string | null = null
  let completed = false
  let changed = false
  for (let attempt = 0; ; attempt++) {
    refusedBy = null
    completed = false
    changed = false
    try {
      await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        // The order every writer of these rows takes them in (src/app/api/v1/sign/[token]/route.ts).
        await tx.$queryRaw`SELECT id FROM "contracts" WHERE id = ${contractId} AND "organizationId" = ${orgId} FOR UPDATE`
        await tx.$queryRaw`SELECT id FROM "esign_envelopes" WHERE id = ${envelopeId} FOR UPDATE`
        const envelope = await tx.esignEnvelope.findFirst({
          where: { id: envelopeId, organizationId: orgId },
          select: { status: true, expiresAt: true, contractVersionId: true, boundContentHash: true, signers: { orderBy: { order: "asc" }, select: { id: true, fullName: true, role: true, status: true, viewedAt: true } } },
        })
        // Void here meanwhile: withdrawing it there is the minute task's.
        if (!envelope || !OPEN.includes(envelope.status)) return
        const audit = async (event: Omit<Parameters<typeof buildAuditEvent>[0], "organizationId" | "envelopeId" | "ipAddress" | "userAgent">) => {
          const built = buildAuditEvent({ organizationId: orgId, envelopeId, ...event, metadata: { ...event.metadata, provider: DOCUSIGN } })
          if (!built.ok) throw new Error(`buildAuditEvent failed: ${built.error}`)
          await tx.esignAuditEvent.create({ data: built.record as never })
        }

        const people = envelope.signers as SignerNow[]
        let engaged = envelope.status === "in_progress"
        let bounced = false
        for (const [index, signer] of people.entries()) {
          if (signer.role !== "signer") continue
          const there = state.signers.find((recipient) => recipient.recipientId === recipientIdOf(index))
          if (!there) continue
          bounced ||= there.bounced
          if (signer.status !== "sent" && signer.status !== "viewed") continue
          if (there.status === "completed" || there.status === "signed") {
            const at = there.signedAt ?? now
            await tx.esignSigner.update({
              where: { id: signer.id },
              data: { status: "signed", signedAt: at, signatureMethod: "external", signaturePayload: { provider: DOCUSIGN }, ...(signer.viewedAt ? {} : { viewedAt: there.deliveredAt ?? at }) },
            })
            await audit({ signerId: signer.id, eventType: "signer_signed", actorType: "signer", actorId: signer.id, metadata: {}, at })
            engaged = changed = true
          } else if (there.status === "declined") {
            const at = there.declinedAt ?? now
            await tx.esignSigner.update({ where: { id: signer.id }, data: { status: "declined", declinedAt: at, declineReason: there.declinedReason?.slice(0, 1000) ?? null } })
            await audit({ signerId: signer.id, eventType: "signer_declined", actorType: "signer", actorId: signer.id, metadata: { reason: there.declinedReason ?? undefined }, at })
            refusedBy = signer.fullName
            changed = true
          } else if (there.status === "delivered" && signer.status === "sent") {
            const at = there.deliveredAt ?? now
            await tx.esignSigner.update({ where: { id: signer.id }, data: { status: "viewed", viewedAt: at } })
            await audit({ signerId: signer.id, eventType: "signer_viewed", actorType: "signer", actorId: signer.id, metadata: {}, at })
            engaged = changed = true
          }
        }

        const said = { externalStatus: state.status, externalError: bounced ? "address_bounced" : null }
        if (state.status === "completed") {
          await tx.esignEnvelope.update({ where: { id: envelopeId }, data: { ...said, externalClosedAt: now } })
          await completeContractEnvelope(tx, {
            envelope: { id: envelopeId, contractVersionId: envelope.contractVersionId, boundContentHash: envelope.boundContentHash },
            contract: { id: contractId, organizationId: orgId },
            fallbackBody: "",
            triggeredBySignerId: null,
            at: state.completedAt ?? now,
          })
          completed = changed = true
        } else if (state.status === "declined") {
          await tx.esignEnvelope.update({ where: { id: envelopeId }, data: { ...said, externalClosedAt: now, status: "declined" } })
          await audit({ signerId: null, eventType: "envelope_declined", actorType: "system", metadata: {}, at: now })
          refusedBy ??= people.find((person) => person.status === "declined")?.fullName ?? people[0]?.fullName ?? ""
          changed = true
        } else if (state.status === "voided") {
          // Theirs has one word for both: withdrawn in DocuSign itself, or out of time.
          const expired = Boolean(envelope.expiresAt && envelope.expiresAt.getTime() <= now.getTime()) || /expired/i.test(state.voidedReason ?? "")
          await tx.esignEnvelope.update({
            where: { id: envelopeId },
            data: { ...said, externalClosedAt: now, ...(expired ? { status: "expired" } : { status: "voided", voidedAt: now, voidedBy: "system", voidReason: "docusign_voided" }) },
          })
          await audit({ signerId: null, eventType: expired ? "envelope_expired" : "envelope_voided", actorType: "system", metadata: { reason: state.voidedReason ?? undefined }, at: now })
          changed = true
        } else {
          await tx.esignEnvelope.update({ where: { id: envelopeId }, data: { ...said, ...(engaged && envelope.status === "sent" ? { status: "in_progress" } : {}) } })
        }
      })
      break
    } catch (error) {
      // Another version of the contract took the number: the whole transaction again.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002" && attempt < 3) continue
      if (error instanceof SignConflictError) {
        // Signed there, and the contract cannot take it as it stands: said on the card, looked at again later.
        await prisma.esignEnvelope.updateMany({ where: { id: envelopeId, organizationId: orgId }, data: { externalStatus: state.status, externalError: "contract_not_signable" } })
        log("completed there, not taken here", envelopeId, error)
        return false
      }
      throw error
    }
  }

  if (completed) {
    await scheduleRenewalReminders(orgId, contractId)
    const [contract, envelope] = await Promise.all([
      prisma.contract.findFirst({ where: { id: contractId, organizationId: orgId }, select: { id: true, organizationId: true, title: true, contractNumber: true, createdBy: true } }),
      prisma.esignEnvelope.findFirst({ where: { id: envelopeId, organizationId: orgId }, select: { subject: true } }),
    ])
    if (contract) await announceCompleted(contract, envelope?.subject ?? contract.title, false)
  } else if (refusedBy !== null && state.status === "declined") {
    await announceDeclined(contractId, refusedBy)
  }
  return changed
}

/** The signed PDF with DocuSign's certificate, once: a file of the contract that cannot be deleted. */
export async function fetchSignedFile(orgId: string, envelopeId: string): Promise<boolean> {
  const row = await prisma.esignEnvelope.findFirst({
    where: { id: envelopeId, organizationId: orgId, provider: DOCUSIGN, status: "completed", externalFileId: null },
    select: { contractId: true, externalEnvelopeId: true, contract: { select: { contractNumber: true } } },
  })
  if (!row?.contractId || !row.externalEnvelopeId) return false
  const docuSign = await openDocuSign(orgId)
  if (!docuSign) return false
  await prisma.esignEnvelope.updateMany({ where: { id: envelopeId, organizationId: orgId }, data: { externalCheckedAt: new Date() } })
  const bytes = await docuSign.api.signedPdf(row.externalEnvelopeId)
  const directory = runtimePublicUploadDirectory("contracts")
  await mkdir(directory, { recursive: true })
  const fileName = `${crypto.randomBytes(16).toString("hex")}.pdf`
  const filePath = path.join(directory, fileName)
  await writeFile(filePath, sealTenantFile(orgId, bytes))
  try {
    const kept = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw`SELECT id FROM "esign_envelopes" WHERE id = ${envelopeId} FOR UPDATE`
      const still = await tx.esignEnvelope.findFirst({ where: { id: envelopeId, organizationId: orgId }, select: { externalFileId: true } })
      if (!still || still.externalFileId) return false
      const number = (row.contract?.contractNumber ?? "contract").replace(/[^\w.\-]/g, "_").slice(0, 50)
      const file = await tx.contractFile.create({
        data: { organizationId: orgId, contractId: row.contractId!, fileName, originalName: `${number}-DocuSign.pdf`, fileSize: bytes.byteLength, mimeType: "application/pdf", purpose: SIGNED_COPY_PURPOSE },
        select: { id: true },
      })
      await tx.esignEnvelope.update({ where: { id: envelopeId }, data: { externalFileId: file.id } })
      return true
    })
    if (!kept) await unlink(filePath).catch(() => {})
    return kept
  } catch (error) {
    await unlink(filePath).catch(() => {})
    throw error
  }
}

/** An envelope that is over here and not known to be over there. */
async function withdraw(orgId: string, envelope: { id: string; externalEnvelopeId: string | null }, now: Date): Promise<void> {
  const docuSign = await openDocuSign(orgId)
  if (!docuSign) throw new DocuSignError("bad_credentials", "DocuSign is not connected")
  let externalId = envelope.externalEnvelopeId
  let status = ""
  if (!externalId) {
    const found = await docuSign.api.findByTransaction(envelope.id)
    externalId = found?.envelopeId ?? null
    status = found?.status ?? ""
  }
  if (!externalId) {
    await prisma.esignEnvelope.updateMany({ where: { id: envelope.id, organizationId: orgId }, data: { externalClosedAt: now, externalCheckedAt: now } })
    return
  }
  try {
    await docuSign.api.voidEnvelope(externalId, "Withdrawn by the sender")
    status = "voided"
  } catch (error) {
    // «No» to a withdrawal is usually an envelope that has ended there: read what it is.
    if (!(error instanceof DocuSignError) || (error.code !== "refused" && error.code !== "not_found")) throw error
    status = error.code === "not_found" ? "deleted" : (await docuSign.api.readEnvelope(externalId)).status
    if (status === "sent" || status === "delivered") throw error
  }
  await prisma.esignEnvelope.updateMany({
    where: { id: envelope.id, organizationId: orgId },
    // Signed there after it was withdrawn here: the card says so, the contract is not touched.
    data: { externalEnvelopeId: externalId, externalStatus: status, externalClosedAt: now, externalCheckedAt: now, externalError: status === "completed" ? SIGNED_AFTER_WITHDRAWAL : null },
  })
}

export async function runDocuSign(now: Date): Promise<{ looked: number; withdrawn: number; files: number; failed: number }> {
  const result = { looked: 0, withdrawn: 0, files: 0, failed: 0 }
  const due = new Date(now.getTime() - LOOK_AGAIN_MS)
  const select = { id: true, organizationId: true, externalEnvelopeId: true } as const
  type Row = { id: string; organizationId: string; externalEnvelopeId: string | null }
  const notJustTried = { OR: [{ externalCheckedAt: null }, { externalCheckedAt: { lte: due } }] }
  const [toWithdraw, toLook, toFetch] = (await runWithRlsBypass(() =>
    Promise.all([
      prisma.esignEnvelope.findMany({
        where: {
          provider: DOCUSIGN,
          externalClosedAt: null,
          AND: [{ OR: [{ externalError: null }, { externalError: { not: WITHDRAW_FAILED } }, ...notJustTried.OR] }],
          OR: [
            { status: { in: ["voided", "expired", "declined"] }, externalEnvelopeId: { not: null } },
            { status: { in: ["created", "voided"] }, updatedAt: { lte: new Date(now.getTime() - ABANDONED_MS) }, createdAt: { gte: new Date(now.getTime() - TRANSACTION_MS) } },
          ],
        },
        orderBy: { updatedAt: "asc" },
        take: BATCH,
        select,
      }),
      prisma.esignEnvelope.findMany({ where: { provider: DOCUSIGN, externalClosedAt: null, status: { in: OPEN }, externalEnvelopeId: { not: null }, AND: [notJustTried] }, orderBy: { externalCheckedAt: "asc" }, take: BATCH, select }),
      prisma.esignEnvelope.findMany({ where: { provider: DOCUSIGN, status: "completed", externalFileId: null, externalEnvelopeId: { not: null }, AND: [notJustTried] }, orderBy: { externalCheckedAt: "asc" }, take: BATCH, select }),
    ]),
  )) as [Row[], Row[], Row[]]

  const each = async (rows: Row[], count: "looked" | "withdrawn" | "files", work: (row: Row) => Promise<unknown>) => {
    for (const row of rows) {
      try {
        await runWithTenant(row.organizationId, () => work(row))
        result[count]++
      } catch (error) {
        result.failed++
        log(count, row.id, error)
      }
    }
  }
  await each(toWithdraw, "withdrawn", (row) =>
    withdraw(row.organizationId, row, now).catch(async (error) => {
      await prisma.esignEnvelope.updateMany({ where: { id: row.id, organizationId: row.organizationId }, data: { externalError: WITHDRAW_FAILED, externalCheckedAt: now } })
      throw error
    }),
  )
  await each(toLook, "looked", (row) => syncDocuSignEnvelope(row.organizationId, row.id, now))
  await each(toFetch, "files", (row) => fetchSignedFile(row.organizationId, row.id))
  return result
}

/** Every minute, under its own lease; never throws — it runs after a scheduled route has answered. */
export async function docuSignTick(now: Date): Promise<void> {
  try {
    const waiting = await runWithRlsBypass(() => prisma.esignEnvelope.findFirst({ where: { provider: DOCUSIGN, OR: [{ externalClosedAt: null }, { status: "completed", externalFileId: null }] }, select: { id: true } }))
    if (!waiting) return
    const run = await withJobLease({ name: "docusign", ttlMs: 5 * 60_000 }, () => runDocuSign(now))
    if (run.status !== "skipped" && Object.values(run.value).some(Boolean)) console.info("[docusign] run", JSON.stringify(run.value))
  } catch (error) {
    console.error("[docusign] run failed", error instanceof Error ? error.name : typeof error)
  }
}

function log(what: string, envelopeId: string, error: unknown) {
  const why = error instanceof DocuSignError ? `${error.code} ${error.apiCode ?? ""} ${error.detail}` : error instanceof Error ? `${error.name} ${error.message}` : typeof error
  console.error(`[docusign] ${what}: ${envelopeId}`, why)
}
