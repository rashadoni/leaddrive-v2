/**
 * Sending an e-qaimə from an invoice (rules: draft.ts). The server never talks to the portal: it says what a draft holds, the
 * extension in the accountant's own Chrome writes it there, and only a reading of the portal makes it «sent» — a signature is
 * believed when the signed invoice is seen, whoever signed it and wherever. Runs inside the tenant scope of the route.
 */
import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { eQaimeGroup } from "@/lib/finance/e-qaime-board"
import { invoiceInBooks, invoicesInBooks } from "@/lib/invoices/books-link"
import { featureFlagsToArray } from "@/lib/modules"
import { decimalToNumber } from "@/lib/prisma-decimal"
import {
  E_QAIME_SEND_FEATURE, SENDABLE_STATUSES, SEND_MAX, codeKey, isTaxCode, maySend, portalDraft, portalLines, sendGaps, sendStage,
  type Own, type PortalLine, type SendGap, type SendInvoice, type SendStage,
} from "./draft"

/** How far back «Göndəriləcək» looks: an older sale without an e-qaimə is a matter for the accountant, not for a list. */
export const SEND_LIST_DAYS = 60
const LIST_MAX = 300
/** A sale written on the portal by hand: the same buyer and sum, so many days apart. */
const BY_HAND_DAYS = 31
const DAY_MS = 86_400_000

export class SendRefusal extends Error {
  constructor(readonly code: string, readonly status = 409, readonly details: Record<string, unknown> = {}) { super(code) }
}

export interface CodeHint { code: string; name: string }
export interface SendRow {
  id: string
  number: string
  day: string
  customer: { id: string | null; name: string; voen: string | null }
  what: string
  net: number
  vat: number
  total: number
  gaps: SendGap[]
  stage: SendStage
  serial: string | null
  /** The e-qaimə as the portal shows it, once it was read. */
  eQaimeId: string | null
  /** The number of its last e-qaimə, also of one the customer has refused. */
  lastSerial: string | null
  /** The invoice was corrected after its draft was written: signing it would send the old one. */
  changed: boolean
  /** The portal's own words. */
  refusal: string | null
  inBooks: boolean
}
export interface SendCard extends SendRow { lines: PortalLine[]; hints: Record<string, CodeHint[]> }

type Orgs = { name: string; settings: unknown; features: unknown }
async function organization(orgId: string): Promise<{ own: Own; on: boolean }> {
  const org = (await prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true, features: true } })) as Orgs | null
  const invoice = ((org?.settings ?? {}) as { invoice?: Record<string, unknown> }).invoice ?? {}
  const word = (value: unknown) => (typeof value === "string" ? value.trim() : "")
  return { own: { name: word(invoice.companyName) || (org?.name ?? ""), voen: word(invoice.companyVoen) }, on: featureFlagsToArray(org?.features as never).includes(E_QAIME_SEND_FEATURE) }
}
/** The switch of the tenant card, asked by every route here. */
export async function sendOwner(orgId: string): Promise<Own> {
  const { own, on } = await organization(orgId)
  if (!on) throw new SendRefusal("SEND_OFF", 404)
  return own
}

const INVOICE = {
  id: true, invoiceNumber: true, status: true, currency: true, issueDate: true, voen: true, recipientName: true, includeVat: true, taxRate: true, subtotal: true, discountAmount: true, taxAmount: true, totalAmount: true,
  company: { select: { id: true, name: true, voen: true } }, contact: { select: { fullName: true } },
  items: { select: { id: true, name: true, quantity: true, total: true, productId: true }, orderBy: { sortOrder: "asc" } },
} satisfies Prisma.InvoiceSelect
type Read = Prisma.InvoiceGetPayload<{ select: typeof INVOICE }>
const num = (value: unknown) => decimalToNumber(value as Prisma.Decimal)

async function codesFor(orgId: string, rows: readonly Read[]): Promise<{ products: Map<string, { vatCode: string | null; unit: string | null }>; named: Map<string, string> }> {
  const items = rows.flatMap((row) => row.items)
  const productIds = [...new Set(items.flatMap((item) => item.productId ?? []))]
  const keys = [...new Set(items.map((item) => codeKey(item.name)))]
  const [products, named] = await Promise.all([
    (productIds.length ? prisma.product.findMany({ where: { organizationId: orgId, id: { in: productIds } }, select: { id: true, vatCode: true, unit: true } }) : []) as Promise<{ id: string; vatCode: string | null; unit: string | null }[]>,
    (keys.length ? prisma.eQaimeCode.findMany({ where: { organizationId: orgId, nameKey: { in: keys } }, select: { nameKey: true, code: true } }) : []) as Promise<{ nameKey: string; code: string }[]>,
  ])
  return { products: new Map(products.map((row) => [row.id, row])), named: new Map(named.map((row) => [row.nameKey, row.code])) }
}

function asInvoice(row: Read, codes: Awaited<ReturnType<typeof codesFor>>): SendInvoice {
  return {
    id: row.id, number: row.invoiceNumber, status: row.status, currency: row.currency, day: row.issueDate.toISOString().slice(0, 10),
    customer: { id: row.company?.id ?? null, name: row.company?.name ?? row.recipientName?.trim() ?? row.contact?.fullName ?? "", voen: row.company?.voen?.trim() || row.voen?.trim() || null },
    includeVat: row.includeVat, taxRate: row.taxRate, subtotal: num(row.subtotal), discount: num(row.discountAmount), vat: num(row.taxAmount), total: num(row.totalAmount),
    lines: row.items.map((item) => {
      const product = item.productId ? codes.products.get(item.productId) : undefined
      const own = product?.vatCode?.trim() ?? ""
      // What a person named for exactly these words comes before the catalogue.
      return { id: item.id, name: item.name, quantity: item.quantity, total: num(item.total), unit: product?.unit ?? null, code: codes.named.get(codeKey(item.name)) ?? (isTaxCode(own) ? own : null) }
    }),
  }
}

type Send = { id: string; invoiceId: string; state: string; serialNumber: string | null; refusal: string | null; total: Prisma.Decimal }
/** The last word on each invoice: its newest row here, and the signed e-qaimə as the portal showed it. */
async function standing(orgId: string, ids: readonly string[]): Promise<Map<string, { send: Send; stage: SendStage; eQaimeId: string | null }>> {
  if (!ids.length) return new Map()
  const sends = (await prisma.eQaimeSend.findMany({ where: { organizationId: orgId, invoiceId: { in: [...ids] } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { id: true, invoiceId: true, state: true, serialNumber: true, refusal: true, total: true } })) as Send[]
  const newest = new Map<string, Send>()
  for (const send of sends) if (!newest.has(send.invoiceId)) newest.set(send.invoiceId, send)
  const serials = [...newest.values()].flatMap((send) => (send.state === "sent" && send.serialNumber ? [send.serialNumber] : []))
  const seen = serials.length ? (await prisma.eQaimeInvoice.findMany({ where: { organizationId: orgId, direction: "outbox", serialNumber: { in: serials } }, select: { id: true, serialNumber: true, status: true, kind: true } })) as { id: string; serialNumber: string; status: string; kind: string | null }[] : []
  const bySerial = new Map(seen.map((row) => [row.serialNumber, row]))
  return new Map([...newest].map(([invoiceId, send]) => {
    const signed = send.serialNumber && send.state === "sent" ? bySerial.get(send.serialNumber) : undefined
    const group = signed ? eQaimeGroup({ direction: "outbox", kind: signed.kind, status: signed.status, written: false }) as "sent" | "agreed" | "refused" | "off" : null
    return [invoiceId, { send, stage: sendStage(send, group), eQaimeId: signed?.id ?? null }]
  }))
}

function rowOf(invoice: SendInvoice, own: Own, stand: { send: Send; stage: SendStage; eQaimeId: string | null } | undefined, inBooks: boolean): SendRow {
  return {
    id: invoice.id, number: invoice.number, day: invoice.day, customer: invoice.customer, what: invoice.lines[0]?.name ?? "", net: Math.round((invoice.subtotal - invoice.discount) * 100) / 100, vat: invoice.vat, total: invoice.total,
    gaps: sendGaps(invoice, own), stage: stand?.stage ?? "none", serial: stand && stand.send.state !== "dropped" && stand.send.state !== "refused" ? stand.send.serialNumber : null, eQaimeId: stand?.eQaimeId ?? null,
    lastSerial: stand?.send.serialNumber ?? null, changed: stand?.stage === "loaded" && Math.abs(num(stand.send.total) - invoice.total) >= 0.005,
    refusal: stand?.stage === "refused" ? stand.send.refusal : null, inBooks,
  }
}

async function readInvoices(orgId: string, where: Prisma.InvoiceWhereInput, take: number): Promise<{ rows: Read[]; codes: Awaited<ReturnType<typeof codesFor>> }> {
  const rows = (await prisma.invoice.findMany({ where: { organizationId: orgId, ...where }, orderBy: [{ issueDate: "desc" }, { invoiceNumber: "desc" }], take, select: INVOICE })) as Read[]
  return { rows, codes: await codesFor(orgId, rows) }
}

/** «Göndəriləcək»: sales of the last sixty days without an e-qaimə, neither sent from here nor written on the portal by hand. Those kept in
 * «Mühasibat» are only counted (`booked`): their e-qaimə goes from there, and an empty list must not say they have one. */
export async function listToSend(orgId: string, now = new Date()): Promise<{ own: Own; rows: SendRow[]; more: boolean; booked: number }> {
  const own = await sendOwner(orgId)
  const since = new Date(now.getTime() - SEND_LIST_DAYS * DAY_MS)
  const { rows, codes } = await readInvoices(orgId, { status: { in: [...SENDABLE_STATUSES] }, currency: "AZN", issueDate: { gte: since } }, LIST_MAX + 1)
  const ids = rows.map((row) => row.id)
  const [stands, books, byHand] = await Promise.all([
    standing(orgId, ids), invoicesInBooks(orgId, ids),
    prisma.eQaimeInvoice.findMany({ where: { organizationId: orgId, direction: "outbox", issuedAt: { gte: new Date(since.getTime() - BY_HAND_DAYS * DAY_MS) } }, select: { serialNumber: true, status: true, kind: true, counterpartyVoen: true, totalAmount: true, issuedAt: true } }) as Promise<{ serialNumber: string; status: string; kind: string | null; counterpartyVoen: string | null; totalAmount: Prisma.Decimal; issuedAt: Date }[]>,
  ])
  // Each e-qaimə answers for one invoice: two sales of the same sum to one buyer are two.
  const ours = new Set([...stands.values()].flatMap(({ send }) => (send.state === "sent" ? send.serialNumber ?? [] : [])))
  const free = byHand.filter((row) => !ours.has(row.serialNumber) && ["sent", "agreed"].includes(eQaimeGroup({ direction: "outbox", kind: row.kind, status: row.status, written: false })))
  const out: SendRow[] = []
  for (const read of rows.slice(0, LIST_MAX)) {
    const invoice = asInvoice(read, codes)
    const stand = stands.get(invoice.id)
    if (books.has(invoice.id) || stand?.stage === "waits" || stand?.stage === "agreed") continue
    if (!stand) {
      const at = free.findIndex((row) => row.counterpartyVoen === invoice.customer.voen && Math.abs(num(row.totalAmount) - invoice.total) < 0.015 && Math.abs(row.issuedAt.getTime() - read.issueDate.getTime()) <= BY_HAND_DAYS * DAY_MS)
      if (at >= 0) { free.splice(at, 1); continue }
    }
    out.push(rowOf(invoice, own, stand, false))
  }
  return { own, rows: out, more: rows.length > LIST_MAX, booked: books.size }
}

/** The invoices picked, with what their e-qaimə will say and which codes were used for the like. */
export async function loadToSend(orgId: string, ids: readonly string[]): Promise<{ own: Own; rows: SendCard[] }> {
  const own = await sendOwner(orgId)
  const { rows, codes } = await readInvoices(orgId, { id: { in: [...new Set(ids)].slice(0, SEND_MAX) } }, SEND_MAX)
  if (!rows.length) throw new SendRefusal("INVOICE_NOT_FOUND", 404)
  const [stands, books] = await Promise.all([standing(orgId, rows.map((row) => row.id)), invoicesInBooks(orgId, rows.map((row) => row.id))])
  const cards = rows.map((read) => {
    const invoice = asInvoice(read, codes)
    return { ...rowOf(invoice, own, stands.get(invoice.id), books.has(invoice.id)), lines: portalLines(invoice), hints: {} as Record<string, CodeHint[]> }
  })
  const asked = cards.flatMap((card) => card.gaps.flatMap((gap) => (gap.kind === "code" ? [{ card, gap }] : [])))
  if (asked.length) {
    const past = await pastCodes(orgId)
    for (const { card, gap } of asked) card.hints[gap.line] = likeCodes(past, gap.name)
  }
  // In the order they were picked.
  const place = new Map(ids.map((id, index) => [id, index]))
  return { own, rows: cards.sort((a, b) => (place.get(a.id) ?? 0) - (place.get(b.id) ?? 0)) }
}

/** What the company's own e-qaimə were written with, the sales first: the accountant's earlier choice is the best hint there is. */
async function pastCodes(orgId: string): Promise<{ name: string; code: string }[]> {
  const rows = (await prisma.eQaimeInvoice.findMany({ where: { organizationId: orgId }, orderBy: [{ direction: "desc" }, { issuedAt: "desc" }], take: 300, select: { items: true } })) as { items: unknown }[]
  const out = new Map<string, { name: string; code: string }>()
  for (const line of rows.flatMap((row) => (Array.isArray(row.items) ? (row.items as Record<string, unknown>[]) : []))) {
    const [name, code] = [String(line.name ?? "").trim(), String(line.code ?? "").trim()]
    if (name && isTaxCode(code) && !out.has(`${code}:${codeKey(name)}`)) out.set(`${code}:${codeKey(name)}`, { name, code })
  }
  return [...out.values()]
}
const wordsOf = (name: string) => new Set(codeKey(name).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 3).map((word) => word.slice(0, 5)))
function likeCodes(past: readonly { name: string; code: string }[], name: string): CodeHint[] {
  const mine = wordsOf(name)
  const best = new Map<string, CodeHint & { score: number }>()
  for (const one of past) {
    const score = [...wordsOf(one.name)].filter((word) => mine.has(word)).length
    if (score > (best.get(one.code)?.score ?? 0)) best.set(one.code, { ...one, score })
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, 4).map(({ code, name: was }) => ({ code, name: was }))
}

export async function nameCode(orgId: string, userId: string, said: { name: string; code: string; codeName?: string | null }): Promise<void> {
  await sendOwner(orgId)
  const nameKey = codeKey(said.name)
  const data = { code: said.code, codeName: said.codeName?.trim().slice(0, 500) || null, setBy: userId || null, updatedAt: new Date() }
  await prisma.eQaimeCode.upsert({ where: { organizationId_nameKey: { organizationId: orgId, nameKey } }, create: { organizationId: orgId, nameKey, ...data }, update: data })
}

/** A person asked for these to be put on the portal. Nothing is there yet: the extension takes them when the company has signed in. */
export async function askToLoad(orgId: string, userId: string, ids: readonly string[]): Promise<void> {
  const { own, rows } = await loadToSend(orgId, ids)
  if (rows.length !== new Set(ids).size) throw new SendRefusal("INVOICE_NOT_FOUND", 404)
  const stuck = rows.filter((row) => row.gaps.length)
  if (stuck.length) throw new SendRefusal("NOT_READY", 409, { invoices: stuck.map((row) => row.id) })
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    // Every press waits here for the one before it.
    await tx.$queryRaw`SELECT "id" FROM "organizations" WHERE "id" = ${orgId} FOR NO KEY UPDATE`
    for (const row of rows) {
      if (await invoiceInBooks(orgId, row.id, tx)) throw new SendRefusal("INVOICE_IN_BOOKS", 409, { invoices: [row.id] })
      const alive = await tx.eQaimeSend.findFirst({ where: { organizationId: orgId, invoiceId: row.id, closedAt: null } })
      // Asked already and not signed: it goes on from where it stands.
      if (alive && alive.state !== "sent") continue
      if (alive && !(maySend(row.stage) && alive.serialNumber === row.lastSerial)) throw new SendRefusal("ALREADY_SENT", 409, { invoices: [row.id] })
      if (alive) await tx.eQaimeSend.update({ where: { id: alive.id }, data: { closedAt: new Date() } })
      await tx.eQaimeSend.create({ data: { organizationId: orgId, invoiceId: row.id, ownVoen: own.voen, total: row.total, createdBy: userId || null } })
    }
  })
}

export interface PortalJob { id: string; invoice: string; customer: string; total: number; state: string; serial: string | null; portalId: string | null; draft: Record<string, unknown> }
/** For the extension: whose cabinet is needed and what is to be written there or waits for the signature. */
export async function portalQueue(orgId: string): Promise<{ own: Own; jobs: PortalJob[] }> {
  const own = await sendOwner(orgId)
  const alive = (await prisma.eQaimeSend.findMany({ where: { organizationId: orgId, closedAt: null, state: { in: ["ready", "loading", "loaded"] } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: SEND_MAX })) as { id: string; invoiceId: string; state: string; serialNumber: string | null; portalId: string | null }[]
  const { rows, codes } = await readInvoices(orgId, { id: { in: alive.map((row) => row.invoiceId) } }, SEND_MAX)
  const byId = new Map(rows.map((row) => [row.id, asInvoice(row, codes)]))
  return {
    own,
    jobs: alive.flatMap((send) => {
      const invoice = byId.get(send.invoiceId)
      // Changed since it was asked for: the person is shown what is missing instead of the portal.
      if (!invoice || (send.state !== "loaded" && sendGaps(invoice, own).length)) return []
      return [{ id: send.id, invoice: invoice.number, customer: invoice.customer.name, total: invoice.total, state: send.state, serial: send.serialNumber, portalId: send.portalId, draft: send.state === "loaded" ? {} : portalDraft(invoice) }]
    }),
  }
}

export type PortalWord = { step: "number"; serial: string } | { step: "loaded"; portalId: string } | { step: "refused"; reason: string }
/** What the portal answered to one of them. Each step is taken once; one told again changes nothing. */
export async function portalSaid(orgId: string, id: string, word: PortalWord): Promise<{ serial: string | null }> {
  await sendOwner(orgId)
  const now = new Date()
  const alive = { id, organizationId: orgId, closedAt: null }
  if (word.step === "number") {
    // The number is kept before the draft is written: after a break the same one is used again, not a second.
    await prisma.eQaimeSend.updateMany({ where: { ...alive, state: "ready" }, data: { state: "loading", serialNumber: word.serial } })
  } else if (word.step === "loaded") await prisma.eQaimeSend.updateMany({ where: { ...alive, state: "loading" }, data: { state: "loaded", portalId: word.portalId, loadedAt: now } })
  else await prisma.eQaimeSend.updateMany({ where: { ...alive, state: { in: ["ready", "loading"] } }, data: { state: "refused", refusal: word.reason.slice(0, 1000), closedAt: now } })
  const row = (await prisma.eQaimeSend.findFirst({ where: { id, organizationId: orgId }, select: { serialNumber: true } })) as { serialNumber: string | null } | null
  if (!row) throw new SendRefusal("SEND_NOT_FOUND", 404)
  return { serial: row.serialNumber }
}

/** «Göndərmə»: asked for by mistake. What stands on the portal as a draft is deleted there by a person. */
export async function dropSend(orgId: string, userId: string, invoiceId: string): Promise<{ draftLeft: boolean }> {
  await sendOwner(orgId)
  const alive = (await prisma.eQaimeSend.findFirst({ where: { organizationId: orgId, invoiceId, closedAt: null } })) as { id: string; state: string; serialNumber: string | null } | null
  if (!alive) return { draftLeft: false }
  const { count } = await prisma.eQaimeSend.updateMany({ where: { id: alive.id, organizationId: orgId, closedAt: null, state: { not: "sent" } }, data: { state: "dropped", closedAt: new Date() } })
  if (!count) throw new SendRefusal("ALREADY_SENT")
  await logAudit(orgId, "delete", "e_qaime_send", invoiceId, alive.serialNumber ?? "", { userId })
  return { draftLeft: alive.state === "loaded" || alive.state === "loading" }
}

/** Called by the import: an outgoing invoice with the number of ours stands on the portal, so it was signed. */
export async function signedOnPortal(orgId: string, serials: readonly string[]): Promise<void> {
  if (!serials.length) return
  const where = { organizationId: orgId, serialNumber: { in: [...serials] }, state: { in: ["loading", "loaded", "dropped"] } }
  const rows = (await prisma.eQaimeSend.findMany({ where, select: { id: true, invoiceId: true, serialNumber: true } })) as { id: string; invoiceId: string; serialNumber: string }[]
  for (const row of rows) {
    // Dropped here and signed there all the same: the portal is right. A newer one of the same invoice keeps its own place.
    const newer = await prisma.eQaimeSend.count({ where: { organizationId: orgId, invoiceId: row.invoiceId, closedAt: null, id: { not: row.id } } })
    await prisma.eQaimeSend.update({ where: { id: row.id }, data: { state: "sent", sentAt: new Date(), ...(newer ? {} : { closedAt: null }) } })
    await logAudit(orgId, "update", "invoice", row.invoiceId, row.serialNumber, { newValue: { eQaime: row.serialNumber } })
  }
}
