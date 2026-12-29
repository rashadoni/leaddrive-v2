/**
 * DocuSign says something happened to an envelope.
 *
 * Public: the address itself is the proof (src/lib/esign/docusign/webhook-token.ts). The body is not read —
 * the envelope is looked at at DocuSign with the organization's own key. Any answer but 2xx makes DocuSign
 * call again later, so a look that failed answers 503; an address that is not ours answers 404.
 */
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { DocuSignError } from "@/lib/esign/docusign/client"
import { DOCUSIGN } from "@/lib/esign/docusign/config"
import { syncDocuSignEnvelope } from "@/lib/esign/docusign/sync"
import { readDocuSignWebhookToken } from "@/lib/esign/docusign/webhook-token"

export const dynamic = "force-dynamic"

export async function POST(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const secret = process.env.ESIGN_SECRET
  const envelopeId = secret ? readDocuSignWebhookToken(secret, (await params).token) : null
  if (!envelopeId) return NextResponse.json({ error: "Not found" }, { status: 404 })
  const envelope = await runWithRlsBypass(() => prisma.esignEnvelope.findFirst({ where: { id: envelopeId, provider: DOCUSIGN }, select: { organizationId: true, externalEnvelopeId: true } }))
  // The contract and its envelope are gone: nothing to call about again.
  if (!envelope) return NextResponse.json({ received: true })
  // Faster than our own «sent»: once more in five minutes.
  if (!envelope.externalEnvelopeId) return NextResponse.json({ error: "Not ready" }, { status: 503 })
  try {
    await runWithTenant(envelope.organizationId, () => syncDocuSignEnvelope(envelope.organizationId, envelopeId))
    return NextResponse.json({ received: true })
  } catch (error) {
    console.error("[docusign webhook]", envelopeId, error instanceof DocuSignError ? `${error.code} ${error.detail}` : error instanceof Error ? error.name : typeof error)
    return NextResponse.json({ error: "Not read" }, { status: 503 })
  }
}
