"use client"

import { grantsOfRole } from "@/lib/role-grants"
import { useEffect, useState } from "react"
import Link from "next/link"
import { signOut, useSession } from "next-auth/react"
import { AlertTriangle, KeyRound, Loader2 } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"
import { UserChannelAccess } from "@/components/settings/user-channel-access"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PhoneInput } from "@/components/ui/phone-input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Dialog, DialogHeader, DialogTitle, DialogContent, DialogFooter } from "@/components/ui/dialog"
import { isSessionExpiredResponse } from "@/lib/session-expired"
import { signOutCallbackUrl } from "@/lib/tenant-domain"
import {
  PasswordActions,
  PasswordInput,
  PasswordRules,
  generateTemporaryPassword,
  passwordIsAcceptable,
} from "@/components/settings/password-field"
import { accessibleNavItems, orgFromSession } from "@/lib/nav-items"
import {
  roleIgnoresModuleMask,
  NEW_USER_HIDDEN_MODULES,
  tenantHideableModules,
  USER_HIDEABLE_MODULE_IDS,
} from "@/lib/user-module-access"
import { userModuleOptions } from "@/lib/user-module-options"
import { effectiveSettingsSections, SETTINGS_SECTION_IDS, SETTINGS_SECTIONS } from "@/lib/settings-sections"
import {
  ASSIGNABLE_FIELD_CARD_ROLES,
  defaultFieldCardRole,
  fieldAccessOutcome,
  moduleAccessOutcome,
  settingsAccessOutcome,
  type AccessLevel,
} from "@/lib/user-access-summary"
import { isWholePhoneNumber } from "@/lib/phone-countries"

/**
 * The user card and the password reset — the two windows «Ayarlar → İstifadəçilər» opens on a
 * person, and «Komandalar və istifadəçilər» opens on the same person (owner, 2026-12-03: «тут нет
 * функции редактировать пользователя … сбросить пароль», mock — «Давай»). One copy, so what one
 * page changes the other shows, and a rule added to the card holds on both.
 */

export interface User extends Record<string, unknown> {
  id: string
  name: string
  email: string
  role: string
  phone: string | null
  department: string | null
  managerId?: string | null
  isActive: boolean
  lastLogin: string | null
  passwordChangedAt: string | null
  loginCount: number
  totpEnabled: boolean
  require2fa: boolean
  voiceEnabled?: boolean
  boardReportsHidden?: boolean
  hiddenModules?: string[]
  hiddenChannelConfigIds?: string[]
  settingsSections?: string[]
  smsAuthEnabled: boolean
  verifiedPhone: string | null
  skills: string[]
  maxTickets: number
  isAvailable: boolean
  preferredLanguage: string | null
  createdAt: string
}

export interface RoleConfig {
  id: string
  name: string
  color: string
  isSystem: boolean
  // Set by GET /settings/roles: false for roles the permission engine does not
  // enforce (deny-all). Such roles are hidden from the assignment dropdown.
  assignable?: boolean
}



interface UserFormData {
  name: string
  email: string
  password: string
  role: string
  phone: string
  department: string
  managerId: string
  isActive: boolean
  maxTickets: number
  preferredLanguage: string
  hiddenModules: string[]
  hiddenChannelConfigIds: string[]
  settingsSections: string[]
}

type UserPayload = {
  name: string
  email: string
  role: string
  phone: string | null
  department: string | null
  managerId?: string | null
  isActive: boolean
  maxTickets: number
  preferredLanguage: string | null
  hiddenModules: string[]
  hiddenChannelConfigIds?: string[]
  settingsSections: string[]
  password?: string
  // Create only: the card chosen under «Маршрут и поле», linked in the same request.
  fieldCard?: { kind: "new"; role: string } | { kind: "existing"; id: string }
}

export const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error)

type ChannelOption = { id: string; channelType: string | null; name: string | null; number: string | null; numberIsMetaId: boolean }

// E.164: "+", a non-zero digit, then 6–14 more. The same pattern the API checks,
// so the red border while typing and the refusal on save never disagree.
const PHONE_PATTERN = { test: isWholePhoneNumber }

type Translate = ReturnType<typeof useTranslations>
/**
 * The API answers in English; a refusal it names with a `code` the admin reads
 * in their own language instead (an «Email already in use» on an Azerbaijani
 * screen is the sort of thing this page used to show).
 */
export function apiErrorText(tu: Translate, json: { error?: unknown; code?: unknown } | null, fallback: string): string {
  const code = typeof json?.code === "string" ? json.code : ""
  if (code && tu.has(`error_${code}`)) return tu(`error_${code}` as never)
  return typeof json?.error === "string" && json.error ? json.error : fallback
}

/** An employee card as GET /api/v1/mtm/agents lists it — the fields the user card reads. */
interface FieldCard {
  id: string
  name: string
  role: string
  status: string
  userId: string | null
  createdAt: string
}
const FIELD_CARD_NONE = "none"
const FIELD_CARD_NEW = "new"
type AssignableFieldRole = typeof ASSIGNABLE_FIELD_CARD_ROLES[number]

// Colour only backs the words up: every outcome is spelled out in the badge.
const ACCESS_OUTCOME_STYLE: Record<AccessLevel | "hidden" | "mixed", string> = {
  full: "text-green-700 dark:text-green-400 bg-green-50 dark:bg-green-900/20",
  edit: "text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/20",
  view: "text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20",
  mixed: "text-foreground bg-muted",
  none: "text-muted-foreground bg-muted",
  hidden: "text-muted-foreground bg-muted",
}

type Loc = "en" | "ru" | "az"
const USER_FORM_COPY: Record<Loc, Record<string, string>> = {
  en: {
    emailHint: "Used for login and notifications. Changing it changes where this user signs in.",
    passwordCreateHint: "Set a temporary password and pass it to the person. They can change it after signing in.",
    passwordEditHint: "Leave blank to keep the current password. Fill only when resetting access.",
    passwordEditPlaceholder: "Leave blank to keep current password",
    roleHint: "The role decides what this person may do in each module. Viewer only looks.",
    departmentHint: "Optional. Helps filter users and understand team ownership.",
    activeHint: "Inactive users cannot log in, but their historical records remain assigned.",
    maxTicketsHint: "How many open tickets may be assigned to this person at once.",
  },
  ru: {
    emailHint: "Используется для входа и уведомлений. Изменение email меняет адрес входа пользователя.",
    passwordCreateHint: "Задайте временный пароль и передайте его сотруднику. После входа он сможет его сменить.",
    passwordEditHint: "Оставьте пустым, чтобы сохранить текущий пароль. Заполняйте только для сброса доступа.",
    passwordEditPlaceholder: "Оставьте пустым, чтобы не менять пароль",
    roleHint: "Роль решает, что человек может делать в каждом модуле. «Наблюдатель» только смотрит.",
    departmentHint: "Необязательно. Помогает фильтровать пользователей и понимать принадлежность к команде.",
    activeHint: "Неактивные пользователи не могут войти, но исторические записи остаются за ними.",
    maxTicketsHint: "Сколько открытых тикетов можно назначить этому человеку одновременно.",
  },
  az: {
    emailHint: "Giriş və bildirişlər üçün istifadə olunur. Email dəyişəndə istifadəçinin giriş ünvanı da dəyişir.",
    passwordCreateHint: "Müvəqqəti şifrə təyin edib əməkdaşa verin. Daxil olduqdan sonra onu dəyişə bilər.",
    passwordEditHint: "Cari şifrə qalsınsa boş saxlayın. Yalnız girişi sıfırlamaq üçün doldurun.",
    passwordEditPlaceholder: "Şifrəni dəyişməmək üçün boş saxlayın",
    roleHint: "Rol bu şəxsin hər modulda nə edə biləcəyini müəyyən edir. «Müşahidəçi» yalnız baxır.",
    departmentHint: "İstəyə bağlıdır. İstifadəçiləri filterləməyə və komanda sahibliklərini anlamağa kömək edir.",
    activeHint: "Deaktiv istifadəçilər daxil ola bilməz, amma tarixi qeydlər onlara bağlı qalır.",
    maxTicketsHint: "Bu şəxsə eyni anda təyin edilə biləcək açıq tiketlərin sayı.",
  },
}

/** Card roles that open Personnel without the HR grant (lib/mtm/attendance-access.ts). */
const PERSONNEL_CARD_ROLES = new Set(["ADMIN", "MANAGER", "SUPERVISOR"])

/** The Personnel HR-grant rows matching a name; null when the section is off or refused. */
async function readHrRow(name: string, orgId?: string): Promise<Array<{ id: string; allEmployees: boolean; version: string }> | null> {
  const res = await fetch(`/api/v1/mtm/attendance/access?${new URLSearchParams({ search: name })}`, {
    cache: "no-store", headers: orgId ? { "x-organization-id": orgId } : undefined,
  })
  if (!res.ok) return null
  const json = await res.json().catch(() => null)
  return Array.isArray(json?.data?.users) ? json.data.users : null
}

export function UserFormDialog({
  open, onOpenChange, onSaved, editUser, orgId, availableRoles,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void
  editUser?: User
  orgId?: string
  availableRoles: RoleConfig[]
}) {
  const isEdit = !!editUser
  const tc = useTranslations("common")
  const ts = useTranslations("settings")
  const tu = useTranslations("settingsUsers")
  const locale = (useLocale() as Loc) || "en"
  const c = USER_FORM_COPY[locale] ?? USER_FORM_COPY.en
  const [form, setForm] = useState<UserFormData>({
    name: "", email: "", password: "", role: "viewer",
    phone: "", department: "", managerId: "", isActive: true,
    maxTickets: 20, preferredLanguage: "", hiddenModules: [...NEW_USER_HIDDEN_MODULES], hiddenChannelConfigIds: [], settingsSections: [],
  })
  // Modules the tenant has, as the sidebar names them. Read off the admin's own
  // session: admins are never restricted, so theirs is the tenant's full set.
  const { data: session } = useSession()
  const tn = useTranslations("nav")
  // Not memoized: the session object changes identity on every refetch, so a
  // memo keyed on it would recompute anyway, and the list is a dozen entries.
  const sessionUser = session?.user
  const moduleOptions = userModuleOptions(
    sessionUser?.role === "superadmin"
      ? USER_HIDEABLE_MODULE_IDS
      : tenantHideableModules(orgFromSession(sessionUser)),
    (key) => tn(key as never),
  )
  const moduleMaskIgnored = roleIgnoresModuleMask(form.role)
  // The ticks follow the role as the server will set them: a storekeeper's card opens the warehouse.
  const chooseRole = (role: string) => setForm((f) => {
    if (roleIgnoresModuleMask(role)) return { ...f, role }
    const left: readonly string[] = grantsOfRole({ from: f.role, to: role, hiddenModules: f.hiddenModules, roleAccess: sessionUser?.roleAccess ?? {} }).hiddenModules
    return { ...f, role, hiddenModules: f.hiddenModules.filter((id) => left.includes(id)) }
  })
  // Route & Field has a third setting besides the role and the tick: the
  // employee card linked to this login. Without one, a non-admin is refused by
  // every list that shows a team's work — and until this control existed there
  // was no screen where an admin could link the two.
  const tenantHasField = moduleOptions.some((option) => option.id === "mtm")
  const tenantHasPersonnel = moduleOptions.some((option) => option.id === "personnel")
  // «Rəhbəri» — who decides this person's requests first (section «Sorğular»).
  const [colleagues, setColleagues] = useState<Array<{ id: string; name: string }> | null>(null)
  const [fieldCards, setFieldCards] = useState<FieldCard[] | null>(null)
  const [fieldCardsFailed, setFieldCardsFailed] = useState(false)
  // null = the admin has not chosen yet, so the form shows the default: the
  // card this login already has, or — for a manager without one — a new card
  // over the whole organization (see defaultFieldCardRole).
  const [fieldCardPick, setFieldCardPick] = useState<string | null>(null)
  const [fieldRolePick, setFieldRolePick] = useState<AssignableFieldRole | null>(null)
  const editUserId = editUser?.id
  // The card this login acts as today: its oldest ACTIVE one, as resolveMtmRouteActor picks.
  const linkedFieldCard = (fieldCards ?? [])
    .filter((card) => editUserId && card.userId === editUserId && card.status === "ACTIVE")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0] ?? null
  const fieldCardOptions = (fieldCards ?? []).filter((card) =>
    card.status === "ACTIVE" && (card.userId === null || card.id === linkedFieldCard?.id))
  const fieldCardChoice = fieldCardPick
    ?? linkedFieldCard?.id
    ?? (form.role === "manager" ? FIELD_CARD_NEW : FIELD_CARD_NONE)
  const newFieldRole: AssignableFieldRole = fieldRolePick ?? defaultFieldCardRole(form.role)
  const chosenFieldCard = fieldCardChoice === FIELD_CARD_NEW
    ? { role: newFieldRole }
    : fieldCardOptions.find((card) => card.id === fieldCardChoice) ?? null
  const fieldAccess = fieldAccessOutcome(form.role, chosenFieldCard)
  const fieldCardEditable = tenantHasField && fieldCards !== null && !fieldCardsFailed
    && !form.hiddenModules.includes("mtm") && fieldAccess.kind !== "organization"
  // What the person ends up with — recomputed from the form, so the admin sees
  // the outcome of a role or a tick before saving it.
  const settingsAccess = settingsAccessOutcome(form.role, form.hiddenModules, form.settingsSections)
  // Sections of Settings this role can be handed by tick (lib/settings-sections),
  // limited to the ones this tenant has a page for — read off the admin's own menu.
  const takesSettingsSections = effectiveSettingsSections(form.role, SETTINGS_SECTION_IDS).length > 0
  const adminSettingsPages = new Set(accessibleNavItems(orgFromSession(sessionUser)).map((item) => item.href))
  const settingsSectionOptions = SETTINGS_SECTIONS.filter((section) => section.pages.some((page) => adminSettingsPages.has(page)))
  const levelLabel = (level: AccessLevel | "hidden" | "mixed") => tu(`accessLevel_${level}` as never)
  const settingsAccessLabel = settingsAccess.outcome !== "personal"
    ? tu(`accessSettings_${settingsAccess.outcome}` as never)
    : settingsAccess.pages.length === 0
      ? tu("accessSettings_personal")
      : tu("accessSettings_personalPlus", { pages: settingsAccess.pages.map((key) => tn(key as never)).join(", ") })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  // Modules this tenant has that the person keeps; the "all modules" tick reads it.
  const shownModuleCount = moduleOptions.filter((option) => !form.hiddenModules.includes(option.id)).length
  const setAllModules = (shown: boolean) => setForm((f) => {
    const optionIds: string[] = moduleOptions.map((option) => option.id)
    // Ids outside this tenant's list are left as they were: the tick is about
    // what the admin can see here.
    const outside = f.hiddenModules.filter((id) => !optionIds.includes(id))
    return { ...f, hiddenModules: shown ? outside : [...outside, ...optionIds] }
  })

  useEffect(() => {
    if (open) {
      setShowPassword(false)
      setForm({
        name: editUser?.name || "",
        email: editUser?.email || "",
        password: "",
        role: editUser?.role || "viewer",
        phone: editUser?.phone || "",
        department: editUser?.department || "",
        managerId: editUser?.managerId || "",
        isActive: editUser?.isActive ?? true,
        maxTickets: editUser?.maxTickets || 20,
        preferredLanguage: editUser?.preferredLanguage || "",
        // A new card starts without Təchizat (NEW_USER_HIDDEN_MODULES); an existing one shows what it has.
        hiddenModules: editUser ? editUser.hiddenModules || [] : [...NEW_USER_HIDDEN_MODULES],
        hiddenChannelConfigIds: editUser?.hiddenChannelConfigIds || [],
        settingsSections: editUser?.settingsSections || [],
      })
      setError("")
    }
  }, [open, editUser])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setColleagues(null)
    fetch("/api/v1/users", { headers: orgId ? { "x-organization-id": orgId } : undefined })
      .then(async (res) => (res.ok ? (await res.json()).data : null))
      .then((rows) => { if (!cancelled && Array.isArray(rows)) setColleagues(rows.filter((person: { isActive?: boolean }) => person.isActive !== false)) })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [open, orgId])

  useEffect(() => {
    if (!open || !tenantHasField) return
    let cancelled = false
    setFieldCards(null)
    setFieldCardsFailed(false)
    setFieldCardPick(null)
    setFieldRolePick(null)
    fetch("/api/v1/mtm/agents?limit=200&includeEmployees=1", {
      headers: orgId ? { "x-organization-id": orgId } : undefined,
    })
      .then(async (res) => {
        const json = await res.json().catch(() => null)
        if (!res.ok || !Array.isArray(json?.data?.agents)) throw new Error("field cards")
        return json.data.agents as FieldCard[]
      })
      .then((cards) => {
        if (cancelled) return
        setFieldCards(cards)
      })
      .catch(() => {
        if (cancelled) return
        setFieldCards([])
        setFieldCardsFailed(true)
      })
    return () => { cancelled = true }
  }, [open, editUserId, tenantHasField, orgId])

  // The organization's numbers and pages, for «which conversations this person sees» under
  // Omni-channel (lib/inbox/channel-access). null = not read (yet, or it failed): nothing is sent.
  const tenantHasOmni = moduleOptions.some((option) => option.id === "omnichannel")
  const [channelOptions, setChannelOptions] = useState<ChannelOption[] | null>(null)
  useEffect(() => {
    if (!open || !tenantHasOmni) return
    let cancelled = false
    setChannelOptions(null)
    fetch("/api/v1/users/channel-options", { headers: orgId ? { "x-organization-id": orgId } : undefined })
      .then(async (res) => {
        const json = await res.json().catch(() => null)
        if (!res.ok || !Array.isArray(json?.data)) throw new Error("channel options")
        return json.data as ChannelOption[]
      })
      .then((options) => { if (!cancelled) setChannelOptions(options) })
      .catch(() => { if (!cancelled) setChannelOptions(null) })
    return () => { cancelled = true }
  }, [open, tenantHasOmni, orgId])

  // Personnel (Kadr uçotu) opens to a non-admin only with the HR grant or a manager's card
  // (lib/mtm/attendance-access.ts). Zeytun, 2026-11-20: Ayshan, a manager with only the automatic
  // EMPLOYEE card, met «page not found» whatever modules were ticked. The grant is set here now.
  // null = not read: the attendance section is off, or the list did not load — nothing is shown.
  const [hrAccess, setHrAccess] = useState<{ allEmployees: boolean } | null>(null)
  const [hrPick, setHrPick] = useState<boolean | null>(null)
  useEffect(() => {
    if (!open || !tenantHasPersonnel) return
    let cancelled = false
    setHrAccess(null)
    setHrPick(null)
    readHrRow(editUser?.name ?? "", orgId)
      .then((users) => {
        if (cancelled || users === null) return
        setHrAccess({ allEmployees: users.find((user) => user.id === editUserId)?.allEmployees === true })
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [open, editUserId, editUser?.name, tenantHasPersonnel, orgId])
  const hrChecked = hrPick ?? hrAccess?.allEmployees ?? false
  const personnelOpens = hrChecked || (chosenFieldCard !== null && PERSONNEL_CARD_ROLES.has(chosenFieldCard.role))
  // Saved after the user row, like the card: the grant names a saved login.
  const applyHrAccess = async (userId: string, name: string) => {
    if (hrAccess === null || moduleMaskIgnored || form.hiddenModules.includes("personnel")) return
    if (hrChecked === hrAccess.allEmployees) return
    const users = await readHrRow(name, orgId)
    const row = users?.find((user) => user.id === userId)
    if (!row) throw new Error(tc("errorUpdateFailed"))
    const res = await fetch(`/api/v1/mtm/attendance/access/${encodeURIComponent(userId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": orgId } : {} as Record<string, string>) },
      body: JSON.stringify({ allEmployees: hrChecked, version: row.version }),
    })
    if (!res.ok) {
      const json = await res.json().catch(() => null)
      throw new Error(json?.error || tc("errorUpdateFailed"))
    }
  }

  // Links, unlinks or creates the employee card after the user row is saved.
  // The MTM API owns these writes (admin-only, audited); this only calls it.
  const applyFieldCard = async (userId: string) => {
    if (!fieldCardEditable) return
    const initial = linkedFieldCard?.id ?? FIELD_CARD_NONE
    if (fieldCardChoice === initial) return
    const send = async (url: string, method: "POST" | "PUT", body: Record<string, unknown>) => {
      const res = await fetch(url, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": orgId } : {} as Record<string, string>),
        },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        const json = await res.json().catch(() => null)
        throw new Error(json?.error || tc("errorUpdateFailed"))
      }
    }
    // The EMPLOYEE card attendance gave this login on its own (mtm_attendance_provision_user)
    // cannot be released while the login is active, so «a new card with a field role» is that
    // card taking the role. Zeytun, 2026-11-19: a manager left with only that card met the
    // app's lock screen «İş vaxtı uçotu hazırda əlçatan deyil», and no form could fix it.
    if (fieldCardChoice === FIELD_CARD_NEW && linkedFieldCard?.role === "EMPLOYEE") {
      await send(`/api/v1/mtm/agents/${linkedFieldCard.id}`, "PUT", { role: newFieldRole })
      return
    }
    if (initial !== FIELD_CARD_NONE) await send(`/api/v1/mtm/agents/${initial}`, "PUT", { userId: null })
    if (fieldCardChoice === FIELD_CARD_NEW) {
      await send("/api/v1/mtm/agents", "POST", { name: form.name, role: newFieldRole, userId })
    } else if (fieldCardChoice !== FIELD_CARD_NONE) {
      await send(`/api/v1/mtm/agents/${fieldCardChoice}`, "PUT", { userId })
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError("")

    // Phone is optional, but if present it must be valid E.164 (+ and 7-15 digits).
    // Catching this client-side prevents a round-trip to the backend and gives
    // a focused error message right next to the field.
    if (form.phone !== "" && !PHONE_PATTERN.test(form.phone)) {
      setError(tu("phoneInvalidError"))
      setSaving(false)
      return
    }
    if (!isEdit && !passwordIsAcceptable(form.password)) {
      setError(tu("passwordNotAcceptable"))
      setSaving(false)
      return
    }

    try {
      const payload: UserPayload = {
        name: form.name,
        email: form.email,
        role: form.role,
        phone: form.phone || null,
        department: form.department || null,
        // Sent only when the list was read: a save made before it loaded must not wipe it.
        ...(colleagues !== null ? { managerId: form.managerId || null } : {}),
        isActive: form.isActive,
        maxTickets: form.maxTickets,
        preferredLanguage: form.preferredLanguage || null,
        hiddenModules: moduleMaskIgnored ? [] : form.hiddenModules,
        // Sent only when the list was read: a save made before it loaded must not wipe it.
        ...(channelOptions !== null ? { hiddenChannelConfigIds: moduleMaskIgnored ? [] : form.hiddenChannelConfigIds } : {}),
        settingsSections: effectiveSettingsSections(form.role, form.settingsSections),
      }
      if (!isEdit) {
        payload.password = form.password
        // A new user's card goes with the user, in one request: with attendance on the
        // database gives the new user a card of its own on insert and then refuses a
        // second one, so a card linked afterwards always failed (Zeytun, 2026-11-19).
        if (fieldCardEditable && fieldCardChoice !== FIELD_CARD_NONE) {
          payload.fieldCard = fieldCardChoice === FIELD_CARD_NEW
            ? { kind: "new", role: newFieldRole }
            : { kind: "existing", id: fieldCardChoice }
        }
      }

      const url = isEdit ? `/api/v1/users/${editUser!.id}` : "/api/v1/users"
      const res = await fetch(url, {
        method: isEdit ? "PUT" : "POST",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": orgId } : {} as Record<string, string>),
        },
        body: JSON.stringify(payload),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(apiErrorText(tu, json, tc("errorUpdateFailed")))
      const savedUserId: string | undefined = isEdit ? editUser!.id : json?.data?.id
      try {
        if (isEdit) await applyFieldCard(editUser!.id)
      } catch (cardError) {
        // The user row is saved; say so, and keep the card open on the part that failed.
        onSaved()
        setError(tu("fieldCardSaveFailed", { reason: errorMessage(cardError) }))
        return
      }
      try {
        if (savedUserId) await applyHrAccess(savedUserId, form.name)
      } catch (hrError) {
        onSaved()
        setError(tu("personnelHrSaveFailed", { reason: errorMessage(hrError) }))
        return
      }
      onSaved()
      onOpenChange(false)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <form onSubmit={handleSubmit} autoComplete="off" className="flex flex-col max-h-[85vh]">
        <DialogHeader>
          <DialogTitle>{isEdit ? tu("editUser") : tu("addUser")}</DialogTitle>
        </DialogHeader>
        <DialogContent>
          <div className="grid gap-4">
            <div>
              <Label htmlFor="name">{tu("fieldName")}</Label>
              <Input id="name" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} required />
            </div>
            <div>
              <Label htmlFor="email">Email *</Label>
              <Input id="email" type="email" autoComplete="off" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} required />
              <p className="text-xs text-muted-foreground mt-1">{c.emailHint}</p>
            </div>
            {!isEdit && (
              <div>
                <Label htmlFor="password">{tu("fieldPassword")}</Label>
                <PasswordInput
                  id="password"
                  name="new-user-password"
                  value={form.password}
                  onChange={(password) => setForm(f => ({ ...f, password }))}
                  visible={showPassword}
                  onToggleVisible={() => setShowPassword((shown) => !shown)}
                  describedBy="new-user-password-rules"
                  invalid={form.password !== "" && !passwordIsAcceptable(form.password)}
                />
                <p className="text-xs text-muted-foreground mt-1">{c.passwordCreateHint}</p>
                <PasswordActions
                  value={form.password}
                  onGenerate={() => {
                    setForm(f => ({ ...f, password: generateTemporaryPassword() }))
                    // A generated password has to be read to be handed over.
                    setShowPassword(true)
                  }}
                />
                <PasswordRules id="new-user-password-rules" password={form.password} />
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="role">{tu("fieldRole")}</Label>
                <Select id="role" value={form.role} onChange={e => chooseRole(e.target.value)}>
                  {(() => {
                    // Only enforce-able roles can be assigned; deny-all roles are
                    // hidden. But keep the user's CURRENT role visible (even if a
                    // legacy/extended one) so the row renders and an admin can
                    // migrate it to a real role.
                    const assignable = availableRoles.filter(r => r.assignable !== false)
                    const opts = (form.role && !assignable.some(r => r.id === form.role))
                      ? [...assignable, { id: form.role, name: form.role, color: "slate", isSystem: false } as RoleConfig]
                      : assignable
                    return opts.map(r => (
                      <option key={r.id} value={r.id}>{ts.has(`role_${r.id}`) ? ts(`role_${r.id}` as never) : r.name}</option>
                    ))
                  })()}
                </Select>
                <p className="text-xs text-muted-foreground mt-1">{c.roleHint}</p>
              </div>
              <div>
                <Label htmlFor="department">{tu("fieldDepartment")}</Label>
                <Input id="department" value={form.department} onChange={e => setForm(f => ({ ...f, department: e.target.value }))} />
                <p className="text-xs text-muted-foreground mt-1">{c.departmentHint}</p>
              </div>
            </div>
            {colleagues !== null && (
              <div data-testid="user-manager">
                <Label htmlFor="managerId">{tu("fieldManager")}</Label>
                <Select id="managerId" value={form.managerId} onChange={(e) => setForm((f) => ({ ...f, managerId: e.target.value }))}>
                  <option value="">{tu("managerNone")}</option>
                  {form.managerId && !colleagues.some((person) => person.id === form.managerId) && <option value={form.managerId}>{tu("managerGone")}</option>}
                  {colleagues.filter((person) => person.id !== editUser?.id).map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
                </Select>
                <p className="text-xs text-muted-foreground mt-1">{tu("managerHint")}</p>
              </div>
            )}
            <div>
              <Label htmlFor="phone">{tu("fieldPhone")}</Label>
              <PhoneInput
                id="phone"
                autoComplete="tel"
                placeholder="+994501234567"
                value={form.phone}
                onValueChange={(phone) => setForm((f) => ({ ...f, phone }))}
                aria-invalid={form.phone !== "" && !PHONE_PATTERN.test(form.phone)}
                className={
                  form.phone !== "" && !PHONE_PATTERN.test(form.phone)
                    ? "border-destructive focus-visible:ring-destructive"
                    : undefined
                }
              />
              <p className="text-xs text-muted-foreground mt-1">{tu("hintPhone")}</p>
              {form.phone !== "" && !PHONE_PATTERN.test(form.phone) && (
                <p className="text-xs text-destructive mt-1">{tu("phoneFormatError")}</p>
              )}
            </div>
            {/* Module access — which sidebar sections this person gets, and
                what the role lets them do in each: one row per module, the
                tick on the left, the outcome on the right. */}
            <div className="border-t pt-3 mt-1">
              <p className="text-sm font-medium">{tu("moduleAccessTitle")}</p>
              <p className="text-xs text-muted-foreground mt-1">
                {moduleMaskIgnored ? tu("moduleAccessAdminNote") : tu("moduleAccessHint")}
              </p>
              <div className="mt-3 rounded-lg border border-border" data-testid="user-access-outcome">
                <div className="border-b border-border px-3 py-2">
                  <p className="text-sm font-medium">{tu("accessResultTitle")}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">{tu("accessResultHint")}</p>
                </div>
                {/* One tick for every module (owner, 2026-11-07: to leave one
                    module the admin had to untick the rest one by one). Ticked
                    when all are on; a click then takes them all off. */}
                {!moduleMaskIgnored && moduleOptions.length > 1 && (
                  <div className="flex items-center justify-between gap-3 border-b border-border bg-muted/40 px-3 py-2" data-testid="user-modules-all">
                    <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={shownModuleCount === moduleOptions.length}
                        ref={(box) => {
                          if (box) box.indeterminate = shownModuleCount > 0 && shownModuleCount < moduleOptions.length
                        }}
                        onChange={() => setAllModules(shownModuleCount !== moduleOptions.length)}
                        className="h-4 w-4 rounded border-input"
                      />
                      {tu("moduleSelectAll")}
                    </label>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {tu("moduleSelectedCount", { selected: shownModuleCount, total: moduleOptions.length })}
                    </span>
                  </div>
                )}
                {!moduleMaskIgnored && moduleOptions.length > 0 && shownModuleCount === 0 && (
                  <p className="border-b border-border bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-900/20 dark:text-amber-300">
                    {tu("moduleNoneSelectedWarning")}
                  </p>
                )}
                <ul className="divide-y divide-border">
                  {moduleOptions.map((option) => {
                    const access = moduleAccessOutcome(form.role, form.hiddenModules, option.id)
                    return (
                      <li key={option.id} title={option.pagesText} className="px-3 py-2">
                        <div className="flex items-center justify-between gap-3">
                          {moduleMaskIgnored ? (
                            <span className="text-sm">{option.label}</span>
                          ) : (
                            <label className="flex items-center gap-2 text-sm cursor-pointer">
                              <input
                                type="checkbox"
                                checked={!form.hiddenModules.includes(option.id)}
                                onChange={(e) => setForm((f) => ({
                                  ...f,
                                  hiddenModules: e.target.checked
                                    ? f.hiddenModules.filter((id) => id !== option.id)
                                    : [...f.hiddenModules, option.id],
                                }))}
                                className="h-4 w-4 rounded border-input"
                              />
                              {option.label}
                            </label>
                          )}
                          {option.id === "mtm" && fieldCardEditable && fieldAccess.kind === "missing" ? (
                            <span className="shrink-0 rounded-md px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20">
                              {tu("fieldAccessMissingBadge")}
                            </span>
                          ) : (
                            <span className={`shrink-0 rounded-md px-2 py-0.5 text-xs font-medium ${ACCESS_OUTCOME_STYLE[access.outcome]}`}>
                              {levelLabel(access.outcome)}
                            </span>
                          )}
                        </div>
                        {access.outcome === "mixed" && (
                          <p className="mt-1 text-xs text-muted-foreground">
                            {access.parts.map((part) => tu("accessPart", {
                              scopes: part.scopes.map((scope) => ts(`module_${scope}` as never)).join(", "),
                              level: levelLabel(part.level).toLocaleLowerCase(locale),
                            })).join(" · ")}
                          </p>
                        )}
                        {access.outcome === "none" && (
                          <p className="mt-1 text-xs text-muted-foreground">{tu("accessNoneNote")}</p>
                        )}
                        {option.id === "omnichannel" && access.outcome !== "hidden" && !moduleMaskIgnored && channelOptions && channelOptions.length > 0 && (
                          <UserChannelAccess
                            options={channelOptions}
                            hidden={form.hiddenChannelConfigIds}
                            title={tu("channelAccessTitle")}
                            hint={tu("channelAccessHint")}
                            onChange={(hiddenChannelConfigIds) => setForm((f) => ({ ...f, hiddenChannelConfigIds }))}
                          />
                        )}
                        {option.id === "mtm" && access.outcome !== "hidden" && tenantHasField && (
                          fieldAccess.kind === "organization" ? (
                            <p className="mt-1 text-xs text-muted-foreground">{tu("fieldAccessAdminNote")}</p>
                          ) : fieldCardsFailed ? (
                            <p className="mt-1 text-xs text-red-500">{tu("fieldCardsLoadFailed")}</p>
                          ) : fieldCards !== null && (
                            <div className="mt-2 grid gap-2" data-testid="user-field-card">
                              <div className="grid gap-2 sm:grid-cols-2">
                                <div>
                                  <Label htmlFor="fieldCard" className="text-xs">{tu("fieldCardLabel")}</Label>
                                  <Select
                                    id="fieldCard"
                                    value={fieldCardChoice}
                                    onChange={(e) => setFieldCardPick(e.target.value)}
                                  >
                                    <option value={FIELD_CARD_NONE}>{tu("fieldCardNone")}</option>
                                    {fieldCardOptions.map((card) => (
                                      <option key={card.id} value={card.id}>
                                        {tu("fieldCardOption", {
                                          name: card.name,
                                          role: tu.has(`fieldRoleShort_${card.role}`) ? tu(`fieldRoleShort_${card.role}` as never) : card.role,
                                        })}
                                      </option>
                                    ))}
                                    <option value={FIELD_CARD_NEW}>{tu("fieldCardNew")}</option>
                                  </Select>
                                </div>
                                {fieldCardChoice === FIELD_CARD_NEW && (
                                  <div>
                                    <Label htmlFor="fieldRole" className="text-xs">{tu("fieldCardRoleLabel")}</Label>
                                    <Select
                                      id="fieldRole"
                                      value={newFieldRole}
                                      onChange={(e) => setFieldRolePick(e.target.value as AssignableFieldRole)}
                                    >
                                      {ASSIGNABLE_FIELD_CARD_ROLES.map((fieldRole) => (
                                        <option key={fieldRole} value={fieldRole}>{tu(`fieldRoleShort_${fieldRole}` as never)}</option>
                                      ))}
                                    </Select>
                                  </div>
                                )}
                              </div>
                              <p className="text-xs text-muted-foreground">
                                {fieldAccess.kind === "missing"
                                  ? tu("fieldAccessMissingNote")
                                  : <>
                                      {tu("fieldAccessCardNote", { role: tu(`fieldRole_${fieldAccess.role}` as never) })}
                                      {fieldAccess.role !== "AGENT" && fieldAccess.role !== "ADMIN" && (
                                        <> {tu("fieldAccessTeamNote")} <Link href="/mtm/agents" className="underline">{tu("fieldCardOpenAgents")}</Link></>
                                      )}
                                    </>}
                              </p>
                            </div>
                          )
                        )}
                        {option.id === "personnel" && access.outcome !== "hidden" && hrAccess !== null && !moduleMaskIgnored && (
                          <div className="mt-2 grid gap-1" data-testid="user-personnel-access">
                            <label className="flex items-start gap-2 text-sm">
                              <input type="checkbox" className="mt-0.5 h-4 w-4 rounded border-input" checked={hrChecked}
                                onChange={(e) => setHrPick(e.target.checked)} data-testid="user-personnel-hr" />
                              <span>{tu("personnelHrLabel")}<span className="block text-xs text-muted-foreground">{tu("personnelHrHint")}</span></span>
                            </label>
                            {!personnelOpens && (
                              <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="user-personnel-closed">{tu("personnelClosedNote")}</p>
                            )}
                          </div>
                        )}
                      </li>
                    )
                  })}
                  <li className="px-3 py-2">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-sm">{tn("groups.Settings" as never)}</span>
                      <span className={`shrink-0 rounded-md px-2 py-0.5 text-right text-xs font-medium ${ACCESS_OUTCOME_STYLE[settingsAccess.outcome === "personal" ? "none" : settingsAccess.outcome]}`}>
                        {settingsAccessLabel}
                      </span>
                    </div>
                  </li>
                </ul>
                {/* Sections of Settings handed to this person without the admin
                    role (owner, 2026-11-11). One tick per section; the server
                    lets exactly these through (lib/settings-sections.ts). */}
                {takesSettingsSections && (
                  <div className="border-t border-border bg-muted/30 px-3 py-2" data-testid="user-settings-sections">
                    <p className="text-sm font-medium">{tu("settingsSectionsTitle")}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{tu("settingsSectionsHint")}</p>
                    <label className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
                      <input type="checkbox" checked disabled className="h-4 w-4 rounded border-input" />
                      {tn("notificationSettings" as never)}
                      <span className="text-xs">— {tu("settingsSectionsPersonal")}</span>
                    </label>
                    {settingsSectionOptions.map((section) => (
                      <label key={section.id} className="mt-1 flex items-center gap-2 text-sm cursor-pointer">
                        <input
                          type="checkbox"
                          checked={form.settingsSections.includes(section.id)}
                          onChange={(e) => setForm((f) => ({
                            ...f,
                            settingsSections: e.target.checked
                              ? [...f.settingsSections.filter((id) => id !== section.id), section.id]
                              : f.settingsSections.filter((id) => id !== section.id),
                          }))}
                          className="h-4 w-4 rounded border-input"
                        />
                        {tn(section.tKey as never)}
                      </label>
                    ))}
                    <p className="mt-2 border-t border-border pt-2 text-xs text-muted-foreground">{tu("settingsSectionsAdminOnly")}</p>
                  </div>
                )}
              </div>
            </div>
            {/* Briefing language preference */}
            {isEdit && (
              <div>
                <Label htmlFor="preferredLanguage">{ts("briefingLanguage")}</Label>
                <Select value={form.preferredLanguage} onChange={e => setForm(f => ({ ...f, preferredLanguage: e.target.value }))}>
                  <option value="">{ts("useOrgDefault")}</option>
                  <option value="ru">Русский</option>
                  <option value="en">English</option>
                  <option value="az">Azərbaycan</option>
                </Select>
                <p className="text-xs text-muted-foreground mt-1">{ts("briefingLanguageDesc")}</p>
              </div>
            )}
            {/* Support agent settings — only shown when editing */}
            {isEdit && (
              <>
                <div className="border-t pt-3 mt-1">
                  <p className="text-xs font-semibold text-muted-foreground mb-2 uppercase tracking-wider">{tu("supportSettings")}</p>
                </div>
                <div>
                  <Label htmlFor="maxTickets">{tu("fieldMaxTickets")}</Label>
                  <Input
                    id="maxTickets"
                    type="number"
                    min={1}
                    max={100}
                    value={form.maxTickets}
                    onChange={e => setForm(f => ({ ...f, maxTickets: parseInt(e.target.value) || 20 }))}
                  />
                  <p className="text-xs text-muted-foreground mt-1">{c.maxTicketsHint}</p>
                </div>
              </>
            )}
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox" id="isActive" checked={form.isActive}
                  onChange={e => setForm(f => ({ ...f, isActive: e.target.checked }))}
                  className="h-4 w-4 rounded border-input"
                />
                <Label htmlFor="isActive" className="mb-0 cursor-pointer">{tu("fieldIsActive")}</Label>
              </div>
              <p className="text-xs text-muted-foreground">{c.activeHint}</p>
            </div>
          </div>
        </DialogContent>
        {/* Next to the button, not above the form: the form scrolls, and an
            error printed at its top was out of sight when Create was pressed. */}
        {error && (
          <div role="alert" className="mx-6 mt-3 rounded bg-red-50 p-2 text-sm text-red-600 dark:bg-red-900/20 dark:text-red-400">
            {error}
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{tu("cancel")}</Button>
          <Button type="submit" disabled={saving}>
            {saving
              ? <><Loader2 className="h-4 w-4 animate-spin mr-2" />{tu("saving")}</>
              : isEdit ? tu("update") : tu("create")}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}

export function ResetPasswordDialog({
  open,
  onOpenChange,
  onSaved,
  user,
  orgId,
  currentUserId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void
  user?: User
  orgId?: string
  currentUserId?: string
}) {
  const tu = useTranslations("settingsUsers")
  const [password, setPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [capsLock, setCapsLock] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    if (!open) return
    setPassword("")
    setConfirmPassword("")
    setShowPassword(false)
    setCapsLock(false)
    setConfirmed(false)
    setSaving(false)
    setError("")
  }, [open, user?.id])

  if (!user) return null

  // A reset closes every session of the account it targets. When that account
  // is the administrator's own, the session being closed is the one this page
  // runs on — say so before the click, and leave for the login page after it.
  const isSelf = !!currentUserId && user.id === currentUserId
  const leaveForLogin = () => {
    setTimeout(() => signOut({ callbackUrl: signOutCallbackUrl() }), 1500)
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError("")
    if (!passwordIsAcceptable(password)) {
      setError(tu("passwordNotAcceptable"))
      return
    }
    if (password !== confirmPassword) {
      setError(tu("passwordMismatch"))
      return
    }
    if (!confirmed) {
      setError(tu("passwordResetConfirmationRequired"))
      return
    }

    setSaving(true)
    try {
      const response = await fetch(`/api/v1/users/${user.id}/reset-password`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": orgId } : {}),
        },
        body: JSON.stringify({ password, confirmPassword }),
      })
      if (isSessionExpiredResponse(response)) {
        // Nothing was changed, and nothing else on this page will answer
        // either. `saving` stays set so the form cannot be resubmitted.
        setError(tu("sessionExpired"))
        leaveForLogin()
        return
      }
      const result = await response.json().catch(() => null)
      if (!response.ok || !result) {
        throw new Error(apiErrorText(tu, result, tu("passwordResetFailed")))
      }
      if (isSelf) {
        toast.success(tu("passwordResetSelfSuccess"))
        leaveForLogin()
        return
      }
      toast.success(tu("passwordResetSuccess", { name: user.name }))
      onSaved()
      onOpenChange(false)
      setSaving(false)
    } catch (resetError) {
      setError(errorMessage(resetError))
      setSaving(false)
    }
  }

  const updateCapsLock = (event: React.KeyboardEvent<HTMLInputElement>) => {
    setCapsLock(event.getModifierState("CapsLock"))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <form onSubmit={handleSubmit} autoComplete="off" className="flex flex-col max-h-[85vh]">
        <DialogHeader>
          <DialogTitle>{tu("passwordResetTitle", { name: user.name })}</DialogTitle>
          <p className="mt-1 text-sm text-muted-foreground">
            {tu("passwordResetDescription")}
          </p>
        </DialogHeader>
        <DialogContent>
          {error && (
            <div className="mb-4 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
              {error}
            </div>
          )}

          {isSelf && (
            <div className="mb-4 flex gap-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-medium">{tu("passwordResetSelfWarningTitle")}</p>
                <p className="mt-1">{tu("passwordResetSelfWarningDescription")}</p>
              </div>
            </div>
          )}

          {!user.isActive && (
            <div className="mb-4 flex gap-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-medium">{tu("inactivePasswordWarningTitle")}</p>
                <p className="mt-1">{tu("inactivePasswordWarningDescription")}</p>
              </div>
            </div>
          )}

          <div className="grid gap-4">
            <div>
              <Label htmlFor={`reset-password-${user.id}`}>{tu("passwordNew")}</Label>
              <PasswordInput
                id={`reset-password-${user.id}`}
                name={`reset-password-${user.id}`}
                value={password}
                onChange={setPassword}
                visible={showPassword}
                onToggleVisible={() => setShowPassword((current) => !current)}
                onKeyDown={updateCapsLock}
                onKeyUp={updateCapsLock}
                describedBy={`reset-password-rules-${user.id}`}
                invalid={password !== "" && !passwordIsAcceptable(password)}
              />
              <PasswordActions
                value={password}
                onGenerate={() => {
                  const generated = generateTemporaryPassword()
                  setPassword(generated)
                  setConfirmPassword(generated)
                  setShowPassword(true)
                }}
              />
              <PasswordRules id={`reset-password-rules-${user.id}`} password={password} />
            </div>

            <div>
              <Label htmlFor={`confirm-password-${user.id}`}>{tu("passwordConfirm")}</Label>
              <Input
                id={`confirm-password-${user.id}`}
                name={`confirm-password-${user.id}`}
                type={showPassword ? "text" : "password"}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                onKeyDown={updateCapsLock}
                onKeyUp={updateCapsLock}
                autoComplete="new-password"
                required
                aria-invalid={confirmPassword !== "" && confirmPassword !== password || undefined}
              />
              {confirmPassword !== "" && (
                confirmPassword === password ? (
                  <p className="mt-1 text-xs text-green-700 dark:text-green-400">{tu("passwordsMatch")}</p>
                ) : (
                  <p className="mt-1 text-xs text-destructive">{tu("passwordMismatch")}</p>
                )
              )}
            </div>

            {capsLock && (
              <p className="flex items-center gap-2 text-sm text-amber-700 dark:text-amber-300">
                <AlertTriangle className="h-4 w-4" />
                {tu("capsLockOn")}
              </p>
            )}

            <label className="flex cursor-pointer items-start gap-3 rounded-md border border-border p-3 text-sm">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
                className="mt-0.5 h-4 w-4 rounded"
              />
              <span>{tu(isSelf ? "passwordResetSelfConfirmation" : "passwordResetConfirmation")}</span>
            </label>
          </div>
        </DialogContent>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {tu("cancel")}
          </Button>
          <Button type="submit" disabled={saving || !confirmed}>
            {saving
              ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />{tu("saving")}</>
              : <><KeyRound className="mr-2 h-4 w-4" />{tu("passwordResetAction")}</>}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}
