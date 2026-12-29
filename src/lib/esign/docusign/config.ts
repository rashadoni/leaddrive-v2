/**
 * An organization's DocuSign: what it is connected with, kept sealed in `esign_provider_configs.config`.
 *
 * The row is active only once DocuSign itself has let the CRM in; a row waiting for the person's consent is
 * stored inactive, so it can be tried again without pasting the key a second time. Nothing here leaves the
 * server but the account's name and which of DocuSign's two worlds it is.
 */
import { prisma } from "@/lib/prisma"
import { decryptForTenant, encryptForTenant } from "@/lib/crypto/tenant-pii-encryption"
import { preloadTenantDataKeys } from "@/lib/crypto/tenant-data-keys"
import { DocuSignApi, DocuSignError, readAccount, readPrivateKey, requestToken, type DocuSignAccount, type DocuSignCredentials } from "./client"

export const DOCUSIGN = "docusign"

interface StoredConfig extends DocuSignCredentials {
  accountId?: string | null
  accountName?: string
  baseUri?: string
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type CredentialField = "integrationKey" | "userId" | "privateKey" | "accountId"

/** What an administrator typed, or the field that cannot be what it says. */
export function readCredentials(input: Record<string, unknown>): { ok: true; value: StoredConfig } | { ok: false; field: CredentialField } {
  const word = (name: string) => (typeof input[name] === "string" ? (input[name] as string).trim() : "")
  if (!GUID.test(word("integrationKey"))) return { ok: false, field: "integrationKey" }
  if (!GUID.test(word("userId"))) return { ok: false, field: "userId" }
  if (word("privateKey").length > 10_000 || !readPrivateKey(word("privateKey"))) return { ok: false, field: "privateKey" }
  if (word("accountId") && !GUID.test(word("accountId"))) return { ok: false, field: "accountId" }
  return {
    ok: true,
    value: {
      integrationKey: word("integrationKey"),
      userId: word("userId"),
      privateKey: word("privateKey"),
      environment: input.environment === "demo" ? "demo" : "production",
      accountId: word("accountId") || null,
    },
  }
}

async function open(orgId: string, sealed: string): Promise<StoredConfig | null> {
  await preloadTenantDataKeys(orgId)
  try {
    const read = JSON.parse(decryptForTenant(orgId, sealed)) as Record<string, unknown>
    // Rows saved before DocuSign worked hold a client secret and no key to sign with: not a connection.
    const checked = readCredentials(read)
    if (!checked.ok) return null
    return { ...checked.value, accountName: typeof read.accountName === "string" ? read.accountName : "", baseUri: typeof read.baseUri === "string" ? read.baseUri : undefined }
  } catch {
    return null
  }
}

export interface DocuSignConnection {
  id: string
  /** false — saved and waiting for the person's consent at DocuSign. */
  active: boolean
  environment: DocuSignCredentials["environment"]
  accountName: string
  integrationKey: string
}

/** The connection as the settings page shows it. Null — none, or one that cannot be used. */
export async function readConnection(orgId: string): Promise<DocuSignConnection | null> {
  const row = await prisma.esignProviderConfig.findFirst({ where: { organizationId: orgId, provider: DOCUSIGN }, select: { id: true, isActive: true, config: true } })
  if (!row) return null
  const config = await open(orgId, row.config)
  if (!config) return null
  return { id: row.id, active: row.isActive && Boolean(config.baseUri), environment: config.environment, accountName: config.accountName ?? "", integrationKey: config.integrationKey }
}

export type ConnectOutcome =
  | { state: "connected"; accountName: string }
  | { state: "consent"; integrationKey: string; environment: DocuSignCredentials["environment"] }

/** Signs in with the credentials and stores what came of it. Refused credentials are not stored. */
export async function connect(orgId: string, credentials: StoredConfig, userId: string | null): Promise<ConnectOutcome> {
  let account: DocuSignAccount | null = null
  try {
    const { token } = await requestToken(credentials)
    account = await readAccount(credentials, token, credentials.accountId)
  } catch (error) {
    if (!(error instanceof DocuSignError) || error.code !== "consent_required") throw error
  }
  const stored: StoredConfig = { ...credentials, ...(account ? { accountId: account.accountId, accountName: account.accountName, baseUri: account.baseUri } : {}) }
  const config = encryptForTenant(orgId, JSON.stringify(stored))
  await prisma.esignProviderConfig.upsert({
    where: { organizationId_provider: { organizationId: orgId, provider: DOCUSIGN } },
    create: { organizationId: orgId, provider: DOCUSIGN, config, isActive: Boolean(account), createdBy: userId },
    update: { config, isActive: Boolean(account) },
  })
  tokens.delete(orgId)
  return account ? { state: "connected", accountName: account.accountName } : { state: "consent", integrationKey: credentials.integrationKey, environment: credentials.environment }
}

/** The same credentials once more — after the person agreed at DocuSign. */
export async function reconnect(orgId: string, userId: string | null): Promise<ConnectOutcome | null> {
  const row = await prisma.esignProviderConfig.findFirst({ where: { organizationId: orgId, provider: DOCUSIGN }, select: { config: true } })
  const config = row ? await open(orgId, row.config) : null
  return config ? connect(orgId, config, userId) : null
}

/** A token is asked for again five minutes before it ends. In this process only: it is never written down. */
const tokens = new Map<string, { token: string; until: number; config: string }>()

/** The organization's DocuSign, signed in; null when it is not connected. */
export async function openDocuSign(orgId: string): Promise<{ api: DocuSignApi; configId: string } | null> {
  const row = await prisma.esignProviderConfig.findFirst({
    where: { organizationId: orgId, provider: DOCUSIGN, isActive: true },
    select: { id: true, config: true },
  })
  if (!row) return null
  const config = await open(orgId, row.config)
  if (!config?.accountId || !config.baseUri) return null
  let held = tokens.get(orgId)
  if (!held || held.until <= Date.now() || held.config !== row.config) {
    const fresh = await requestToken(config)
    held = { token: fresh.token, until: fresh.expiresAt.getTime() - 5 * 60_000, config: row.config }
    tokens.set(orgId, held)
  }
  return { api: new DocuSignApi({ accountId: config.accountId, accountName: config.accountName ?? "", baseUri: config.baseUri }, held.token), configId: row.id }
}
