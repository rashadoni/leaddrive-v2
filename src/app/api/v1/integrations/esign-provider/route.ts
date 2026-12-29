/**
 * The organization's DocuSign (src/lib/esign/docusign/config.ts).
 *
 * GET    — how it is connected: the account's name, demo or production, waiting for consent or not.
 *          `redirectUri` is the address the integration has to know in DocuSign.
 * POST   — the credentials, tried at DocuSign before anything is stored; `{ provider, recheck: true }` tries
 *          the stored ones once more, after the person agreed there.
 * DELETE — disconnects; refused while a contract is still out for signature at DocuSign: without the key the
 *          CRM would never hear that it was signed.
 *
 * Administrators, or a person ticked «Integrations». The credentials are sealed with the organization's key
 * and never returned — not the RSA key, and not a part of it.
 */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { DocuSignError, consentUrl } from "@/lib/esign/docusign/client"
import { DOCUSIGN, connect, readConnection, readCredentials, reconnect, type ConnectOutcome } from "@/lib/esign/docusign/config"
import { signingBaseUrl } from "@/lib/esign/signing-base-url"
import { holdsSettingsSectionForRequest } from "@/lib/settings-sections"

function requireAdminRole(session: { role: string; settingsSections?: string[] }, req: { url: string }): NextResponse | null {
  if (session.role === "admin" || session.role === "superadmin" || holdsSettingsSectionForRequest(session, req)) return null
  return NextResponse.json({ error: "Forbidden", message: "E-sign provider configuration requires admin role" }, { status: 403 })
}

type Req = { url: string; headers: { get(name: string): string | null } }
const redirectUri = (req: Req) => `${signingBaseUrl(req)}/settings/integrations`

const answer = (req: Req, outcome: ConnectOutcome) =>
  NextResponse.json({
    success: true,
    data: outcome.state === "connected" ? { state: "connected", accountName: outcome.accountName } : { state: "consent", consentUrl: consentUrl(outcome, redirectUri(req)) },
  })

function refused(error: unknown): NextResponse {
  if (!(error instanceof DocuSignError)) throw error
  console.error("[docusign] not connected:", error.code, error.apiCode ?? "", error.detail)
  return error.code === "unavailable"
    ? NextResponse.json({ error: "DocuSign does not answer", code: "DOCUSIGN_UNAVAILABLE" }, { status: 503 })
    : NextResponse.json({ error: "DocuSign did not accept these details", code: "DOCUSIGN_ACCESS" }, { status: 422 })
}

export const GET = withRlsAuth("contracts", "read", async (req, session) => {
  const denied = requireAdminRole(session, req)
  if (denied) return denied
  const connection = await readConnection(session.orgId)
  return NextResponse.json({
    success: true,
    data: {
      redirectUri: redirectUri(req),
      docusign: connection
        ? {
            state: connection.active ? "connected" : "consent",
            environment: connection.environment,
            accountName: connection.accountName,
            ...(connection.active ? {} : { consentUrl: consentUrl(connection, redirectUri(req)) }),
          }
        : null,
    },
  })
})

export const POST = withRlsAuth("contracts", "write", async (req, session) => {
  const denied = requireAdminRole(session, req)
  if (denied) return denied
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (body?.provider !== DOCUSIGN) return NextResponse.json({ error: "Unknown provider", code: "UNKNOWN_PROVIDER" }, { status: 400 })
  try {
    if (body.recheck === true) {
      const outcome = await reconnect(session.orgId, session.userId ?? null)
      return outcome ? answer(req, outcome) : NextResponse.json({ error: "DocuSign is not connected", code: "DOCUSIGN_NOT_CONNECTED" }, { status: 409 })
    }
    const read = readCredentials((body.creds ?? {}) as Record<string, unknown>)
    if (!read.ok) return NextResponse.json({ error: `Check the field ${read.field}`, code: "FIELD", field: read.field }, { status: 400 })
    return answer(req, await connect(session.orgId, read.value, session.userId ?? null))
  } catch (error) {
    return refused(error)
  }
})

export const DELETE = withRlsAuth("contracts", "write", async (req, session) => {
  const denied = requireAdminRole(session, req)
  if (denied) return denied
  const { orgId } = session
  const stored = await prisma.esignProviderConfig.findFirst({ where: { organizationId: orgId, provider: DOCUSIGN }, select: { id: true } })
  if (!stored) return NextResponse.json({ error: "Not connected" }, { status: 404 })
  const out = await prisma.esignEnvelope.count({
    where: {
      organizationId: orgId,
      provider: DOCUSIGN,
      externalEnvelopeId: { not: null },
      OR: [{ externalClosedAt: null }, { status: "completed", externalFileId: null }],
    },
  })
  if (out > 0) return NextResponse.json({ error: "Contracts are still out for signature at DocuSign", code: "DOCUSIGN_IN_USE", count: out }, { status: 409 })
  await prisma.esignProviderConfig.delete({ where: { id: stored.id } })
  return NextResponse.json({ success: true })
})
