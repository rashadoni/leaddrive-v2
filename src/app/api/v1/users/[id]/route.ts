import { NextRequest, NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { z } from "zod"
import { logAudit, prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { withLegacyCredentialMaintenance } from "@/lib/identity/legacy-credential-write"
import { readLegacyPhoneAssignmentBoundaryInTransaction } from "@/lib/identity/legacy-credential-boundary"
import { IdentityRegistryError } from "@/lib/identity/contract"
import { attendanceIdentityConflictResponse } from "@/lib/mtm/attendance-identity-error"
import { withRlsSessionAuth } from "@/lib/with-rls"
import { roleMayBeGiven } from "@/lib/org-roles"
import { readRoleAccess } from "@/lib/role-access"
import { grantsOfRole } from "@/lib/role-grants"
import { NAME_IS_EMAIL, nameLooksLikeEmail } from "@/lib/user-name"
import { checkPermission, isAdmin } from "@/lib/permissions"
import { USER_ADMIN_SELECT, USER_ROSTER_SELECT } from "@/lib/user-directory-projection"
import { buildUserAnonymizationData } from "@/lib/user-anonymization"
import { handOverOpenWork } from "@/lib/user-work-handover"
import { orgStageVocabulary } from "@/lib/deal-stage-vocabulary"
import { moduleDisabledResponse, orgHasModule } from "@/lib/api-auth"
import { normalizeHiddenModules, parseHiddenModulesInput, roleIgnoresModuleMask } from "@/lib/user-module-access"
import { effectiveSettingsSections, normalizeSettingsSections } from "@/lib/settings-sections"
import { isWholePhoneNumber } from "@/lib/phone-countries"
import { mayManageAccount, PLATFORM_ADMIN_PROTECTED } from "@/lib/platform-admin-protection"

/**
 * The organization's other working administrators. A change that leaves none —
 * the last admin demoted, switched off or deleted — leaves nobody who can open
 * Settings, give access back or create a user, and nothing inside the tenant
 * can undo it (owner, 2026-11-07, audit of «Пользователи»).
 */
async function otherActiveAdmins(orgId: string, userId: string): Promise<number> {
  return prisma.user.count({
    where: { organizationId: orgId, role: "admin", isActive: true, anonymizedAt: null, id: { not: userId } },
  })
}
const LAST_ADMIN_ERROR = {
  error: "This is the organization's last active administrator. Make someone else an administrator first.",
  code: "LAST_ADMIN",
} as const

const updateUserSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  email: z.string().trim().toLowerCase().max(320).email().optional(),
  // Any non-empty string; the actual allow-list is validated per-org against
  // the org's configured roles (see getAssignableRoleIds) because custom roles
  // are not known at schema-definition time. A fixed enum here was the bug that
  // blocked editing users holding built-in roles like "marketing"/"finance".
  role: z.string().min(1).max(50).optional(),
  // Voice control. Lives on this admin-gated route ("settings"/"write") rather
  // than in user preferences on purpose: preferences are written by their own
  // owner, so a self-service flag would let any member switch on a surface that
  // reads the whole organisation aloud. Granting it stays an admin action.
  voiceEnabled: z.boolean().optional(),
  // The boards' «Hesabatlar» tab closed for this person (board-reports-access.ts).
  boardReportsHidden: z.boolean().optional(),
  // E.164-ish: '+' followed by 7-15 digits. Allow null (clearing the field)
  // and empty string (coerced to null below).
  phone: z
    .string()
    .max(50)
    .refine((v) => v === "" || isWholePhoneNumber(v), {
      message: "Phone must be in international format (+ and 7-15 digits, e.g. +994501234567)",
    })
    .transform((value) => value === "" ? null : value)
    .nullable()
    .optional(),
  department: z.string().max(100).nullable().optional(),
  /** «Rəhbəri»: the first to decide this person's requests (lib/requests). */
  managerId: z.string().min(1).max(64).nullable().optional(),
  isActive: z.boolean().optional(),
  resetTotp: z.boolean().optional(),
  resetSms: z.boolean().optional(),
  require2fa: z.boolean().optional(),
  skills: z.array(z.string()).optional(),
  maxTickets: z.number().int().min(1).max(100).optional(),
  isAvailable: z.boolean().optional(),
  preferredLanguage: z.enum(["ru", "en", "az"]).nullable().optional(),
  // Modules hidden from this person. Admin-set for the same reason as
  // voiceEnabled: a self-service list would let anyone un-hide what an admin
  // hid. The ids are validated against the hideable catalog below.
  hiddenModules: z.array(z.string().max(50)).max(50).optional(),
  /** Omni-channel numbers and pages hidden from this person (lib/inbox/channel-access). */
  hiddenChannelConfigIds: z.array(z.string().min(1).max(64)).max(200).optional(),
  /** Sections of Settings handed to this person without the admin role (lib/settings-sections). */
  settingsSections: z.array(z.string().max(50)).max(20).optional(),
})

export const GET = withRlsSessionAuth(async (_req: NextRequest, session, { params }: { params: Promise<{ id: string }> }) => {
  if (!checkPermission(session.role, "users", "read")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  }

  const orgId = session.orgId
  const { id } = await params

  try {
    const user = await prisma.user.findFirst({
      where: { id, organizationId: orgId },
      select: isAdmin(session.role) ? USER_ADMIN_SELECT : USER_ROSTER_SELECT,
    })
    if (!user) return NextResponse.json({ error: "User not found" }, { status: 404 })
    return NextResponse.json({ success: true, data: user })
  } catch (e) {
    console.error("Users API error:", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const PUT = withRlsSessionAuth(async (req: NextRequest, authResult, { params }: { params: Promise<{ id: string }> }) => {
  if (!checkPermission(authResult.role, "settings", "write")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  }
  if (authResult.role !== "superadmin" && !(await orgHasModule(authResult.orgId, "settings"))) {
    return moduleDisabledResponse("settings")
  }

  const orgId = authResult.orgId
  const { id } = await params

  const body = await req.json()
  if (body && typeof body === "object" && "password" in body) {
    return NextResponse.json(
      { error: "Password resets must use the dedicated reset-password action." },
      { status: 400 },
    )
  }
  const parsed = updateUserSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })

  try {
    // Verify user belongs to org
    const existing = await prisma.user.findFirst({
      where: { id, organizationId: orgId },
    })
    if (!existing) return NextResponse.json({ error: "User not found" }, { status: 404 })
    if (!mayManageAccount(authResult.role, existing.role, existing)) {
      return NextResponse.json(PLATFORM_ADMIN_PROTECTED, { status: 403 })
    }
    // A name is not an e-mail address (src/lib/user-name.ts). Only a CHANGED name is refused: a card whose
    // name already is one can still be saved for its other fields — and given its real name back.
    if (parsed.data.name !== undefined && parsed.data.name !== existing.name && nameLooksLikeEmail(parsed.data.name)) {
      return NextResponse.json({ error: "A name cannot be an e-mail address", code: NAME_IS_EMAIL }, { status: 400 })
    }

    // An outside reviewer's login is governed by its grant (end date, sections,
    // journal) in /api/v1/reviewer-access. Editing it here could turn a 30-day
    // read-only access into a permanent account, so this screen does not.
    if (existing.role === "reviewer") {
      return NextResponse.json(
        { error: "Reviewer access is managed in the reviewer panel", code: "REVIEWER_MANAGED_ELSEWHERE" },
        { status: 409 },
      )
    }

    // An administrator switching their own account off is locked out at once,
    // with nobody necessarily left to switch it back on.
    if (parsed.data.isActive === false && existing.isActive && id === authResult.userId) {
      return NextResponse.json(
        { error: "You cannot deactivate your own account", code: "SELF_DEACTIVATE" },
        { status: 409 },
      )
    }
    const losesAdmin = existing.role === "admin" && existing.isActive && !existing.anonymizedAt && (
      (parsed.data.role !== undefined && parsed.data.role !== "admin")
      || parsed.data.isActive === false
    )
    if (losesAdmin && await otherActiveAdmins(orgId, id) === 0) {
      return NextResponse.json(LAST_ADMIN_ERROR, { status: 409 })
    }

    // A role is checked only when it CHANGES, so the phone or the name of somebody who already holds a role the
    // organization no longer has can still be edited.
    const givenRole = parsed.data.role !== undefined && parsed.data.role !== existing.role ? parsed.data.role : null
    const roleSettings = givenRole
      ? (await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }))?.settings ?? null
      : null
    if (givenRole && !roleMayBeGiven(givenRole, roleSettings)) {
      return NextResponse.json({ error: `Role "${givenRole}" is not assignable: it is not a role of this organization`, code: "ROLE_UNKNOWN" }, { status: 400 })
    }

    // Check email uniqueness if changing
    if (parsed.data.email && parsed.data.email !== existing.email) {
      const dup = await prisma.user.findFirst({
        where: { organizationId: orgId, email: parsed.data.email, id: { not: id } },
      })
      if (dup) return NextResponse.json({ error: "Email already in use", code: "EMAIL_TAKEN" }, { status: 409 })
    }

    if (parsed.data.managerId && parsed.data.managerId !== existing.managerId) {
      const manager = parsed.data.managerId === id ? null : await prisma.user.findFirst({
        where: { id: parsed.data.managerId, organizationId: orgId, isActive: true, anonymizedAt: null, role: { not: "reviewer" } },
        select: { id: true },
      })
      if (!manager) return NextResponse.json({ error: "Choose a working colleague as the manager", code: "MANAGER_INVALID" }, { status: 400 })
    }

    const updateData: Prisma.UserUpdateInput = {}
    if (parsed.data.name !== undefined) updateData.name = parsed.data.name
    if (parsed.data.email !== undefined) updateData.email = parsed.data.email
    if (parsed.data.role !== undefined) updateData.role = parsed.data.role
    if (parsed.data.phone !== undefined) updateData.phone = parsed.data.phone
    if (parsed.data.department !== undefined) updateData.department = parsed.data.department
    if (parsed.data.managerId !== undefined) updateData.manager = parsed.data.managerId ? { connect: { id: parsed.data.managerId } } : { disconnect: true }
    if (parsed.data.isActive !== undefined) updateData.isActive = parsed.data.isActive
    // Admin can reset user's 2FA
    if (parsed.data.resetTotp === true) {
      updateData.totpEnabled = false
      updateData.totpSecret = null
      updateData.backupCodes = []
      updateData.require2fa = false
    }
    // Admin can reset user's SMS 2FA (for lost-phone recovery).
    // Keeps verifiedPhone on the record so user can re-enable without re-verifying.
    if (parsed.data.resetSms === true) {
      updateData.smsAuthEnabled = false
    }
    // Admin can toggle require2fa
    if (parsed.data.require2fa !== undefined) {
      updateData.require2fa = parsed.data.require2fa
    }
    // Skill-based routing fields
    if (parsed.data.skills !== undefined) updateData.skills = parsed.data.skills
    if (parsed.data.maxTickets !== undefined) updateData.maxTickets = parsed.data.maxTickets
    if (parsed.data.isAvailable !== undefined) updateData.isAvailable = parsed.data.isAvailable
    if (parsed.data.preferredLanguage !== undefined) updateData.preferredLanguage = parsed.data.preferredLanguage

    // Role, activation and MFA changes alter what an already-issued cookie is
    // allowed to do. Advance the same credential epoch used by Auth.js so all
    // existing sessions are revoked and the next login re-evaluates the fresh
    // role/MFA setup. This also closes the manager→admin promotion window where
    // a previously verified non-MFA session could inherit admin permissions.
    const securityStateChanged =
      (parsed.data.role !== undefined && parsed.data.role !== existing.role)
      || (parsed.data.isActive !== undefined && parsed.data.isActive !== existing.isActive)
      || parsed.data.resetTotp === true
      || parsed.data.resetSms === true
      || (parsed.data.require2fa !== undefined && parsed.data.require2fa !== existing.require2fa)
    if (securityStateChanged) updateData.passwordChangedAt = new Date()

    // Module visibility. A promotion to admin clears the list (admins are never
    // restricted, and a stored list would come back to life on a later
    // demotion); a change between two ordinary roles keeps what was set.
    const nextRole = parsed.data.role ?? existing.role
    if (parsed.data.hiddenModules !== undefined) {
      const nextHiddenModules = parseHiddenModulesInput(nextRole, parsed.data.hiddenModules)
      if (!nextHiddenModules) {
        return NextResponse.json({ error: "Unknown module in hiddenModules" }, { status: 400 })
      }
      // The form re-sends the list on every save; an unchanged one is not a
      // change and must not leave an audit entry saying it was.
      const currentHiddenModules = normalizeHiddenModules(existing.hiddenModules)
      if (nextHiddenModules.join() !== currentHiddenModules.join()) {
        updateData.hiddenModules = nextHiddenModules
      }
    } else if (
      nextRole !== existing.role
      && roleIgnoresModuleMask(nextRole)
      && normalizeHiddenModules(existing.hiddenModules).length > 0
    ) {
      updateData.hiddenModules = []
    }

    // What the role brings with it: its own modules open, and the HR grant comes and goes with «Kadr».
    if (givenRole) {
      const grants = grantsOfRole({
        from: existing.role, to: givenRole, roleAccess: readRoleAccess(roleSettings),
        hiddenModules: updateData.hiddenModules ?? existing.hiddenModules,
      })
      if (grants.hiddenModules.join() !== normalizeHiddenModules(existing.hiddenModules).join()) updateData.hiddenModules = grants.hiddenModules
      else delete updateData.hiddenModules
      if (grants.mtmAttendanceAll !== undefined) updateData.mtmAttendanceAll = grants.mtmAttendanceAll
    }

    // Numbers and pages of the inbox hidden from this person. Only this organization's own channels
    // are accepted; an admin is never narrowed, so a promotion clears the list like the module mask.
    if (parsed.data.hiddenChannelConfigIds !== undefined && !roleIgnoresModuleMask(nextRole)) {
      const requested = Array.from(new Set(parsed.data.hiddenChannelConfigIds)).sort()
      const known = requested.length
        ? await prisma.channelConfig.count({ where: { organizationId: orgId, id: { in: requested } } })
        : 0
      if (known !== requested.length) {
        return NextResponse.json({ error: "Unknown channel in hiddenChannelConfigIds" }, { status: 400 })
      }
      if (requested.join() !== [...(existing.hiddenChannelConfigIds ?? [])].sort().join()) {
        updateData.hiddenChannelConfigIds = requested
      }
    } else if (roleIgnoresModuleMask(nextRole) && (existing.hiddenChannelConfigIds ?? []).length > 0) {
      updateData.hiddenChannelConfigIds = []
    }

    // Sections of Settings ticked for this person. Only catalog ids are accepted;
    // a role a tick means nothing to (admin, reviewer) keeps none, so a later
    // demotion does not bring an old list back to life.
    const currentSettingsSections = normalizeSettingsSections(existing.settingsSections)
    if (parsed.data.settingsSections !== undefined) {
      const requested = normalizeSettingsSections(parsed.data.settingsSections)
      if (new Set(parsed.data.settingsSections).size !== requested.length) {
        return NextResponse.json({ error: "Unknown section in settingsSections" }, { status: 400 })
      }
      const next = effectiveSettingsSections(nextRole, requested)
      if (next.join() !== currentSettingsSections.join()) updateData.settingsSections = next
    } else if (currentSettingsSections.length > 0 && effectiveSettingsSections(nextRole, currentSettingsSections).length === 0) {
      updateData.settingsSections = []
    }

    // Voice control. Only ever set here, by a caller holding settings/write —
    // the gate re-checks the org entitlement and the role on every session, so
    // this flag says "switched on", not "allowed".
    if (parsed.data.voiceEnabled !== undefined) updateData.voiceEnabled = parsed.data.voiceEnabled
    if (parsed.data.boardReportsHidden !== undefined) updateData.boardReportsHidden = parsed.data.boardReportsHidden

    const save = async (client: Pick<Prisma.TransactionClient, "user">, before: typeof existing, tx?: Prisma.TransactionClient) => {
      const user = await client.user.update({
        where: { id },
        data: updateData,
        select: {
          id: true, name: true, email: true, role: true, voiceEnabled: true, hiddenModules: true, hiddenChannelConfigIds: true, settingsSections: true,
          boardReportsHidden: true,
          phone: true, department: true, isActive: true, totpEnabled: true, require2fa: true,
          smsAuthEnabled: true, verifiedPhone: true,
          skills: true, maxTickets: true, isAvailable: true, preferredLanguage: true, createdAt: true,
        },
      })

      const auditableFields = [
        "name", "email", "role", "phone", "department", "isActive",
        "require2fa", "skills", "maxTickets", "isAvailable", "preferredLanguage",
      ] as const
      const oldValue: Record<string, unknown> = {}
      const newValue: Record<string, unknown> = {}
      for (const field of auditableFields) {
        if (parsed.data[field] !== undefined) {
          oldValue[field] = before[field]
          newValue[field] = parsed.data[field]
        }
      }
      if (parsed.data.resetTotp === true) {
        oldValue.totpEnabled = before.totpEnabled
        newValue.totpEnabled = false
      }
      if (parsed.data.resetSms === true) {
        oldValue.smsAuthEnabled = before.smsAuthEnabled
        newValue.smsAuthEnabled = false
      }
      if (updateData.hiddenModules !== undefined) {
        oldValue.hiddenModules = before.hiddenModules
        newValue.hiddenModules = user.hiddenModules
      }
      if (updateData.hiddenChannelConfigIds !== undefined) {
        oldValue.hiddenChannelConfigIds = before.hiddenChannelConfigIds
        newValue.hiddenChannelConfigIds = user.hiddenChannelConfigIds
      }
      if (updateData.settingsSections !== undefined) {
        oldValue.settingsSections = before.settingsSections
        newValue.settingsSections = user.settingsSections
      }
      if (updateData.boardReportsHidden !== undefined && before.boardReportsHidden !== user.boardReportsHidden) {
        oldValue.boardReportsHidden = before.boardReportsHidden
        newValue.boardReportsHidden = user.boardReportsHidden
      }
      if (securityStateChanged) newValue.sessionsInvalidated = true

      const activityChanged = parsed.data.isActive !== undefined
        && parsed.data.isActive !== before.isActive
      const auditAction = activityChanged
        ? (parsed.data.isActive ? "user_activated" : "user_deactivated")
        : "user_updated"
      const detail = { userId: authResult.userId, oldValue, newValue }
      if (tx) await logAudit(orgId, auditAction, "user", user.id, user.email, detail, tx)
      else await logAudit(orgId, auditAction, "user", user.id, user.email, detail)
      return user
    }
    let user: Awaited<ReturnType<typeof save>>
    if (parsed.data.phone === undefined) user = await save(prisma, existing)
    else {
      const result = await runWithTenant(orgId, () => withLegacyCredentialMaintenance(prisma, orgId,
        [{ kind: "USER", userId: id }], async tx => {
          const fresh = await tx.user.findFirst({ where: { id, organizationId: orgId } })
          if (!fresh) throw new IdentityRegistryError("IDENTITY_LEGACY_CONTACT_CHANGED")
          // A concurrent role/phone or ordinary ORM update needs a new admin
          // decision, rather than applying the stale form to another state.
          if (fresh.role !== existing.role || fresh.phone !== existing.phone || fresh.isActive !== existing.isActive
            || fresh.updatedAt?.getTime() !== existing.updatedAt?.getTime()) {
            throw new IdentityRegistryError("IDENTITY_LEGACY_CONTACT_CHANGED")
          }
          if (parsed.data.phone && await readLegacyPhoneAssignmentBoundaryInTransaction(tx, orgId, parsed.data.phone) !== "LEGACY") {
            throw new IdentityRegistryError("IDENTITY_CREDENTIAL_FLOW_REQUIRED")
          }
          return save(tx, fresh, tx)
        }))
      if (!result.allowed) throw new IdentityRegistryError("IDENTITY_CREDENTIAL_FLOW_REQUIRED")
      user = result.value
    }

    return NextResponse.json({ success: true, data: user })
  } catch (e) {
    if (e instanceof IdentityRegistryError && ["IDENTITY_CREDENTIAL_FLOW_REQUIRED", "IDENTITY_LEGACY_CONTACT_CHANGED"].includes(e.code)) {
      return NextResponse.json({ code: e.code, error: e.code === "IDENTITY_CREDENTIAL_FLOW_REQUIRED"
        ? "Use the current credential management flow for this account" : "The user changed; refresh and retry" }, { status: 409 })
    }
    const conflict = attendanceIdentityConflictResponse(e)
    if (conflict) return conflict
    console.error("Users API error:", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const DELETE = withRlsSessionAuth(async (_req: NextRequest, authResult, { params }: { params: Promise<{ id: string }> }) => {
  if (!checkPermission(authResult.role, "settings", "delete")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  }
  if (authResult.role !== "superadmin" && !(await orgHasModule(authResult.orgId, "settings"))) {
    return moduleDisabledResponse("settings")
  }

  const orgId = authResult.orgId
  const { id } = await params

  try {
    const user = await prisma.user.findFirst({
      where: { id, organizationId: orgId },
    })
    if (!user) return NextResponse.json({ error: "User not found" }, { status: 404 })
    if (user.anonymizedAt) return NextResponse.json({ error: "User not found" }, { status: 404 })
    if (!mayManageAccount(authResult.role, user.role, user)) {
      return NextResponse.json(PLATFORM_ADMIN_PROTECTED, { status: 403 })
    }
    // Deleting is anonymizing, and it cannot be undone: an administrator who
    // clicks their own row would erase their own login and hand their work to
    // themselves.
    if (id === authResult.userId) {
      return NextResponse.json({ error: "You cannot delete your own account", code: "SELF_DELETE" }, { status: 409 })
    }
    if (user.role === "admin" && user.isActive && await otherActiveAdmins(orgId, id) === 0) {
      return NextResponse.json(LAST_ADMIN_ERROR, { status: 409 })
    }

    // Не `delete`. Пользователя нельзя удалить физически: на него ссылаются
    // четыре таблицы под триггером «только добавление»
    // (forecast_snapshots, compliance_audit_log, entitlement_audit_events,
    // pipeline_stage_transitions), а связи объявлены `onDelete: SetNull` —
    // то есть удаление обязано их ОБНОВИТЬ, и триггер это отвергает.
    // Админ видел «Internal server error», причина в лог не выходила.
    // Подробнее и о том, почему обход триггера был бы хуже — в
    // `src/lib/user-anonymization.ts`.
    // Обезличивание и передача работы — одной транзакцией. Порознь можно
    // получить обезличенного владельца с непереданными сделками: строка уже
    // надгробие, а работа всё ещё закреплена за ним и не видна никому.
    // Словарь стадий читаем ДО транзакции: он делает три собственных запроса,
    // и внутри `$transaction` это было бы второе соединение при открытой
    // транзакции. Хелпер и сам просит звать его раз на запрос.
    const { closedStages } = await orgStageVocabulary(orgId)

    const handover = await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: buildUserAnonymizationData(id),
      })
      // The sign-in number on this person's employee card goes with the user: it is how the
      // mobile app finds a person, and left there it signed the number's next holder into a
      // dead card (Zeytun, 2026-11-19). The card itself — personnel number, history — stays.
      await tx.mtmAgent.updateMany({
        where: { organizationId: orgId, userId: id, phone: { not: null } },
        data: { phone: null },
      })
      // Their conversations with Da Vinci were theirs alone (src/lib/ai/conversations.ts): nobody inherits them.
      await tx.davinciConversation.deleteMany({ where: { organizationId: orgId, userId: id } })
      // Получатель — администратор, выполняющий удаление. Линии подчинения в
      // модели нет (у User нет ни managerId, ни divisionId), вычислить
      // «руководителя» не из чего, а придумывать его — гадание.
      return handOverOpenWork(tx, {
        orgId,
        fromUserId: id,
        toUserId: authResult.userId,
        closedStages,
      })
    })

    // Счётчик возвращается, чтобы админ увидел, что именно к нему перешло:
    // молчаливая передача десятков сделок — это сюрприз, а не удобство.
    return NextResponse.json({ success: true, handover })
  } catch (e) {
    console.error("Users API error:", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
