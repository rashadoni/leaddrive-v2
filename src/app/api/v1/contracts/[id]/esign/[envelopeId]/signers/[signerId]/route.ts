/**
 * One signer of an envelope that is still out for signature — a contract's, or
 * its price protocol's or act's (owner 2026-12-01, «Подпись с кодом в WhatsApp»).
 *
 * POST  …/esign/:envelopeId/signers/:signerId — «Напомнить»: the link again,
 *        by WhatsApp and e-mail, no sooner than three hours after the last.
 * PATCH …/esign/:envelopeId/signers/:signerId — a corrected number or address,
 *        and the link sent to it at once (a number WhatsApp refused is the
 *        usual reason).
 *
 * Both issue a fresh token, as the scheduled reminder does: the earlier link
 * stops working, so a link that went to a wrong number is dead the moment the
 * number is corrected.
 *
 * Whether the signer confirms by code follows the number: a signer given a
 * number confirms by a code sent to it (where a code can be sent), and one
 * whose number is taken away signs by the link alone — the sender's decision,
 * written to the audit trail with who made it.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { readSignerContact, signerCountryCode } from "@/lib/esign/signer-contact"
import { resendSigningLink } from "@/lib/esign/signer-resend"

type Params = { params: Promise<{ id: string; envelopeId: string; signerId: string }> }

const patchSchema = z.object({
  phone: z.string().max(40).nullish(),
  email: z.string().max(254).nullish(),
})

export const POST = withRlsAuth("contracts", "write", async (req, { orgId, userId }, { params }: Params) => {
  const { id: contractId, envelopeId, signerId } = await params
  try {
    return await resendSigningLink(req, { orgId, userId: userId ?? null }, { contractId, envelopeId, signerId }, null)
  } catch (error) {
    console.error("[esign signer POST]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const PATCH = withRlsAuth("contracts", "write", async (req, { orgId, userId }, { params }: Params) => {
  const { id: contractId, envelopeId, signerId } = await params
  const parsed = patchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  try {
    const organization = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
    const contact = readSignerContact(parsed.data, signerCountryCode(organizationTimezone(organization?.settings)))
    if (!contact.ok) {
      return NextResponse.json({ error: "A signer needs a mobile number or an e-mail", code: "SIGNER_CONTACT", problem: contact.problem }, { status: 400 })
    }
    return await resendSigningLink(req, { orgId, userId: userId ?? null }, { contractId, envelopeId, signerId }, { phone: contact.phone, email: contact.email })
  } catch (error) {
    console.error("[esign signer PATCH]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
