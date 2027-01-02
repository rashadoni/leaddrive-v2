import { NextResponse } from "next/server"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsSessionAuth } from "@/lib/with-rls"
import {
  AI_PROVIDERS, deleteTenantAiCredential, isSelfKeyProvider, listTenantAiCredentials, parseServiceAccount, saveTenantAiCredential,
  SERVICE_ACCOUNT_MAX_CHARS, serviceAccountSecret, verifyProviderKey, type AiProvider,
} from "@/lib/ai/gateway"
import { providerUses } from "@/lib/ai/gateway/provider-uses"
import { AI_OWN_KEYS_FEATURE } from "@/lib/ai/own-keys-feature"
import { featureFlagsToArray } from "@/lib/modules"
import { holdsSettingsSectionForRequest } from "@/lib/settings-sections"

/**
 * The organization's own AI provider keys («Настройки → ИИ и расходы»).
 *
 * GET    — each provider: the key's last four characters and state, never the key;
 *          and which of the organization's modules call it. No amount: LeadDrive sets its own price for each client.
 * PUT    { provider, key } — checked at the provider with a free request, then
 *        sealed and saved; a key the provider refuses is not saved. For
 *        `google_speech` the key is the text of a Google Cloud service-account
 *        file; only the four fields the calls need are kept, and the screen is
 *        shown the project's id, never a character of the private key.
 * DELETE ?provider= — back to the platform's key (if the superadmin allows it).
 *
 * Admins only, and only where LeadDrive opened the page to the client (`AI_OWN_KEYS_FEATURE`, in its card); a key
 * entered before keeps working when the page is closed. Only providers whose every call goes through the gateway take a
 * key today (`SELF_KEY_PROVIDERS`); a key for another would sit unused.
 */
const isProvider = (value: unknown): value is AiProvider =>
  typeof value === "string" && (AI_PROVIDERS as readonly string[]).includes(value)

async function refused(req: Request, auth: Parameters<typeof holdsSettingsSectionForRequest>[0] & { orgId: string }) {
  if (!holdsSettingsSectionForRequest(auth, req)) return NextResponse.json({ error: "Admin role required" }, { status: 403 })
  const org = await prisma.organization.findUnique({ where: { id: auth.orgId }, select: { features: true } })
  return featureFlagsToArray(org?.features).includes(AI_OWN_KEYS_FEATURE) ? null
    : NextResponse.json({ error: "Own keys are not opened to this organization", code: "NOT_OPENED" }, { status: 403 })
}

async function state(orgId: string) {
  const [org, keys, providers] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { aiPlatformKey: true } }),
    listTenantAiCredentials(orgId),
    // Which of its modules call each provider.
    providerUses(orgId),
  ])
  return { platformAllowed: org?.aiPlatformKey !== false, keys, providers }
}

export const GET = withRlsSessionAuth(async (req, auth) => {
  const no = await refused(req, auth)
  if (no) return no
  return NextResponse.json({ data: await state(auth.orgId) })
})

export const PUT = withRlsSessionAuth(async (req, auth) => {
  const no = await refused(req, auth)
  if (no) return no
  const body = await req.json().catch(() => null) as { provider?: unknown; key?: unknown } | null
  const provider = body?.provider
  const key = typeof body?.key === "string" ? body.key.trim() : ""
  if (!isProvider(provider) || !isSelfKeyProvider(provider)) {
    return NextResponse.json({ error: "This provider does not take an own key yet", code: "PROVIDER_NOT_OPEN" }, { status: 400 })
  }
  const account = provider === "google_speech" && key.length <= SERVICE_ACCOUNT_MAX_CHARS ? parseServiceAccount(key) : null
  if (provider === "google_speech" ? !account : key.length < 20 || key.length > 512 || /\s/.test(key)) {
    return NextResponse.json({ error: "That does not look like a key", code: "KEY_MALFORMED" }, { status: 400 })
  }
  const secret = account ? serviceAccountSecret(account) : key
  const check = await verifyProviderKey(provider, secret)
  if (check === "invalid") return NextResponse.json({ error: "The provider refused this key", code: "KEY_REFUSED" }, { status: 400 })
  if (check === "unreachable") {
    return NextResponse.json({ error: "Could not reach the provider to check the key; try again", code: "PROVIDER_UNREACHABLE" }, { status: 502 })
  }
  const saved = await saveTenantAiCredential({
    orgId: auth.orgId, provider, secret, userId: auth.userId, status: "ok", ...(account ? { hint: account.project_id } : {}),
  })
  await logAudit(auth.orgId, "update", "ai_provider_key", provider, provider, {
    userId: auth.userId, newValue: { provider, keyHint: saved.keyHint },
  })
  return NextResponse.json({ data: await state(auth.orgId) })
})

export const DELETE = withRlsSessionAuth(async (req, auth) => {
  const no = await refused(req, auth)
  if (no) return no
  const provider = new URL(req.url).searchParams.get("provider")
  if (!isProvider(provider)) return NextResponse.json({ error: "Unknown provider" }, { status: 400 })
  await deleteTenantAiCredential(auth.orgId, provider)
  await logAudit(auth.orgId, "delete", "ai_provider_key", provider, provider, { userId: auth.userId })
  return NextResponse.json({ data: await state(auth.orgId) })
})
