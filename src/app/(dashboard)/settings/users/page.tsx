"use client"

import { useCallback, useEffect, useState } from "react"
import { useSession } from "next-auth/react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { DataTable } from "@/components/data-table"
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import { StatCard } from "@/components/stat-card"
import {
  Users, Plus, Pencil, Trash2, Shield, ShieldCheck, Eye,
  Headphones, KeyRound, Loader2, Lock, UserCheck, UserX,
} from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { formatDate } from "@/lib/format-date"
import { toast } from "sonner"
import { useAutoTour } from "@/components/tour/tour-provider"
import { TourReplayButton } from "@/components/tour/tour-replay-button"
import { HelpButton } from "@/components/help/help-button"
import { PageHeader } from "@/components/page-header"
import { ReviewerAccessPanel } from "@/components/settings/reviewer-access-panel"
import {
  ResetPasswordDialog,
  UserFormDialog,
  apiErrorText,
  errorMessage,
  type RoleConfig,
  type User,
} from "@/components/settings/user-card-dialogs"
import { orgFromSession } from "@/lib/nav-items"
import { mayManageAccount } from "@/lib/platform-admin-protection"
import { tenantHideableModules } from "@/lib/user-module-access"

const COLOR_MAP: Record<string, string> = {
  red: "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300",
  blue: "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300",
  purple: "bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-300",
  gray: "bg-muted text-foreground",
  emerald: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-300",
  pink: "bg-pink-100 text-pink-800 dark:bg-pink-900 dark:text-pink-300",
  amber: "bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-300",
  cyan: "bg-cyan-100 text-cyan-800 dark:bg-cyan-900 dark:text-cyan-300",
  indigo: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900 dark:text-indigo-300",
  teal: "bg-teal-100 text-teal-800 dark:bg-teal-900 dark:text-teal-300",
  orange: "bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-300",
  slate: "bg-muted text-foreground",
}

const ROLE_ICONS: Record<string, React.ReactNode> = {
  admin: <Shield className="h-3 w-3" />,
  manager: <ShieldCheck className="h-3 w-3" />,
  agent: <UserCheck className="h-3 w-3" />,
  ticketing: <Headphones className="h-3 w-3" />,
  viewer: <Eye className="h-3 w-3" />,
}

/** The cells that change the account on a press. */
const SWITCH_COLUMNS = new Set(["isAvailable", "isActive", "totpEnabled", "voiceEnabled", "boardReports"])

export default function UsersSettingsPage() {
  const { data: session } = useSession()
  const orgHasBoards = session?.user?.role === "superadmin"
    || tenantHideableModules(orgFromSession(session?.user)).includes("boards")
  const ts = useTranslations("settings")
  const tc = useTranslations("common")
  const tu = useTranslations("settingsUsers")
  const locale = useLocale()
  useAutoTour("users")
  const [users, setUsers] = useState<User[]>([])
  // Organisation-wide voice ceiling. Admin-only, matching the route's gate:
  // showing a control that always 403s teaches the reader nothing.
  const canEditVoiceBudget = session?.user?.role === "admin" || session?.user?.role === "superadmin"
  const [voiceBudget, setVoiceBudget] = useState<{ minutes: number | null; min: number; max: number; default: number } | null>(null)
  const [voiceMinutesInput, setVoiceMinutesInput] = useState("")
  const [savingVoiceBudget, setSavingVoiceBudget] = useState(false)
  const [availableRoles, setAvailableRoles] = useState<RoleConfig[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editUser, setEditUser] = useState<User | undefined>()
  const [passwordResetUser, setPasswordResetUser] = useState<User | undefined>()
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleteName, setDeleteName] = useState("")
  const orgId = session?.user?.organizationId

  const fetchData = useCallback(async () => {
    const headers: Record<string, string> = orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>
    try {
      const [usersRes, rolesRes] = await Promise.all([
        fetch("/api/v1/users", { headers }),
        fetch("/api/v1/settings/roles", { headers }),
      ])
      if (usersRes.ok) {
        const result = await usersRes.json()
        setUsers(result.data || [])
      }
      if (rolesRes.ok) {
        const result = await rolesRes.json()
        if (result.data?.roles) setAvailableRoles(result.data.roles)
      }
    } catch (err) { console.error(err) } finally { setLoading(false) }
  }, [orgId])

  useEffect(() => {
    if (!canEditVoiceBudget) return
    fetch("/api/v1/settings/voice-budget")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!j?.data) return
        setVoiceBudget(j.data)
        setVoiceMinutesInput(j.data.minutes === null ? "" : String(j.data.minutes))
      })
      .catch(() => {})
  }, [canEditVoiceBudget])

  const saveVoiceBudget = async () => {
    setSavingVoiceBudget(true)
    try {
      const res = await fetch("/api/v1/settings/voice-budget", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        // An empty box means "use the default", so it is sent as null rather
        // than as the number zero.
        body: JSON.stringify({ minutes: voiceMinutesInput.trim() === "" ? null : Number(voiceMinutesInput) }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(json?.error || tc("saveFailed"))
        return
      }
      setVoiceBudget(json.data)
      setVoiceMinutesInput(json.data.minutes === null ? "" : String(json.data.minutes))
      toast.success(tc("saved"))
    } finally {
      setSavingVoiceBudget(false)
    }
  }

  const fetchUsers = async () => {
    try {
      const res = await fetch("/api/v1/users", {
        headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      })
      if (res.ok) {
        const result = await res.json()
        setUsers(result.data || [])
      }
    } catch (err) { console.error(err) }
  }

  useEffect(() => { fetchData() }, [fetchData])

  const handleDelete = async () => {
    if (!deleteId) return
    const res = await fetch(`/api/v1/users/${deleteId}`, {
      method: "DELETE",
      headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
    })
    const json = await res.json().catch(() => null)
    if (!res.ok) throw new Error(apiErrorText(tu, json, tc("errorDeleteFailed")))
    // The route hands the person's open work to whoever deleted them. Say how
    // much, so dozens of deals turning up in one's own list is not a surprise.
    const counts = (json?.handover && typeof json.handover === "object" ? json.handover : {}) as Record<string, unknown>
    const handover = Object.values(counts).reduce<number>((sum, n) => sum + (typeof n === "number" ? n : 0), 0)
    // Inbox conversations are named apart: they turn up in another place than the
    // deals and tasks — in the inbox, under «mine».
    const conversations = typeof counts.conversations === "number" ? counts.conversations : 0
    toast.success(handover === 0
      ? tu("deletedDone", { name: deleteName })
      : conversations > 0
        ? tu("deletedWithHandoverChats", { name: deleteName, count: handover, conversations })
        : tu("deletedWithHandover", { name: deleteName, count: handover }))
    fetchUsers()
  }

  // Every switch in the table goes through here, so a refusal (the last
  // administrator, one's own account) is read out instead of the switch just
  // springing back without a word.
  const updateUser = async (user: User, body: Record<string, unknown>) => {
    try {
      const res = await fetch(`/api/v1/users/${user.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>),
        },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        const json = await res.json().catch(() => null)
        toast.error(apiErrorText(tu, json, tc("errorUpdateFailed")))
      }
    } catch (err) {
      toast.error(errorMessage(err))
    }
    fetchUsers()
  }

  const handleToggleActive = async (user: User) => {
    // Switching someone off signs them out at once; one stray click on a status
    // badge should not do that.
    if (user.isActive && !confirm(tu("deactivateConfirm", { name: user.name }))) return
    await updateUser(user, { isActive: !user.isActive })
  }

  const activeCount = users.filter(u => u.isActive).length
  const adminCount = users.filter(u => u.role === "admin").length

  // System role ids ship with localized labels in the `settings.role_*` keys.
  // Custom org-created roles keep their user-defined name (real data, not a leak).
  const roleLabel = (id: string, fallbackName?: string) =>
    ts.has(`role_${id}`) ? ts(`role_${id}` as never) : (fallbackName || id)

  // The platform administrator's account: its row is read here, never changed — the API refuses too.
  const locked = (user: User) => !mayManageAccount(session?.user?.role ?? "", user.role)

  const actionsColumn = {
    key: "actions",
    label: tu("colActions"),
    className: "w-[15rem] whitespace-nowrap",
    render: (item: User) => locked(item) ? (
      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" title={tu("error_PLATFORM_ADMIN_PROTECTED")}>
        <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {tu("platformAdminLocked")}
      </span>
    ) : (
      <div className="flex items-center gap-1">
        <Button
          variant="outline"
          size="sm"
          title={tu("editAction")}
          aria-label={tu("editUserNamed", { name: item.name })}
          onClick={(e) => {
            e.stopPropagation()
            setEditUser(item)
            setShowForm(true)
          }}
        >
          <Pencil className="h-4 w-4" />
          {/* The word is dropped below xl so the row fits: this table already
              carries eleven columns, and the pencil plus the title attribute
              say the same thing in a quarter of the width. */}
          <span className="hidden xl:inline">{tu("editAction")}</span>
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          title={tu("passwordResetAction")}
          aria-label={tu("passwordResetUserNamed", { name: item.name })}
          onClick={(e) => {
            e.stopPropagation()
            setPasswordResetUser(item)
          }}
        >
          <KeyRound className="h-4 w-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          // Deleting is irreversible anonymization; one's own row would erase
          // one's own login. The API refuses it too.
          disabled={item.id === session?.user?.id}
          title={item.id === session?.user?.id ? tu("error_SELF_DELETE") : tu("deleteAction")}
          aria-label={tu("deleteUserNamed", { name: item.name })}
          onClick={(e) => {
            e.stopPropagation()
            setDeleteId(item.id)
            setDeleteName(item.name)
          }}
        >
          <Trash2 className="h-4 w-4 text-destructive" />
        </Button>
      </div>
    ),
  }

  const columns = [
    {
      // Pinned. Twelve columns cannot fit any screen, so the table scrolls
      // sideways — and a scrolled-away name turns every other cell into a row
      // of values belonging to nobody.
      key: "name", label: tu("colUser"), sortable: true,
      className: "sticky left-0 z-20 bg-card group-hover:bg-muted/50",
      headClassName: "bg-muted",
      render: (item: User) => (
        <div>
          <div className="font-medium">{item.name}</div>
          <div className="text-xs text-muted-foreground">{item.email}</div>
        </div>
      ),
    },
    // Keep the primary row action next to the user's identity. The table has
    // many operational columns and scrolls horizontally on laptop screens;
    // placing actions at the far end made editing effectively undiscoverable.
    actionsColumn,
    {
      key: "role", label: tu("colRole"), sortable: true,
      render: (item: User) => {
        const roleConfig = availableRoles.find(r => r.id === item.role)
        const colorClass = roleConfig ? (COLOR_MAP[roleConfig.color] || COLOR_MAP.slate) : COLOR_MAP.gray
        return (
          <Badge className={`${colorClass} gap-1`}>
            {ROLE_ICONS[item.role]}{roleLabel(item.role, roleConfig?.name)}
          </Badge>
        )
      },
    },
    {
      key: "department", label: tu("colDepartment"), sortable: true,
      className: "hidden xl:table-cell",
      render: (item: User) => (
        <span className="text-sm">{item.department || "—"}</span>
      ),
    },
    {
      key: "skills", label: tu("colSkills"),
      className: "hidden 2xl:table-cell",
      render: (item: User) => (
        <div className="flex flex-wrap gap-1">
          {item.skills && item.skills.length > 0 ? (
            item.skills.map((s) => (
              <Badge key={s} variant="outline" className="text-xs">{s}</Badge>
            ))
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          )}
        </div>
      ),
    },
    {
      key: "maxTickets", label: tu("colMaxTickets"),
      className: "hidden xl:table-cell",
      render: (item: User) => (
        <span className="text-sm font-mono">{item.maxTickets || 20}</span>
      ),
    },
    {
      key: "isAvailable", label: tu("colAvailable"),
      render: (item: User) => (
        <button data-crm-color-role="toggle"
          type="button"
          className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
            item.isAvailable ? "bg-green-500" : "bg-muted-foreground/40"
          }`}
          title={tu("availableTooltip")}
          aria-label={tu("availableTooltip")}
          aria-pressed={item.isAvailable}
          onClick={async (e) => {
            e.stopPropagation()
            await updateUser(item, { isAvailable: !item.isAvailable })
          }}
        >
          <span className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow transform transition-transform ${
            item.isAvailable ? "translate-x-4" : "translate-x-0"
          }`} />
        </button>
      ),
    },
    {
      key: "isActive", label: tu("colStatus"), sortable: true,
      render: (item: User) => (
        <Badge
          data-crm-color-role="status"
          className={`cursor-pointer ${item.isActive
            ? "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300"
            : "bg-muted text-muted-foreground"
          }`}
          title={item.isActive ? tu("statusDeactivateHint") : tu("statusActivateHint")}
          onClick={() => handleToggleActive(item)}
        >
          {item.isActive ? tu("statusActive") : tu("statusInactive")}
        </Badge>
      ),
    },
    {
      // Two dates about the same account, in one column instead of two. They
      // were the widest pair in the table and always read together anyway.
      // Sorting stays on the last login, which is the one anybody sorts by.
      key: "lastLogin", label: tu("colLastLogin"), sortable: true,
      className: "whitespace-nowrap",
      render: (item: User) => (
        <div className="text-sm leading-tight">
          <div>
            {item.lastLogin
              ? formatDate(item.lastLogin, locale, {
                  day: "2-digit", month: "short", year: "numeric",
                  hour: "2-digit", minute: "2-digit",
                })
              : <span className="text-muted-foreground">{tu("never")}</span>
            }
          </div>
          <div className="text-[11px] text-muted-foreground">
            {tu("colPasswordReset")}:{" "}
            {item.passwordChangedAt
              ? formatDate(item.passwordChangedAt, locale, {
                  day: "2-digit", month: "short", year: "numeric",
                })
              : tu("never")
            }
          </div>
        </div>
      ),
    },
    {
      key: "totpEnabled", label: "2FA",
      // The three controls used to wrap onto three lines in a narrow column,
      // which made every row in the table three lines tall. They stay on one
      // line now and the column carries its own width instead.
      className: "whitespace-nowrap",
      render: (item: User) => {
        const anyMethodActive = item.totpEnabled || item.smsAuthEnabled
        return (
          <div className="flex flex-nowrap items-center gap-1.5">
            {/* TOTP status pill — clickable to reset */}
            <button
              type="button"
              title={item.totpEnabled ? tu("totpSetTooltip") : tu("totpNotSetTooltip")}
              className={`text-[10px] px-1.5 py-0.5 rounded border font-medium transition ${
                item.totpEnabled
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                  : "bg-muted/40 text-muted-foreground border-muted"
              }`}
              onClick={async (e) => {
                e.stopPropagation()
                if (!item.totpEnabled) return
                if (!confirm(tu("totpResetConfirm"))) return
                await updateUser(item, { resetTotp: true })
              }}
            >
              TOTP {item.totpEnabled ? "✓" : "—"}
            </button>
            {/* SMS status pill — clickable to reset */}
            <button
              type="button"
              title={
                item.smsAuthEnabled
                  ? tu("smsSetTooltip", { phone: item.verifiedPhone || "—" })
                  : tu("smsNotSetTooltip")
              }
              className={`text-[10px] px-1.5 py-0.5 rounded border font-medium transition ${
                item.smsAuthEnabled
                  ? "bg-sky-50 text-sky-700 border-sky-200 hover:bg-sky-100"
                  : "bg-muted/40 text-muted-foreground border-muted"
              }`}
              onClick={async (e) => {
                e.stopPropagation()
                if (!item.smsAuthEnabled) return
                if (!confirm(tu("smsResetConfirm"))) return
                await updateUser(item, { resetSms: true })
              }}
            >
              SMS {item.smsAuthEnabled ? "✓" : "—"}
            </button>
            {/* Require 2FA toggle */}
            <button data-crm-color-role="toggle"
              type="button"
              title={tu("require2faTooltip")}
              aria-label={tu("require2faTooltip")}
              aria-pressed={item.require2fa || anyMethodActive}
              className={`relative inline-flex h-4 w-7 shrink-0 cursor-pointer rounded-full border border-transparent transition-colors ${
                item.require2fa || anyMethodActive ? "bg-green-500" : "bg-muted-foreground/40"
              }`}
              onClick={async (e) => {
                e.stopPropagation()
                await updateUser(item, { require2fa: !(item.require2fa || anyMethodActive) })
              }}
            >
              <span className={`pointer-events-none inline-block h-3 w-3 rounded-full bg-white shadow transform transition-transform ${
                item.require2fa || anyMethodActive ? "translate-x-3" : "translate-x-0"
              }`} />
            </button>
          </div>
        )
      },
    },
    {
      // The microphone used to sit as a second unlabelled switch inside the 2FA
      // cell, directly under the require-2FA one. Nobody could tell which was
      // which, and the floating assistant button covered it. A control that
      // grants a paid third-party session over the tenant's data has to be
      // readable at a glance, so it gets its own labelled column.
      key: "voiceEnabled", label: tu("voiceColumn"),
      render: (item: User) => {
        // Only admins and managers may hold it — the gate refuses other roles
        // anyway, so offering the switch would promise access that never
        // arrives. They get a dash rather than an empty cell, so the column
        // reads as "not applicable" instead of "not loaded".
        if (!(item.role === "admin" || item.role === "manager" || item.role === "superadmin")) {
          return <span className="text-muted-foreground">—</span>
        }
        return (
          <button data-crm-color-role="toggle"
            type="button"
            title={tu("voiceEnabledTooltip")}
            aria-label={tu("voiceEnabledTooltip")}
            aria-pressed={!!item.voiceEnabled}
            className={`relative inline-flex h-4 w-7 shrink-0 cursor-pointer rounded-full border border-transparent transition-colors ${
              item.voiceEnabled ? "bg-primary" : "bg-muted-foreground/40"
            }`}
            onClick={async (e) => {
              e.stopPropagation()
              await updateUser(item, { voiceEnabled: !item.voiceEnabled })
            }}
          >
            <span className={`pointer-events-none inline-block h-3 w-3 rounded-full bg-white shadow transform transition-transform ${
              item.voiceEnabled ? "translate-x-3" : "translate-x-0"
            }`} />
          </button>
        )
      },
    },
    // The boards' «Hesabatlar» tab, per person (owner, 2026-11-13: «только кому
    // доступен он мог видеть»). Shown where the organization has the boards.
    ...(orgHasBoards ? [{
      key: "boardReports", label: tu("boardReportsColumn"),
      render: (item: User) => {
        // The admin always sees them — the switch would promise a restriction that never applies.
        if (item.role === "admin" || item.role === "superadmin") return <span className="text-muted-foreground" title={tu("boardReportsAlways")}>✓</span>
        const open = !item.boardReportsHidden
        return (
          <button data-crm-color-role="toggle"
            type="button"
            data-testid="user-board-reports"
            title={tu("boardReportsTooltip")}
            aria-label={`${tu("boardReportsTooltip")}: ${item.name}`}
            aria-pressed={open}
            className={`relative inline-flex h-4 w-7 shrink-0 cursor-pointer rounded-full border border-transparent transition-colors ${
              open ? "bg-primary" : "bg-muted-foreground/40"
            }`}
            onClick={async (e) => {
              e.stopPropagation()
              await updateUser(item, { boardReportsHidden: open })
            }}
          >
            <span className={`pointer-events-none inline-block h-3 w-3 rounded-full bg-white shadow transform transition-transform ${
              open ? "translate-x-3" : "translate-x-0"
            }`} />
          </button>
        )
      },
    }] : []),
  ].map((column) => SWITCH_COLUMNS.has(column.key) ? {
    ...column,
    render: (item: User) => locked(item) ? <div inert className="opacity-50">{column.render(item)}</div> : column.render(item),
  } : column)

  if (loading) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold tracking-tight">{tu("title")}</h1>
        <div className="animate-pulse space-y-4">
          <div className="grid gap-4 md:grid-cols-4">
            {[1, 2, 3, 4].map(i => <div key={i} className="h-24 bg-muted rounded-lg" />)}
          </div>
          <div className="h-64 bg-muted rounded-lg" />
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <>
            {tu("titleWithCount", { count: users.length })} <TourReplayButton tourId="users" />
            <HelpButton slug="users" variant="label" />
          </>
        }
        description={<p className="text-sm text-muted-foreground">{ts("hintUsers")}</p>}
        actions={
          <Button data-tour-id="users-new" onClick={() => { setEditUser(undefined); setShowForm(true) }}>
            <Plus className="h-4 w-4 mr-1" /> {tu("add")}
          </Button>
        }
      />

      <div className="grid gap-4 md:grid-cols-4">
        <StatCard title={tu("statTotal")} value={users.length} icon={<Users className="h-4 w-4" />} />
        <StatCard title={tu("statActive")} value={activeCount} icon={<UserCheck className="h-4 w-4" />} />
        <StatCard title={tu("statInactive")} value={users.length - activeCount} icon={<UserX className="h-4 w-4" />} />
        <StatCard title={tu("statAdmins")} value={adminCount} icon={<Shield className="h-4 w-4" />} />
      </div>

      {/* The microphone column below says WHO may talk to the assistant; this
          says how much talking the organisation will pay for in a month. Both
          belong on the same screen — otherwise the ceiling lives in an
          environment variable nobody can see, which is where it lived when a
          customer topped up their provider balance and still read "expired".
          The two numbers are unrelated: that one is the provider's, this one is
          ours. */}
      {canEditVoiceBudget && (
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-0 flex-1">
              <Label htmlFor="voice-monthly-minutes" className="text-sm font-medium">{tu("voiceBudgetLabel")}</Label>
              <p className="mt-0.5 text-xs text-muted-foreground">{tu("voiceBudgetHint")}</p>
            </div>
            <Input
              id="voice-monthly-minutes"
              type="number"
              inputMode="numeric"
              min={voiceBudget?.min ?? 1}
              max={voiceBudget?.max ?? 100000}
              className="w-32"
              // Empty is a real state: it means "use the default", which is not
              // the same as zero and must stay expressible.
              placeholder={voiceBudget ? String(voiceBudget.default) : ""}
              value={voiceMinutesInput}
              onChange={(e) => setVoiceMinutesInput(e.target.value)}
            />
            <Button onClick={saveVoiceBudget} disabled={savingVoiceBudget}>
              {savingVoiceBudget ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
              {tc("save")}
            </Button>
          </div>
        </div>
      )}

      {users.length === 0 ? (
        <div data-tour-id="users-list" className="flex flex-col items-center justify-center rounded-lg border border-border py-12 text-center">
          <Users className="mb-3 h-9 w-9 text-muted-foreground/40" />
          <p className="font-medium">{tu("noUsers")}</p>
          <p className="mt-1 max-w-lg text-sm text-muted-foreground">{tu("noUsersHint")}</p>
          <Button className="mt-4" onClick={() => { setEditUser(undefined); setShowForm(true) }}>
            <Plus className="h-4 w-4 mr-1" /> {tu("add")}
          </Button>
        </div>
      ) : (
        <div data-tour-id="users-list">
          <DataTable<User> data={users} columns={columns} searchKey="name" searchPlaceholder={tu("searchPlaceholder")} />
        </div>
      )}

      <ReviewerAccessPanel />

      <UserFormDialog
        open={showForm}
        onOpenChange={setShowForm}
        onSaved={fetchUsers}
        editUser={editUser}
        orgId={orgId}
        availableRoles={availableRoles}
      />

      <ResetPasswordDialog
        open={!!passwordResetUser}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPasswordResetUser(undefined)
        }}
        onSaved={fetchUsers}
        user={passwordResetUser}
        orgId={orgId}
        currentUserId={session?.user?.id}
      />

      <DeleteConfirmDialog
        open={!!deleteId}
        onOpenChange={(open) => { if (!open) setDeleteId(null) }}
        onConfirm={handleDelete}
        title={tu("deleteTitle")}
        description={tu("deleteDescription", { name: deleteName })}
        itemName={deleteName}
      />
    </div>
  )
}
