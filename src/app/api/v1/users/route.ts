import { NextResponse } from "next/server"
import { z } from "zod"
import { logAudit, prisma } from "@/lib/prisma"
import { attendanceIdentityConflictResponse } from "@/lib/mtm/attendance-identity-error"
import { checkUserLimit } from "@/lib/plan-limits"
import bcrypt from "bcryptjs"
import { withRlsAuth, withRlsSessionAuth } from "@/lib/with-rls"
import { roleMayBeGiven } from "@/lib/org-roles"
import { readRoleAccess } from "@/lib/role-access"
import { grantsOfRole } from "@/lib/role-grants"
import { checkPermission, isAdmin } from "@/lib/permissions"
import { moduleDisabledResponse, orgHasModule } from "@/lib/api-auth"
import { passwordPolicyError } from "@/lib/password-policy"
import { nameLooksLikeEmail } from "@/lib/user-name"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { USER_ADMIN_SELECT, USER_ROSTER_SELECT } from "@/lib/user-directory-projection"
import { effectiveHiddenChannels, parseHiddenModulesInput, peopleListModule } from "@/lib/user-module-access"
import { idsOpeningModule } from "@/lib/module-people"
import { effectiveSettingsSections, normalizeSettingsSections } from "@/lib/settings-sections"
import { ASSIGNABLE_FIELD_CARD_ROLES } from "@/lib/user-access-summary"
import { resolveMtmAgentAdministration } from "@/lib/mtm/agent-administration"
import { cardLeftByDeletedUser, createUserWithFieldCard, type FieldCardOnCreate } from "@/lib/mtm/user-field-card-on-create"
import { isWholePhoneNumber } from "@/lib/phone-countries"

const MAX_CREATE_USER_BODY_SIZE = 32 * 1024

const createUserSchema = z.object({
  // A name is not an e-mail address (src/lib/user-name.ts).
  name: z.string().trim().min(1).max(200).refine((name) => !nameLooksLikeEmail(name), "A name cannot be an e-mail address"),
  email: z.string().trim().toLowerCase().max(320).email(),
  password: z.string().max(72),
  role: z.string().trim().min(1).max(50).optional(),
  department: z.string().trim().max(100).nullable().optional(),
  /** «Rəhbəri»: the first to decide this person's requests (lib/requests). */
  managerId: z.string().min(1).max(64).nullable().optional(),
  phone: z
    .union([
      z.literal("").transform(() => null),
      z.string().refine(isWholePhoneNumber, {
        message: "Phone must be in international format (+ and 7-15 digits)",
      }),
      z.null(),
    ])
    .optional(),
  isActive: z.boolean().optional(),
  skills: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
  maxTickets: z.number().int().min(1).max(100).optional(),
  preferredLanguage: z.enum(["ru", "en", "az"]).nullable().optional(),
  // Modules hidden from this person; the ids are validated against the hideable
  // catalog below (see user-module-access.ts).
  hiddenModules: z.array(z.string().max(50)).max(50).optional(),
  // Sections of Settings handed to this person without the admin role (lib/settings-sections).
  settingsSections: z.array(z.string().max(50)).max(20).optional(),
  // Inbox numbers and pages hidden from this person (lib/inbox/channel-access) — the same ticks the
  // edit form sends. Missing here until 2026-11-12, so «İstifadəçi əlavə et» with those ticks failed
  // with «Unrecognized key: hiddenChannelConfigIds» (Zeytun, Togrul).
  hiddenChannelConfigIds: z.array(z.string().min(1).max(64)).max(200).optional(),
  // The employee card chosen under «Маршрут и поле» in the same form, linked in the same
  // transaction (lib/mtm/user-field-card-on-create). Sent as a second request until
  // 2026-11-19, which attendance refused for every choice but «no card».
  fieldCard: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("new"), role: z.enum(ASSIGNABLE_FIELD_CARD_ROLES) }).strict(),
    z.object({ kind: z.literal("existing"), id: z.string().min(1).max(64) }).strict(),
  ]).optional(),
}).strict()

// Reading the team roster is `users:read`, not `settings:read`. The two are
// separate permissions and always were; this route asked for the wrong one, so
// a manager — who holds `users:read` and needs it to hand a lead to another
// seller — got a 403 while a viewer, who reads everything by wildcard, did not.
//
// Writing users stays on `settings` below. Only the roster widened.
export const GET = withRlsAuth("users", "read", async (req, authResult) => {
  const orgId = authResult.orgId

  // Who is on the team, versus the state of everyone's account. The second set
  // — whether a colleague has 2FA, the phone that verifies it, when they last
  // reset their password, how often they sign in — is administration, and the
  // roles newly admitted here asked for a name to assign work to. So they get
  // the roster; actual admin roles still get the whole administration record.
  // The viewer wildcard grants read access to ordinary modules, including
  // `settings`, but it must not turn a read-only viewer into an account-
  // security administrator. Only actual admin roles receive authentication
  // posture and personal phone metadata.
  // API keys intentionally carry a synthetic admin role so they can authorize
  // scoped machine operations. That role is not proof of a human administrator
  // and must never unlock authentication posture or personal phone metadata.
  // Exact provenance comparison is fail-closed for older/mocked AuthResult
  // values that do not yet carry principalType.
  const administrative = authResult.principalType === "session" && isAdmin(authResult.role)

  // `?module=<id>`: a section's people list — only those who can open it (lib/module-people.ts).
  const peopleModule = peopleListModule(req?.url ? new URL(req.url).searchParams.get("module") : null)

  try {
    const opening = peopleModule ? await idsOpeningModule(prisma, orgId, peopleModule) : null
    const users = await prisma.user.findMany({
      // Обезличенных здесь быть не должно: для админа они удалены, и увидеть
      // в списке сотрудников строку «Удалённый пользователь» — это выглядеть
      // как несработавшее удаление. По `id` они по-прежнему разрешаются
      // (GET /users/[id]), потому что журналы соответствия на них ссылаются
      // и должны показывать субъекта, а не пустоту.
      // Outside reviewers are not team members: they are listed and managed
      // in their own panel (/api/v1/reviewer-access), never offered for work.
      where: { organizationId: orgId, anonymizedAt: null, platformSupport: false, role: { not: "reviewer" }, ...(opening ? { id: { in: opening } } : {}) },
      select: administrative ? USER_ADMIN_SELECT : USER_ROSTER_SELECT,
      orderBy: { name: "asc" },
    })

    return NextResponse.json({ success: true, data: users })
  } catch (e) {
    console.error("Users GET error:", e)
    return NextResponse.json({ error: "Failed to fetch users" }, { status: 500 })
  }
})

export const POST = withRlsSessionAuth(async (req, authResult) => {
  if (!checkPermission(authResult.role, "settings", "write")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  }
  if (authResult.role !== "superadmin" && !(await orgHasModule(authResult.orgId, "settings"))) {
    return moduleDisabledResponse("settings")
  }

  const orgId = authResult.orgId

  try {
    const requestBody = await readJsonRequestWithinLimit(req, MAX_CREATE_USER_BODY_SIZE)
    if (!requestBody.ok) {
      return NextResponse.json(
        { error: requestBody.reason === "too_large" ? "Request body too large" : "Invalid JSON body" },
        { status: requestBody.reason === "too_large" ? 413 : 400 },
      )
    }
    const parsed = createUserSchema.safeParse(requestBody.value)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }
    const {
      name,
      email,
      password,
      role,
      department,
      managerId,
      phone,
      isActive,
      skills,
      maxTickets,
      preferredLanguage,
      hiddenModules,
      settingsSections,
      hiddenChannelConfigIds,
      fieldCard,
    } = parsed.data

    const passwordError = passwordPolicyError(password)
    if (passwordError) return NextResponse.json({ error: passwordError, code: "PASSWORD_POLICY" }, { status: 400 })

    // Check plan user limit
    const limitCheck = await checkUserLimit(orgId)
    if (!limitCheck.allowed) {
      return NextResponse.json({ error: limitCheck.message }, { status: 403 })
    }

    // Check if email already exists in org
    const existing = await prisma.user.findFirst({
      where: { organizationId: orgId, email },
    })
    if (existing) {
      return NextResponse.json({ error: "User with this email already exists", code: "EMAIL_TAKEN" }, { status: 409 })
    }

    // Nobody named a role — the least of them. A role the organization does not have is refused, not turned into another.
    const resolvedRole = role || "viewer"
    const organization = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
    const settings = organization?.settings ?? null
    if (!roleMayBeGiven(resolvedRole, settings)) {
      return NextResponse.json({ error: `Role "${resolvedRole}" is not assignable: it is not a role of this organization`, code: "ROLE_UNKNOWN" }, { status: 400 })
    }

    const askedHiddenModules = parseHiddenModulesInput(resolvedRole, hiddenModules ?? [])
    if (!askedHiddenModules) {
      return NextResponse.json({ error: "Unknown module in hiddenModules" }, { status: 400 })
    }
    const grants = grantsOfRole({ from: null, to: resolvedRole, hiddenModules: askedHiddenModules, roleAccess: readRoleAccess(settings) })
    const resolvedHiddenModules = grants.hiddenModules

    const requestedSections = normalizeSettingsSections(settingsSections ?? [])
    if (new Set(settingsSections ?? []).size !== requestedSections.length) {
      return NextResponse.json({ error: "Unknown section in settingsSections" }, { status: 400 })
    }
    const resolvedSettingsSections = effectiveSettingsSections(resolvedRole, requestedSections)

    // Only this organization's own channels; an admin is never narrowed (as on edit).
    const requestedChannels = Array.from(new Set(hiddenChannelConfigIds ?? [])).sort()
    if (requestedChannels.length > 0) {
      const known = await prisma.channelConfig.count({ where: { organizationId: orgId, id: { in: requestedChannels } } })
      if (known !== requestedChannels.length) {
        return NextResponse.json({ error: "Unknown channel in hiddenChannelConfigIds" }, { status: 400 })
      }
    }
    const resolvedHiddenChannels = effectiveHiddenChannels(resolvedRole, requestedChannels)

    // Linking a card to a web login is MTM administration, as on «Сотрудники MTM».
    if (fieldCard) {
      const administration = await resolveMtmAgentAdministration(prisma, { orgId, session: authResult })
      if (administration.kind !== "organization") {
        return NextResponse.json({ error: "Web administrator access required", code: "MTM_AGENT_ADMIN_REQUIRED" }, { status: 403 })
      }
    }

    if (managerId && !(await prisma.user.findFirst({ where: { id: managerId, organizationId: orgId, isActive: true, anonymizedAt: null, role: { not: "reviewer" } }, select: { id: true } }))) {
      return NextResponse.json({ error: "Choose a working colleague as the manager", code: "MANAGER_INVALID" }, { status: 400 })
    }

    const passwordHash = await bcrypt.hash(password, 12)

    const userData = {
      organizationId: orgId,
      name,
      email,
      passwordHash,
      role: resolvedRole,
      department: department || null,
      phone: phone || null,
      isActive: isActive !== false,
      skills: skills || [],
      maxTickets: maxTickets || 10,
      preferredLanguage: preferredLanguage || null,
      ...(managerId ? { managerId } : {}),
      ...(grants.mtmAttendanceAll ? { mtmAttendanceAll: true } : {}),
      ...(resolvedHiddenModules.length > 0 ? { hiddenModules: resolvedHiddenModules } : {}),
      ...(resolvedSettingsSections.length > 0 ? { settingsSections: resolvedSettingsSections } : {}),
      ...(resolvedHiddenChannels.length > 0 ? { hiddenChannelConfigIds: resolvedHiddenChannels } : {}),
    }
    const userSelect = {
      id: true, name: true, email: true, role: true, hiddenModules: true, hiddenChannelConfigIds: true, settingsSections: true,
      phone: true, department: true, isActive: true, createdAt: true,
    } as const

    // No card chosen, but the number sits on the card of a deleted user: that is this person's
    // card (personnel number, history), and it comes back to them instead of a second one.
    const revived = fieldCard ? null : await cardLeftByDeletedUser(orgId, userData.phone)
    const cardChoice: FieldCardOnCreate | undefined = fieldCard ?? (revived ? { kind: "existing", id: revived } : undefined)

    let user
    if (cardChoice) {
      const created = await createUserWithFieldCard({
        organizationId: orgId, fieldCard: cardChoice, name, active: userData.isActive, req,
        createInactiveUser: (tx) => tx.user.create({ data: { ...userData, isActive: false }, select: userSelect }),
      })
      if (!created.ok) {
        const error = created.code === "FIELD_CARD_UNAVAILABLE"
          ? "The chosen employee card is no longer free. Reopen the form and choose again."
          : created.code === "MTM_AGENT_CODE_TAKEN" ? "Could not give the new card a code. Try again."
          : "Use the current credential management flow for this card"
        return NextResponse.json({ error, code: created.code }, { status: 409 })
      }
      user = { ...created.user, isActive: userData.isActive }
    } else {
      user = await prisma.user.create({ data: userData, select: userSelect })
    }

    await logAudit(orgId, "user_created", "user", user.id, user.email, {
      userId: authResult.userId,
      newValue: {
        name: user.name,
        email: user.email,
        role: user.role,
        isActive: user.isActive,
        hiddenModules: user.hiddenModules,
        hiddenChannelConfigIds: user.hiddenChannelConfigIds,
        settingsSections: user.settingsSections,
      },
    })

    return NextResponse.json({ success: true, data: user }, { status: 201 })
  } catch (e) {
    const conflict = attendanceIdentityConflictResponse(e)
    if (conflict) return conflict
    console.error("Users POST error:", e)
    return NextResponse.json({ error: "Failed to create user" }, { status: 500 })
  }
})
