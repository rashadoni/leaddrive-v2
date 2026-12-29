/**
 * CLM Slice 2a — E-sign envelope API (sender-side).
 *
 * POST /api/v1/contracts/:id/esign  — create an envelope + signers
 * GET  /api/v1/contracts/:id/esign  — list envelopes for a contract
 *
 * Org-scoped + "contracts" module gate + superadmin bypass (mirrors the
 * generate route). Envelope data is validated against the contract's
 * organizationId before any write.
 *
 * Note: tokenHash and signaturePayload are NEVER returned in list responses.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { orgHasModule, moduleDisabledResponse } from "@/lib/api-auth"
import { withRls } from "@/lib/with-rls"
import { getContractSignatureEligibilityError } from "@/lib/clm/signature-eligibility"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { readSignerContact, signerCountryCode } from "@/lib/esign/signer-contact"
import { DOCUSIGN } from "@/lib/esign/docusign/config"
import { SIGNER_VIEW_SELECT, signerView, type SignerRow } from "@/lib/esign/signer-view"

// ─── Request schema ───────────────────────────────────────────────────────────

// A signer is reached by a mobile number (WhatsApp), an e-mail, or both — at
// least one. What the two fields resolve to is decided by `readSignerContact`,
// under the organization's country, not by the schema.
const signerSchema = z.object({
  fullName: z.string().trim().min(1).max(255),
  email: z.string().max(254).nullish(),
  phone: z.string().max(40).nullish(),
  order: z.number().int().positive().optional(),
  role: z.enum(["signer", "cc", "copy"]).optional().default("signer"),
})

/**
 * An envelope has a handful of signers. Unbounded, one request made thousands of invitations (each a WhatsApp
 * message and an e-mail on send); and an envelope of «cc» and «copy» rows alone has nobody who can sign it —
 * it never completes and keeps the contract «in signing» (audit 2026-12-05).
 */
const MAX_SIGNERS = 20

const createEnvelopeSchema = z.object({
  subject: z.string().min(1).max(500).optional(),
  message: z.string().max(2000).optional(),
  signers: z.array(signerSchema).min(1, "At least one signer is required"),
  expiresInDays: z.number().int().positive().max(365).optional().default(30),
})

class ESignEligibilityError extends Error {
  constructor(
    message: string,
    readonly statusCode: number = 409,
  ) {
    super(message)
    this.name = "ESignEligibilityError"
  }
}

// ─── POST — create envelope ───────────────────────────────────────────────────

export const POST = withRls(async (req, { orgId, session }, { params }: { params: Promise<{ id: string }> }) => {
  if (session?.role !== "superadmin" && !(await orgHasModule(orgId, "contracts")))
    return moduleDisabledResponse("contracts")
  const { id: contractId } = await params

  // A body that is not JSON is the caller's mistake: 400, not a 500 from the parser.
  const body = await req.json().catch(() => undefined)
  if (body === undefined) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  const sent = (body as { signers?: unknown } | null)?.signers
  if (Array.isArray(sent) && sent.length > MAX_SIGNERS) {
    return NextResponse.json({ error: `An envelope has at most ${MAX_SIGNERS} signers`, code: "SIGNERS_TOO_MANY", max: MAX_SIGNERS }, { status: 400 })
  }
  const parsed = createEnvelopeSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  }
  if (!parsed.data.signers.some((signer) => signer.role === "signer")) {
    return NextResponse.json({ error: "At least one of them has to sign", code: "NO_SIGNER" }, { status: 400 })
  }

  try {
    // Verify contract belongs to this org (cross-tenant guard).
    const [contract, organization] = await Promise.all([
      prisma.contract.findFirst({
        where: { id: contractId, organizationId: orgId },
        select: { id: true, title: true, contractNumber: true, status: true, signedAt: true },
      }),
      prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }),
    ])
    if (!contract) {
      return NextResponse.json({ error: "Contract not found" }, { status: 404 })
    }

    const eligibilityError = getContractSignatureEligibilityError(contract)
    if (eligibilityError) {
      return NextResponse.json({ error: eligibilityError }, { status: 409 })
    }

    const { subject, message, expiresInDays } = parsed.data
    // A number or an address that is written and cannot be read stops the
    // envelope here: dropped silently, it would send the contract another way
    // than the sender chose.
    const countryCode = signerCountryCode(organizationTimezone(organization?.settings))
    const signers: Array<{ fullName: string; email: string | null; phone: string | null; order?: number; role: "signer" | "cc" | "copy" }> = []
    for (const [index, raw] of parsed.data.signers.entries()) {
      const contact = readSignerContact(raw, countryCode)
      if (!contact.ok) {
        return NextResponse.json(
          { error: "A signer needs a mobile number or an e-mail", code: "SIGNER_CONTACT", problem: contact.problem, index },
          { status: 400 },
        )
      }
      signers.push({ fullName: raw.fullName, email: contact.email, phone: contact.phone, order: raw.order, role: raw.role })
    }
    // The signer reads this as the name of what they sign — in the e-mail, in
    // WhatsApp and on the signing page.
    const defaultSubject =
      !contract.contractNumber || contract.title.includes(contract.contractNumber) ? contract.title : `${contract.title} № ${contract.contractNumber}`
    const now = new Date()
    const expiresAt = new Date(now.getTime() + expiresInDays * 24 * 60 * 60 * 1000)
    const userId = session?.userId ?? null

    // Atomic create: envelope + signer rows.
    const [envelope, createdSigners] = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw`SELECT id FROM "contracts" WHERE id = ${contractId} AND "organizationId" = ${orgId} FOR UPDATE`

      const lockedContract = await tx.contract.findFirst({
        where: { id: contractId, organizationId: orgId },
        select: { status: true, signedAt: true },
      })
      if (!lockedContract) {
        throw new ESignEligibilityError("Contract not found", 404)
      }

      const lockedEligibilityError = getContractSignatureEligibilityError(lockedContract)
      if (lockedEligibilityError) {
        throw new ESignEligibilityError(lockedEligibilityError)
      }

      const env = await tx.esignEnvelope.create({
        data: {
          organizationId: orgId,
          contractId,
          // The contract's own name: the e-mail wraps it in the signer's words.
          subject: subject ?? defaultSubject,
          message: message ?? null,
          status: "created",
          expiresAt,
          createdBy: userId,
        },
      })

      const signerRows = await Promise.all(
        signers.map((s, idx) =>
          tx.esignSigner.create({
            data: {
              organizationId: orgId,
              envelopeId: env.id,
              fullName: s.fullName,
              email: s.email,
              phone: s.phone,
              order: s.order ?? idx + 1,
              role: s.role,
              status: "pending",
            },
            select: SIGNER_VIEW_SELECT,
          })
        )
      )

      return [env, signerRows]
    })

    return NextResponse.json(
      {
        success: true,
        data: {
          envelope: {
            id: envelope.id,
            contractId: envelope.contractId,
            organizationId: envelope.organizationId,
            subject: envelope.subject,
            message: envelope.message,
            status: envelope.status,
            expiresAt: envelope.expiresAt,
            sentAt: envelope.sentAt,
            completedAt: envelope.completedAt,
            createdAt: envelope.createdAt,
            updatedAt: envelope.updatedAt,
          },
          signers: (createdSigners as SignerRow[]).map((s) => signerView(s)),
        },
      },
      { status: 201 }
    )
  } catch (e) {
    if (e instanceof ESignEligibilityError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode })
    }
    if (e instanceof Prisma.PrismaClientKnownRequestError) {
      if (e.code === "P2003" || e.code === "P2025") {
        return NextResponse.json({ error: "Referenced record not found" }, { status: 404 })
      }
    }
    console.error("[contracts/:id/esign POST]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

// ─── GET — list envelopes for a contract ─────────────────────────────────────

export const GET = withRls(async (_req, { orgId, session }, { params }: { params: Promise<{ id: string }> }) => {
  if (session?.role !== "superadmin" && !(await orgHasModule(orgId, "contracts")))
    return moduleDisabledResponse("contracts")
  const { id: contractId } = await params

  try {
    // Verify contract belongs to this org (cross-tenant guard).
    const contract = await prisma.contract.findFirst({
      where: { id: contractId, organizationId: orgId },
      select: { id: true },
    })
    if (!contract) {
      return NextResponse.json({ error: "Contract not found" }, { status: 404 })
    }

    // Which signatures this organization can send with: the card offers a choice only where there is one.
    const docuSign = await prisma.esignProviderConfig.findFirst({ where: { organizationId: orgId, provider: DOCUSIGN, isActive: true }, select: { id: true } })
    const envelopes = await prisma.esignEnvelope.findMany({
      // The contract's own envelopes: a protocol's or an act's live on that document's page.
      where: { contractId, organizationId: orgId, documentId: null },
      orderBy: { createdAt: "desc" },
      include: {
        signers: {
          orderBy: { order: "asc" },
          // tokenHash, codeHash and signaturePayload are not in this select.
          select: SIGNER_VIEW_SELECT,
        },
      },
    })

    // The text each completed envelope bound its signers to: the sign route
    // mints it as a `signed` version created by `esign:<envelopeId>`.
    const completedMarks = envelopes
      .filter((env: { status: string }) => env.status === "completed")
      .map((env: { id: string }) => `esign:${env.id}`)
    const signedVersions = completedMarks.length
      ? await prisma.contractVersion.findMany({
          where: { organizationId: orgId, contractId, source: "signed", createdBy: { in: completedMarks } },
          select: { versionNo: true, contentHash: true, createdBy: true },
        })
      : []
    const signedVersionByEnvelope = new Map(
      signedVersions.map((v: { versionNo: number; contentHash: string; createdBy: string | null }) => [
        v.createdBy,
        { versionNo: v.versionNo, contentHash: v.contentHash },
      ]),
    )

    return NextResponse.json({
      success: true,
      providers: { docusign: Boolean(docuSign) },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      data: envelopes.map((env: any) => ({
        id: env.id,
        contractId: env.contractId,
        organizationId: env.organizationId,
        subject: env.subject,
        message: env.message,
        status: env.status,
        expiresAt: env.expiresAt,
        sentAt: env.sentAt,
        completedAt: env.completedAt,
        createdAt: env.createdAt,
        updatedAt: env.updatedAt,
        provider: env.provider ?? "native",
        // At DocuSign: whether the signed file has come, and what the sender has to know.
        external:
          env.provider === DOCUSIGN
            ? { fileReady: Boolean(env.externalFileId), status: env.externalStatus ?? null, problem: env.externalError ?? null }
            : null,
        signedVersion: signedVersionByEnvelope.get(`esign:${env.id}`) ?? null,
        // Explicitly whitelist signer fields — tokenHash and signaturePayload never exposed
        signers: (env.signers as SignerRow[]).map((s) => signerView(s)),
      })),
    })
  } catch (e) {
    console.error("[contracts/:id/esign GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
