/**
 * One signer of a document that is out for signature — as on a contract's card
 * (src/lib/esign/signer-resend.ts).
 *
 * POST  — «Xatırlat»: the link again, no sooner than three hours after the last.
 * PATCH — a corrected number or address, and the link sent to it at once.
 */
import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import type { AuthResult } from "@/lib/api-auth"
import { withRlsAuth } from "@/lib/with-rls"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { readSignerContact, signerCountryCode } from "@/lib/esign/signer-contact"
import { resendSigningLink } from "@/lib/esign/signer-resend"
import { mayManageSignDocument, visibleSignDocuments } from "@/lib/sign-docs/access"
import { readerOf } from "@/lib/sign-docs/server"

type Params = { params: Promise<{ id: string; signerId: string }> }

const patchSchema = z.object({ phone: z.string().max(40).nullish(), email: z.string().max(254).nullish() })

async function act(req: NextRequest, auth: AuthResult, id: string, signerId: string, change: { phone: string | null; email: string | null } | null) {
  const reader = readerOf(auth)
  const document = await prisma.signDocument.findFirst({
    where: { AND: [{ id }, visibleSignDocuments(reader)] },
    select: { createdBy: true, envelopes: { where: { signers: { some: { id: signerId } } }, select: { id: true } } },
  })
  const envelopeId = document?.envelopes[0]?.id
  if (!document || !envelopeId) return NextResponse.json({ error: "Not found" }, { status: 404 })
  if (!mayManageSignDocument(reader, document)) return NextResponse.json({ error: "Not yours", code: "NOT_YOURS" }, { status: 403 })
  return resendSigningLink(req, { orgId: auth.orgId, userId: auth.userId ?? null }, { signDocumentId: id, envelopeId, signerId }, change)
}

export const POST = withRlsAuth("signatures", "write", async (req, auth, { params }: Params) => {
  const { id, signerId } = await params
  try {
    return await act(req, auth, id, signerId, null)
  } catch (error) {
    console.error("[signatures signer POST]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const PATCH = withRlsAuth("signatures", "write", async (req, auth, { params }: Params) => {
  const { id, signerId } = await params
  const parsed = patchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  try {
    const organization = await prisma.organization.findUnique({ where: { id: auth.orgId }, select: { settings: true } })
    const contact = readSignerContact(parsed.data, signerCountryCode(organizationTimezone(organization?.settings)))
    if (!contact.ok) return NextResponse.json({ error: "A signer needs a mobile number or an e-mail", code: "SIGNER_CONTACT", problem: contact.problem }, { status: 400 })
    return await act(req, auth, id, signerId, { phone: contact.phone, email: contact.email })
  } catch (error) {
    console.error("[signatures signer PATCH]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
