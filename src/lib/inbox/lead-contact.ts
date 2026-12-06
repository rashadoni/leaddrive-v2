/**
 * The person behind a conversation's lead is in «Контакты» too.
 *
 * Owner, 2026-12-07 (Fanumsec): «созданный лид в омни канале не попадает в контакты». The handoff
 * («Назначить лида продавцу») wrote a lead and nothing else; the person appeared in the contact base
 * only when a seller later turned the lead into a deal, so until then a manager looking for the
 * customer in «Контакты» — or adding him to his company by hand — found nobody.
 *
 * One person, one card:
 *  - the conversation already belongs to a customer (WhatsApp knows its sender by phone; an Instagram
 *    or Messenger conversation was tied by a manager) — that customer is the lead's contact, nothing
 *    is written;
 *  - a contact of this organization already holds the lead's phone or e-mail — he is in the base,
 *    nothing is written and nothing is merged: whose conversation this is stays the manager's call
 *    («Bu eyni müştəridir», lib/inbox/contact-link);
 *  - otherwise the contact is created by the same command as the contact form (plan limit, field
 *    permissions, effects after the commit). Its phone is written the way the contact base writes
 *    one — «+994501234567», whatever spacing the manager typed — which is the spelling the WhatsApp
 *    webhook, the inbox list and the lead's own conversion look a customer up by, so turning the lead
 *    into a deal finds this card instead of making a second one (`leadPhoneSpellings`).
 *
 * A reached contact limit does not cost the lead: the lead is written, the contact is not, and the
 * screen says so.
 */

import type { Prisma } from "@prisma/client"
import { phoneKey } from "@/lib/inbox/contact-link"
import { isContactLinkablePlatform } from "@/lib/inbox/contact-link-platforms"
import { createContactCommand } from "@/lib/crm-commands/contact/contact"
import { CrmCommandError } from "@/lib/crm-commands/errors"
import type { CrmCommandActorContext } from "@/lib/crm-commands/actor-context"
import type { CrmCommandPostCommitEffect } from "@/lib/crm-commands/execution-context"

export type LeadContactState =
  /** The conversation already belonged to this customer. */
  | "linked"
  /** Somebody in the base already holds the lead's phone or e-mail. */
  | "existing"
  /** A new card, made from the lead. */
  | "created"
  /** The organization's contact limit is reached: the lead exists, the card does not. */
  | "limit"

export type LeadContact = {
  state: LeadContactState
  contact: { id: string; fullName: string } | null
}

type LeadPerson = {
  contactName: string
  email: string | null
  phone: string | null
  phoneWhatsApp: string | null
  companyName: string | null
  source: string | null
  brand: string | null
}

type ConversationRef = {
  platform: string
  contactId: string | null
  messages: ReadonlyArray<{ contactId?: string | null }>
}

const CARD = { id: true, fullName: true } as const

/** A phone as the contact base stores it: «+» and digits, country code included. */
export function contactPhoneOf(value: string | null | undefined): string | null {
  const written = value?.trim()
  if (!written) return null
  const key = phoneKey(written)
  return key ? `+${key}` : written
}

/**
 * Every spelling under which a contact may hold a lead's phone: as the lead has it, and the one
 * number it means with and without the plus. What «is this person already a contact?» compares
 * against — here and when the lead becomes a deal.
 */
export function leadPhoneSpellings(value: string | null | undefined): string[] {
  const written = value?.trim()
  if (!written) return []
  const key = phoneKey(written)
  return [...new Set([written, ...(key ? [key, `+${key}`] : [])])]
}

/** The customer the conversation itself names, if he is this organization's. */
async function conversationCustomer(
  tx: Prisma.TransactionClient,
  organizationId: string,
  conversation: ConversationRef,
): Promise<{ id: string; fullName: string } | null> {
  // An Instagram or Messenger conversation says whose it is on its own row and nowhere else; the
  // other channels stamp the customer on each message.
  const id = conversation.contactId
    ?? (isContactLinkablePlatform(conversation.platform)
      ? null
      : conversation.messages.find((message) => message.contactId)?.contactId ?? null)
  if (!id) return null
  return tx.contact.findFirst({ where: { id, organizationId }, select: CARD })
}

/** Contacts of the organization that already hold one of the lead's numbers or its e-mail. */
async function contactsHolding(
  tx: Prisma.TransactionClient,
  organizationId: string,
  lead: LeadPerson,
): Promise<Array<{ id: string; fullName: string }>> {
  const written = [lead.phone, lead.phoneWhatsApp]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value))
  const keys = [...new Set(written.map(phoneKey).filter((key): key is string => Boolean(key)))]
  const email = lead.email?.trim().toLowerCase() || null
  if (written.length === 0 && !email) return []

  // The net is cast in the database on digits alone: the base holds numbers as people typed them
  // («+994 55 111 22 33», «(055) 111-22-33»), and a search by the stored string misses those.
  const tails = keys.map((key) => key.slice(-9))
  const found = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT c.id
    FROM contacts c
    WHERE c."organizationId" = ${organizationId}
      AND (
        c.phone = ANY(${written}::text[])
        OR right(regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g'), 9) = ANY(${tails}::text[])
        OR EXISTS (
          SELECT 1 FROM unnest(c.phones) AS p(spelling)
          WHERE right(regexp_replace(p.spelling, '[^0-9]', '', 'g'), 9) = ANY(${tails}::text[])
        )
        OR (${email}::text IS NOT NULL AND lower(c.email) = ${email}::text)
      )
    ORDER BY c."createdAt" ASC
    LIMIT 50`
  if (found.length === 0) return []

  const rows = await tx.contact.findMany({
    where: { organizationId, id: { in: found.map((row) => row.id) } },
    select: { ...CARD, phone: true, phones: true, email: true },
    orderBy: { createdAt: "asc" },
  })
  // The last nine digits are only the net: they end other countries' numbers too.
  return rows
    .filter((row) => {
      const phones = [row.phone, ...(row.phones ?? [])]
      if (phones.some((phone) => phone && (written.includes(phone) || keys.includes(phoneKey(phone) ?? "")))) return true
      return Boolean(email && row.email?.toLowerCase() === email)
    })
    .map((row) => ({ id: row.id, fullName: row.fullName }))
}

/**
 * Finds or creates the contact of a lead made from a conversation. Runs inside the handoff's
 * transaction; the contact command's effects are collected and start after the commit.
 */
export async function ensureLeadContact(
  tx: Prisma.TransactionClient,
  input: {
    actor: CrmCommandActorContext
    conversation: ConversationRef
    lead: LeadPerson
    postCommitEffects: CrmCommandPostCommitEffect[]
  },
): Promise<LeadContact> {
  const organizationId = input.actor.organizationId

  const own = await conversationCustomer(tx, organizationId, input.conversation)
  if (own) return { state: "linked", contact: own }

  const holders = await contactsHolding(tx, organizationId, input.lead)
  if (holders.length > 0) return { state: "existing", contact: holders[0] }

  // The lead's company is a claim, not yet a customer: the card joins a company that is already in
  // the base under that name, and no company is created for it. Turning the lead into a deal makes
  // the company and fills it in on this card.
  const companyName = input.lead.companyName?.trim()
  const company = companyName
    ? await tx.company.findFirst({
        where: { organizationId, name: { equals: companyName, mode: "insensitive" } },
        select: { id: true },
        orderBy: { createdAt: "asc" },
      })
    : null

  try {
    const { entity } = await createContactCommand(
      input.actor,
      {
        fullName: input.lead.contactName.slice(0, 200),
        ...(input.lead.email?.trim() ? { email: input.lead.email.trim() } : {}),
        ...(contactPhoneOf(input.lead.phone) ? { phone: contactPhoneOf(input.lead.phone) as string } : {}),
        ...(input.lead.source?.trim() ? { source: input.lead.source.trim().slice(0, 50) } : {}),
        ...(input.lead.brand?.trim() ? { brand: input.lead.brand.trim().slice(0, 100) } : {}),
        ...(company ? { companyId: company.id } : {}),
      },
      { transaction: tx, postCommitEffects: input.postCommitEffects },
    )
    return { state: "created", contact: { id: entity.id, fullName: entity.fullName } }
  } catch (error) {
    // The plan's contact limit — the command refuses before it writes anything.
    if (error instanceof CrmCommandError && error.status === 403) return { state: "limit", contact: null }
    throw error
  }
}
