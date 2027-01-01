/**
 * POS member resolve — scan a membership QR → identify the loyalty member.
 *
 * POST /api/v1/loyalty-accounts/resolve  body: { code }
 *
 * Staff-only (withRlsAuth "loyalty" "read"); the cashier scans the member's QR
 * card and we return who they are + their balance, so the staff can then award
 * points (`[id]/earn`) or redeem a reward (`[id]/redeem`).
 *
 * `code` is whatever the QR encoded. We resolve it three ways (org-scoped):
 *   0. the QR of the member's card link (`<accountId>.<version>.<mac>`,
 *      src/lib/loyalty/card-link.ts) — only at the account's current link
 *      version: after «Новая ссылка» the old code answers 410 `stale_card`;
 *   1. exact `contactId`, then
 *   2. the 8-char member-number suffix (what the CURRENT app QR encodes:
 *      `contactId.slice(-8).toUpperCase()`), then
 *   3. the customer's whole phone number, compared by its last nine digits.
 *
 * The phone is searched only for someone who may see customers' phones: when the
 * company hides them (field permissions, or phones hidden from operators), the
 * cashier finds the customer by the card or its QR — a search by number would
 * say whose number it is as plainly as printing it (owner 2026-12-07, «Касса
 * делает всё»). The answer carries what the till's customer card shows.
 *
 * READ-ONLY: a bare scan never writes. The account may not exist yet
 * (`accountId: null`, 0 points) — the loyalty account is created on the actual
 * POS *award* (a real points event), NOT on a scan, to avoid spurious 0/0 orphan
 * accounts (the bug pattern that bit the signup hook).
 */
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { fieldSight } from "@/lib/field-sight"
import { readCardToken } from "@/lib/loyalty/card-link"
import { getFieldPermissions, isFieldVisible } from "@/lib/field-filter"
import { customerPhonesHiddenFrom } from "@/lib/customer-phone-privacy"
import { maskSignerPhone } from "@/lib/esign/signer-contact"
import { memberCodePhone, tillPolicy } from "@/lib/loyalty/till"
import { mayOperateTill } from "@/lib/loyalty/till-purchase"
import { tillMemberCard } from "@/lib/loyalty/till-purchase-store"

const ACCOUNT_SELECT = { id: true, points: true, lifetimePoints: true, tier: true } as const

export const POST = withRlsAuth("loyalty", "read", async (req: NextRequest, auth) => {
  const orgId = auth.orgId

  let body: { code?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }
  const code = typeof body.code === "string" ? body.code.trim() : ""
  if (!code) return NextResponse.json({ error: "`code` is required" }, { status: 400 })
  const phoneVisible =
    !customerPhonesHiddenFrom(auth) && isFieldVisible(await getFieldPermissions(orgId, auth.role, "contact"), auth.role, "phone")

  // 0. The card link's QR. Contact ids never hold a dot, so a dotted code is only this.
  let contact: { id: string; fullName: string; email: string | null; phone: string | null } | null = null
  // A phone written with dots («050.123.45.67») holds no letter; a card token always does (its account id).
  if (code.includes(".") && /[A-Za-z]/.test(code)) {
    const claim = readCardToken(code)
    if (!claim || claim.kind !== "member") return NextResponse.json({ error: "Member not found" }, { status: 404 })
    const card: { contactId: string; cardLinkVersion: number } | null = await prisma.loyaltyAccount.findFirst({
      where: { id: claim.accountId, organizationId: orgId },
      select: { contactId: true, cardLinkVersion: true },
    })
    if (!card) return NextResponse.json({ error: "Member not found" }, { status: 404 })
    if (card.cardLinkVersion !== claim.version) return NextResponse.json({ error: "stale_card" }, { status: 410 })
    contact = await prisma.contact.findFirst({
      where: { id: card.contactId, organizationId: orgId },
      select: { id: true, fullName: true, email: true, phone: true },
    })
    if (!contact) return NextResponse.json({ error: "Member not found" }, { status: 404 })
  }

  // 1. Resolve the contact — exact id first, then the short member-number suffix.
  if (!contact) {
    contact = await prisma.contact.findFirst({
      where: { id: code, organizationId: orgId },
      select: { id: true, fullName: true, email: true, phone: true },
    })
  }
  // memberNumber = contactId.slice(-8).toUpperCase() → length 1-8 (a short
  // contactId yields a short number; normal cuids → 8). Gate 3-8 alphanumerics
  // (avoid trivial 1-2 char collisions; >8 is a full id → the exact path above).
  // Use a LITERAL 8 in RIGHT() — a bound integer param there makes Postgres
  // unable to infer the arg type ("could not determine data type of parameter")
  // and 500s; for a short id RIGHT(id,8) returns the whole id, which still
  // equals its own (short) member number. Only the text value is parameterized.
  // The card prints the number in two halves («7Q4K D2XA») and the till says it may be typed so: the space (or a
  // dash) is not part of the number.
  const memberNumber = code.replace(/[\s-]/g, "")
  if (!contact && /^[A-Za-z0-9]{3,8}$/.test(memberNumber)) {
    const rows = await prisma.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "contacts"
      WHERE "organizationId" = ${orgId}
        AND UPPER(RIGHT("id", 8)) = ${memberNumber.toUpperCase()}
      LIMIT 2`
    if (rows.length > 1) {
      return NextResponse.json({ error: "ambiguous_code" }, { status: 409 })
    }
    if (rows.length === 1) {
      contact = await prisma.contact.findFirst({
        where: { id: rows[0].id, organizationId: orgId },
        select: { id: true, fullName: true, email: true, phone: true },
      })
    }
  }
  // 3. The customer's phone — what a person at the till says when the card is
  //    not at hand. The WHOLE number is asked for (nine digits at least), and it
  //    is compared by its last nine: «050 123 45 67» finds «+994501234567»
  //    whatever stands between the digits. Two cards with one phone are not
  //    guessed between. LITERAL 9 in RIGHT(), as above.
  if (!contact && /^[+(\d][\d\s().-]{8,24}$/.test(code)) {
    if (!phoneVisible) return NextResponse.json({ error: "phone_search_off" }, { status: 422 })
    const digits = code.replace(/\D/g, "")
    if (digits.length >= 9 && digits.length <= 15) {
      const tail = digits.slice(-9)
      const rows = await prisma.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "contacts"
        WHERE "organizationId" = ${orgId}
          AND (
            RIGHT(regexp_replace(COALESCE("phone", ''), '[^0-9]', '', 'g'), 9) = ${tail}
            OR EXISTS (
              SELECT 1 FROM unnest("phones") AS other
              WHERE RIGHT(regexp_replace(other, '[^0-9]', '', 'g'), 9) = ${tail}
            )
          )
        LIMIT 2`
      if (rows.length > 1) {
        return NextResponse.json({ error: "ambiguous_code" }, { status: 409 })
      }
      if (rows.length === 1) {
        contact = await prisma.contact.findFirst({
          where: { id: rows[0].id, organizationId: orgId },
          select: { id: true, fullName: true, email: true, phone: true },
        })
      }
    }
  }
  if (!contact) {
    return NextResponse.json({ error: "Member not found" }, { status: 404 })
  }

  // 2. Read the member's loyalty account (may be absent → accountId null, 0 pts).
  //    NO write here — the account is created on the actual POS award, not a scan.
  const account = await prisma.loyaltyAccount.findFirst({
    where: { organizationId: orgId, contactId: contact.id },
    select: ACCOUNT_SELECT,
  })

  const policy = await tillPolicy(orgId)
  const callable = phoneVisible ? memberCodePhone(contact.phone, policy.country) : null
  const card = await tillMemberCard(orgId, {
    contactId: contact.id,
    accountId: account?.id ?? null,
    tier: account?.tier ?? null,
    lifetimePoints: account?.lifetimePoints ?? 0,
    maskedPhone: callable ? maskSignerPhone(callable) : null,
  }, req.cookies?.get("NEXT_LOCALE")?.value)

  return NextResponse.json({
    success: true,
    member: {
      accountId: account?.id ?? null,
      contactId: contact.id,
      name: contact.fullName,
      email: (await fieldSight(orgId, auth.role)).sees("contact", "email") ? contact.email : null,
      points: account?.points ?? 0,
      lifetimePoints: account?.lifetimePoints ?? 0,
      tier: account?.tier ?? null,
      ...card,
    },
    mayOperate: mayOperateTill(auth.role),
  })
})
