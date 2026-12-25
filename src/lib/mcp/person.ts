import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { requireAuthSecret } from "@/lib/auth-secret"
import { createSessionFingerprint, hasCurrentSessionFingerprint } from "@/lib/session-invalidation"
import { readIdentityCrmAuthorityInTransaction, resolveIdentityCrmSession, type IdentityCrmClaims } from "@/lib/identity/crm-session"
import { withIdentityMobileReadSnapshot } from "@/lib/identity/mobile-session-resolver"
import { readLegacyCrmCredentialBoundary } from "@/lib/identity/legacy-crm-boundary"
import { moduleRecordFromOrgFields, featureFlagsToArray } from "@/lib/modules"
import { applyUserModuleMask, effectiveHiddenChannels, effectiveHiddenModules } from "@/lib/user-module-access"
import { rememberRoleAccess } from "@/lib/role-access-server"
import { customerPhonePrivacyEnabled } from "@/lib/customer-phone-privacy"
import { requiresTwoFactorSetup } from "@/lib/two-factor-policy"
import { readTrialState, trialEnded } from "@/lib/trial/trial"
import { REVIEWER_ROLE } from "@/lib/reviewer-grant"
import { isAdmin, type Role } from "@/lib/permissions"
import { sessionProfile } from "@/lib/erp/access"
import { effectiveSettingsSections } from "@/lib/settings-sections"
import type { ActingPerson } from "@/lib/acting-person"
import { MCP_FEATURE, mcpClosedModules, mcpTurnedOn, mcpWritesOn } from "./config"

/**
 * Who a connection acts as, read from the database on EVERY request — never remembered from the day of consent.
 * The same questions a CRM session is asked (auth.ts, `readSessionFacts`): does the person still work here, is the
 * company active, is the password the one they approved with, what role and which sections are theirs now.
 */
export type McpPerson = {
  orgId: string
  orgName: string
  userId: string
  name: string
  role: Role
  org: { plan: string; addons: string[]; modules: Record<string, boolean> }
  phonesHidden: boolean
  /** The company's switch for writing. What the person allowed this one connection is `canWrite` of its row. */
  writesOn: boolean
  /** Modules the company closed to assistants, for everybody; `org` already goes without them. */
  closedModules: string[]
  /** What the CRM's own guards see in place of a browser session (./sections.ts). */
  session: ActingPerson
  fingerprint: string
  identityClaims: IdentityCrmClaims | null
}

/** `gone` ends the connection for good; the others are states a company comes back from. */
export type McpRefusal = "gone" | "not_allowed" | "not_opened" | "turned_off" | "trial_ended" | "two_factor"

export type McpPersonResult = { ok: true; person: McpPerson } | { ok: false; reason: McpRefusal }

const refuse = (reason: McpRefusal): McpPersonResult => ({ ok: false, reason })

/** `approved` is what the connection was approved with; absent while the person is only being asked for consent. */
export async function readMcpPerson(
  organizationId: string,
  userId: string,
  approved?: { fingerprint: string; identityClaims: unknown },
): Promise<McpPersonResult> {
  const row = await runWithRlsBypass(() => prisma.user.findFirst({
    where: { id: userId, organizationId },
    select: {
      id: true, name: true, email: true, role: true, isActive: true, passwordHash: true, passwordChangedAt: true, platformSupport: true,
      hiddenModules: true, hiddenChannelConfigIds: true, settingsSections: true, erpProfile: true, require2fa: true, totpEnabled: true, smsAuthEnabled: true, verifiedPhone: true,
      organization: { select: { name: true, isActive: true, plan: true, addons: true, features: true, modules: true, settings: true } },
    },
  }))
  if (!row || !row.isActive || row.organization?.isActive !== true) return refuse("gone")
  // A platform visitor and an outside reviewer under NDA read inside the CRM, where it is watched and watermarked.
  if (row.platformSupport || row.role === REVIEWER_ROLE) return refuse("not_allowed")

  const fingerprint = createSessionFingerprint({
    principalId: row.id, passwordHash: row.passwordHash, passwordChangedAt: row.passwordChangedAt, secret: requireAuthSecret(),
  })
  if (approved && !hasCurrentSessionFingerprint(approved.fingerprint, fingerprint)) return refuse("gone")

  const authority = await crmAuthority(organizationId, userId, row.role, approved)
  if (!authority) return refuse("gone")
  // The platform's administrator is, here, an administrator of their own company and of no other.
  const role = (authority.role === "superadmin" ? "admin" : authority.role) as Role
  if (role === (REVIEWER_ROLE as Role)) return refuse("not_allowed")

  const org = row.organization
  const modules = moduleRecordFromOrgFields(org)
  if (modules[MCP_FEATURE] !== true) return refuse("not_opened")
  if (!mcpTurnedOn(org.settings)) return refuse("turned_off")
  if (trialEnded(readTrialState(org.settings)?.endsAt)) return refuse("trial_ended")
  if (requiresTwoFactorSetup(row)) return refuse("two_factor")

  // `canRead` asks this map for the organization of the request: it must hold the row just read.
  rememberRoleAccess(organizationId, org.settings)
  const tenant = { plan: org.plan || "starter", addons: featureFlagsToArray(org.addons), modules }
  const closedModules = mcpClosedModules(org.settings)
  const hidden = [...new Set([...effectiveHiddenModules(role, row.hiddenModules), ...closedModules])]
  const erpProfile = sessionProfile(role, row.erpProfile)
  return {
    ok: true,
    person: {
      orgId: organizationId,
      orgName: org.name,
      userId,
      name: row.name || row.email,
      role,
      org: { ...tenant, modules: { ...applyUserModuleMask(tenant, hidden), ...(closedModules.includes("ai") ? { ai: false } : {}) } },
      phonesHidden: customerPhonePrivacyEnabled(org.settings) && !isAdmin(role),
      writesOn: mcpWritesOn(org.settings),
      closedModules,
      session: {
        id: userId, organizationId, role, email: row.email, name: row.name || row.email, hiddenModules: hidden,
        hiddenChannelConfigIds: effectiveHiddenChannels(role, row.hiddenChannelConfigIds),
        settingsSections: effectiveSettingsSections(role, row.settingsSections), ...(erpProfile ? { erpProfile } : {}),
      },
      fingerprint,
      identityClaims: authority.claims,
    },
  }
}

/** An account moved to the shared identity takes its role from the grant, and its old hint never revives it. */
export async function crmAuthority(
  organizationId: string, userId: string, role: string, approved?: { identityClaims: unknown },
): Promise<{ role: string; claims: IdentityCrmClaims | null } | null> {
  return runWithTenant(organizationId, async () => {
    if (approved?.identityClaims) {
      return await resolveIdentityCrmSession(prisma, organizationId, userId, approved.identityClaims)
    }
    const boundary = await readLegacyCrmCredentialBoundary(prisma, organizationId, userId)
    if (boundary === "LEGACY") return { role, claims: null }
    if (boundary !== "MIGRATED" || approved) return null
    return (await withIdentityMobileReadSnapshot(prisma, organizationId, (tx: Prisma.TransactionClient) =>
      readIdentityCrmAuthorityInTransaction(tx, organizationId, userId))).value
  })
}
