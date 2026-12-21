/**
 * «История» of a contract in words (owner 2026-12-02, mock «Договор после подписи», «Давай»).
 *
 * The contract's audit log is written by a dozen routes in a dozen shapes («update» with whatever
 * they changed), so a history read from it would be a list of field names. The history here is built
 * from the facts themselves — when the contract was made, who approved it, who signed what, which
 * documents, invoices and payments it has, files, deadlines marked, letters sent, how it ended — and each event
 * is said in words by the card (`contractTimeline` messages). Invoices and payments only for someone
 * who may read invoices.
 */
import { prisma } from "@/lib/prisma"
import { paperSignerUserId } from "@/lib/clm/paper-signature"
import { letterNumber } from "@/lib/clm/contract-letters"

export type TimelineEvent =
  | { kind: "created"; who: string | null }
  | { kind: "approved" | "returned"; who: string | null; stage: string }
  | { kind: "sent_for_signature"; subject: string; document: DocumentRef | null }
  | { kind: "signed_by" | "declined_by"; who: string; document: DocumentRef | null }
  | { kind: "signed_all"; document: DocumentRef | null }
  | { kind: "signed_on_paper"; who: string | null }
  | { kind: "document_created" | "document_signed"; document: DocumentRef }
  | { kind: "document_signed_on_paper"; document: DocumentRef; who: string | null }
  | { kind: "protocol_from_amendment"; document: DocumentRef; amendment: number }
  | { kind: "invoice_issued"; number: string; amount: string; currency: string }
  | { kind: "invoice_paid"; number: string; amount: string; currency: string }
  | { kind: "file_added"; name: string; purpose: string; who: string | null }
  | { kind: "deadline_done" | "deadline_event"; label: string; who: string | null; next: string | null }
  | { kind: "terminated" | "cancelled"; who: string | null }
  | { kind: "auto_renewed"; until: string | null }
  | { kind: "renewal_created"; number: string | null }
  | { kind: "letter_sent"; letter: string; number: string; via: string; to: string | null; emailFailed: boolean; who: string | null }

export interface DocumentRef {
  kind: string
  number: number
}

export type DatedEvent = TimelineEvent & { at: string }

export const TIMELINE_LIMIT = 60

const money = (value: unknown) => {
  const n = Number(value)
  return Number.isFinite(n) ? n.toFixed(2) : "0.00"
}
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)

function journalValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

/** The contract's events, the latest first. Run inside the organization's RLS context. */
export async function contractTimeline(orgId: string, contractId: string, options: { invoices: boolean }): Promise<DatedEvent[]> {
  const contract = await prisma.contract.findFirst({
    where: { id: contractId, organizationId: orgId },
    select: {
      createdAt: true, createdBy: true, status: true, signedAt: true, signedBy: true,
      closedAt: true, closedBy: true, autoRenewedAt: true, endDate: true, contractNumber: true,
    },
  })
  if (!contract) return []

  const [stages, envelopes, documents, files, renewals, journal, invoices, letters] = await Promise.all([
    prisma.contractApprovalStage.findMany({
      where: { organizationId: orgId, contractId, decidedAt: { not: null }, status: { in: ["approved", "rejected"] } },
      select: { label: true, status: true, decidedAt: true, decidedBy: true },
    }),
    prisma.esignEnvelope.findMany({
      where: { organizationId: orgId, contractId },
      select: {
        subject: true, sentAt: true, completedAt: true, documentId: true,
        signers: { select: { fullName: true, signedAt: true, declinedAt: true } },
      },
    }),
    prisma.contractDocument.findMany({
      where: { organizationId: orgId, contractId, status: { not: "cancelled" } },
      select: { id: true, kind: true, number: true, createdAt: true, signedAt: true, signedBy: true, amendment: { select: { number: true } } },
    }),
    prisma.contractFile.findMany({
      where: { organizationId: orgId, contractId },
      select: { id: true, originalName: true, purpose: true, createdAt: true, uploadedBy: true },
    }),
    prisma.contract.findMany({
      where: { organizationId: orgId, renewalSourceContractId: contractId },
      select: { contractNumber: true, createdAt: true },
    }),
    prisma.auditLog.findMany({
      where: { organizationId: orgId, entityType: "contract", entityId: contractId },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { newValue: true, userId: true, createdAt: true },
    }),
    options.invoices
      ? prisma.invoice.findMany({
          where: { organizationId: orgId, contractId, status: { notIn: ["draft", "cancelled"] } },
          select: {
            invoiceNumber: true, totalAmount: true, currency: true, issueDate: true,
            payments: { select: { amount: true, currency: true, paymentDate: true } },
          },
        })
      : Promise.resolve([]),
    prisma.contractLetter.findMany({
      where: { organizationId: orgId, contractId },
      select: { kind: true, number: true, via: true, sentTo: true, emailStatus: true, sentAt: true, sentBy: true, fileId: true },
    }),
  ])

  const docRef = new Map<string, DocumentRef>(documents.map((d: { id: string; kind: string; number: number }) => [d.id, { kind: d.kind, number: d.number }]))
  const journalDeadlines = journal
    .map((row: { newValue: unknown; userId: string | null; createdAt: Date }) => ({ value: journalValue(row.newValue), userId: row.userId, at: row.createdAt }))
    .filter((row: { value: Record<string, unknown> | null }) => row.value && typeof row.value.deadline === "string" && (row.value.step === "done" || row.value.step === "event"))

  const paperSigner = paperSignerUserId(contract.signedBy)
  const userIds = new Set<string>()
  const add = (id: string | null | undefined) => { if (id) userIds.add(id) }
  add(contract.createdBy)
  add(contract.closedBy)
  add(paperSigner)
  for (const s of stages) add(s.decidedBy)
  for (const f of files) add(f.uploadedBy)
  for (const d of documents) add(paperSignerUserId(d.signedBy))
  for (const j of journalDeadlines) add(j.userId)
  for (const l of letters) add(l.sentBy)
  const users: Array<{ id: string; name: string | null; email: string }> = userIds.size > 0
    ? await prisma.user.findMany({ where: { organizationId: orgId, id: { in: [...userIds] } }, select: { id: true, name: true, email: true } })
    : []
  const nameOf = (id: string | null | undefined) => {
    if (!id) return null
    const user = users.find((u) => u.id === id)
    return user ? user.name || user.email : null
  }

  const events: DatedEvent[] = []
  const push = (at: Date | null | undefined, event: TimelineEvent) => { if (at) events.push({ ...event, at: at.toISOString() } as DatedEvent) }

  push(contract.createdAt, { kind: "created", who: nameOf(contract.createdBy) })
  for (const s of stages) push(s.decidedAt, { kind: s.status === "approved" ? "approved" : "returned", who: nameOf(s.decidedBy), stage: s.label })
  for (const e of envelopes) {
    const document = e.documentId ? docRef.get(e.documentId) ?? null : null
    push(e.sentAt, { kind: "sent_for_signature", subject: e.subject, document })
    for (const signer of e.signers) {
      push(signer.signedAt, { kind: "signed_by", who: signer.fullName, document })
      push(signer.declinedAt, { kind: "declined_by", who: signer.fullName, document })
    }
    push(e.completedAt, { kind: "signed_all", document })
  }
  if (paperSigner) push(contract.signedAt, { kind: "signed_on_paper", who: nameOf(paperSigner) })
  for (const d of documents) {
    const document = { kind: d.kind, number: d.number }
    // A protocol a signed amendment made: it was neither drafted nor signed on its own.
    if (d.amendment) {
      push(d.createdAt, { kind: "protocol_from_amendment", document, amendment: d.amendment.number })
      continue
    }
    push(d.createdAt, { kind: "document_created", document })
    // signed by e-signature: «signed_all» of its envelope says it; signed on paper — here
    const viaEnvelope = envelopes.some((e: { documentId: string | null; completedAt: Date | null }) => e.documentId === d.id && e.completedAt)
    const onPaper = paperSignerUserId(d.signedBy)
    if (onPaper) push(d.signedAt, { kind: "document_signed_on_paper", document, who: nameOf(onPaper) })
    else if (!viaEnvelope) push(d.signedAt, { kind: "document_signed", document })
  }
  for (const invoice of invoices) {
    push(invoice.issueDate, { kind: "invoice_issued", number: invoice.invoiceNumber, amount: money(invoice.totalAmount), currency: invoice.currency })
    for (const payment of invoice.payments) {
      push(payment.paymentDate, { kind: "invoice_paid", number: invoice.invoiceNumber, amount: money(payment.amount), currency: payment.currency })
    }
  }
  // A letter's PDF is said by the letter, not again as a file.
  const letterFiles = new Set(letters.map((l: { fileId: string | null }) => l.fileId).filter(Boolean))
  for (const f of files) {
    if (letterFiles.has(f.id)) continue
    push(f.createdAt, { kind: "file_added", name: f.originalName, purpose: f.purpose, who: nameOf(f.uploadedBy) })
  }
  for (const l of letters) {
    push(l.sentAt, {
      kind: "letter_sent",
      letter: l.kind,
      number: letterNumber(contract.contractNumber, l.number),
      via: l.via,
      to: l.sentTo,
      emailFailed: l.emailStatus === "failed",
      who: nameOf(l.sentBy),
    })
  }
  for (const j of journalDeadlines) {
    const value = j.value!
    push(j.at, {
      kind: value.step === "event" ? "deadline_event" : "deadline_done",
      label: String(value.deadline),
      who: nameOf(j.userId),
      next: typeof value.next === "string" ? value.next : typeof value.due === "string" ? value.due : null,
    })
  }
  if (contract.closedAt && (contract.status === "terminated" || contract.status === "cancelled")) {
    push(contract.closedAt, { kind: contract.status, who: nameOf(contract.closedBy) })
  }
  push(contract.autoRenewedAt, { kind: "auto_renewed", until: iso(contract.endDate) })
  for (const r of renewals) push(r.createdAt, { kind: "renewal_created", number: r.contractNumber })

  return events.sort((a, b) => timelineSortKey(b).localeCompare(timelineSortKey(a))).slice(0, TIMELINE_LIMIT)
}

/** Facts known only by their day — the day on paper, an invoice's date, a payment's date — stored at 00:00 UTC. */
const DAY_ONLY_KINDS = new Set(["signed_on_paper", "document_signed_on_paper", "invoice_issued", "invoice_paid"])

/**
 * Where an event stands in the history (newest first). A fact known only by its day stands at the end of that day:
 * at 00:00 a contract created and signed on paper the same afternoon read as signed before it was created (audit
 * 2026-12-03). The date shown is still the event's own.
 */
export function timelineSortKey(event: { kind: string; at: string }): string {
  return DAY_ONLY_KINDS.has(event.kind) && event.at.endsWith("T00:00:00.000Z") ? `${event.at.slice(0, 10)}T23:59:59.999Z` : event.at
}
