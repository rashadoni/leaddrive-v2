"use client"

/**
 * «Rollar və giriş» (owner, 2027-01-01, docs/mockups/roles — «строй роли по этому макету»): pick a role, press what it
 * may do, see at once what its menu becomes. Levels are asked of `checkPermission` itself, so the screen cannot promise
 * what the server will refuse. Nothing is sent until «Yadda saxla», and only what was changed.
 */
import { useCallback, useEffect, useState } from "react"
import { Plus } from "lucide-react"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import { HelpButton } from "@/components/help/help-button"
import { ModuleTile } from "@/components/module-tile"
import { countChanges, NO_DRAFT, type Board, type Draft, type Group, type Icon } from "@/components/roles/model"
import { RoleCompare } from "@/components/roles/role-compare"
import { RoleDetail } from "@/components/roles/role-detail"
import { GiveRoleDialog, NewRoleDialog, RenameRoleDialog, useRefusal } from "@/components/roles/role-dialogs"
import { useAutoTour } from "@/components/tour/tour-provider"
import { TourReplayButton } from "@/components/tour/tour-replay-button"
import { Button } from "@/components/ui/button"
import { hasModule } from "@/lib/modules"
import { orgFromSession } from "@/lib/nav-items"
import type { RoleConfig } from "@/lib/org-roles"
import { setClientRoleAccess } from "@/lib/role-access"
import { rolePicture } from "@/lib/role-names"
import { HIDEABLE_MODULE_SCOPES } from "@/lib/user-access-summary"
import { tenantHideableModules, USER_HIDEABLE_MODULE_IDS } from "@/lib/user-module-access"
import { userModuleOptions } from "@/lib/user-module-options"
import { cn } from "@/lib/utils"

const URL_ = "/api/v1/settings/roles"
/** A tick of the user card → the picture «Все модули» draws it with, where the two go by different names. */
const PICTURES: Record<string, string> = {
  booking: "meetings", omnichannel: "omni", voip: "calls", mtm: "field", analytics: "reports", "public-sector": "publicSector", "workforce-hrm": "hrm", ai: "davinci",
}

export default function RolesSettingsPage() {
  const { data: session, update: updateSession } = useSession()
  const t = useTranslations("rolesBoard")
  const ts = useTranslations("settings")
  const tn = useTranslations("nav")
  const refusal = useRefusal()
  useAutoTour("roles")

  const [board, setBoard] = useState<Board | null>(null)
  const [failed, setFailed] = useState(false)
  const [draft, setDraft] = useState<Draft>(NO_DRAFT)
  const [current, setCurrent] = useState("sales")
  const [view, setView] = useState<"one" | "all">("one")
  const [open, setOpen] = useState<"new" | "rename" | "delete" | "give" | null>(null)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const load = useCallback(async () => {
    const response = await fetch(URL_).catch(() => null)
    const data = response?.ok ? ((await response.json()) as { data: Board }).data : null
    if (data?.people) { setBoard(data); setFailed(false) } else setFailed(true)
  }, [])
  useEffect(() => { void load() }, [load])

  const changes = countChanges(draft)
  const guard = useLeaveGuard(changes > 0)

  // The same blocks, in the same order, as the ticks on the user card — and only what this organization has.
  const user = session?.user
  const org = orgFromSession(user)
  const superadmin = user?.role === "superadmin"
  const groups: Group[] = [
    ...userModuleOptions(superadmin ? USER_HIDEABLE_MODULE_IDS : tenantHideableModules(org), (key) => tn(key as never))
      .map(({ id, label }) => ({ id: id as string, label, picture: PICTURES[id] ?? id, scopes: HIDEABLE_MODULE_SCOPES[id] })),
    ...(superadmin || hasModule(org, "ai") ? [{ id: "ai", label: ts("module_ai"), picture: "davinci", scopes: ["ai"] }] : []),
    { id: "settings", label: tn("groups.Settings" as never), picture: "settings", scopes: ["settings"] },
  ]
  const scopeName = (group: Group, scope: string) =>
    group.id === "personnel" || !ts.has(`module_${scope}`) ? group.label : ts(`module_${scope}` as never)
  const roleName = (role: RoleConfig) => draft.own[role.id]?.name ?? (ts.has(`role_${role.id}`) ? ts(`role_${role.id}` as never) : role.name)
  const nameOf = (id: string) => {
    const role = board?.roles.find((one) => one.id === id)
    return role ? roleName(role) : ts.has(`role_${id}`) ? ts(`role_${id}` as never) : id
  }

  const change = (next: Draft) => { setProblem(null); setDraft(next) }

  const save = async () => {
    setSaving(true)
    setProblem(null)
    const response = await fetch(URL_, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(draft) }).catch(() => null)
    const answer = (await response?.json().catch(() => null)) as { data?: Board; code?: string } | null
    setSaving(false)
    if (!response?.ok || !answer?.data) { setProblem(refusal(answer?.code ?? "FAILED")); return }
    setBoard(answer.data)
    setDraft(NO_DRAFT)
    // The buttons of this tab follow at once; the session, and other tabs, on its next read.
    setClientRoleAccess(answer.data.roleAccess)
    void updateSession?.()?.catch(() => undefined)
    toast.success(t("saved"))
  }

  const remove = async () => {
    const response = await fetch(`${URL_}?id=${encodeURIComponent(current)}`, { method: "DELETE" })
    if (!response.ok) throw new Error(refusal(((await response.json().catch(() => null)) as { code?: string } | null)?.code ?? "FAILED"))
    const without = <T,>(part: Record<string, T>) => Object.fromEntries(Object.entries(part).filter(([id]) => id !== current))
    setDraft((now) => ({ access: without(now.access), reach: without(now.reach), hidden: without(now.hidden), own: without(now.own) }))
    setOpen(null)
    setCurrent("sales")
    await load()
  }

  if (!board) {
    return failed
      ? <div className="space-y-3 rounded-2xl border p-6"><p>{t("loadFailed")}</p><Button variant="outline" onClick={() => void load()}>{t("again")}</Button></div>
      : <div className="animate-pulse space-y-4" aria-busy="true"><div className="h-10 w-72 rounded-lg bg-muted" /><div className="h-40 rounded-2xl bg-muted" /><div className="h-96 rounded-2xl bg-muted" /></div>
  }
  const role = board.roles.find((one) => one.id === current) ?? board.roles[1]!

  return (
    <div className="space-y-5 pb-24">
      <header className="flex flex-wrap items-start justify-between gap-4" data-tour-id="roles-header">
        <div>
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight">{t("title")} <HelpButton slug="roles" variant="label" /><TourReplayButton tourId="roles" /></h1>
          <p className="mt-1 text-muted-foreground">{t("about")}</p>
        </div>
        <Button variant="outline" className="h-11 !rounded-xl px-5" onClick={() => setOpen("new")} data-testid="role-new"><Plus aria-hidden />{t("new.title")}</Button>
      </header>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(180px,1fr))]" aria-label={t("list")} data-tour-id="roles-list">
        {board.roles.map((one) => {
          const count = board.people.filter((person) => person.role === one.id).length
          const on = view === "one" && role.id === one.id
          return (
            <button key={one.id} type="button" aria-pressed={on} data-role={one.id} onClick={() => { setCurrent(one.id); setView("one") }}
              className={cn("grid content-start gap-1 rounded-2xl border-2 bg-card p-3.5 text-left transition-colors hover:border-orange-400", on && "border-orange-600")}>
              <ModuleTile moduleId={rolePicture({ ...one, icon: draft.own[one.id]?.icon ?? one.icon })} size={38} />
              <b className="text-[15px] [overflow-wrap:anywhere]">{roleName(one)}</b>
              <span className="text-sm text-muted-foreground">{one.isSystem ? t(`what.${one.id}` as never) : t("what.own")}</span>
              <span className="text-sm text-muted-foreground">{t("people", { count })}</span>
            </button>
          )
        })}
      </section>

      <div className="inline-flex rounded-xl bg-muted p-1" role="group" aria-label={t("look")} data-tour-id="roles-matrix">
        {(["one", "all"] as const).map((one) => (
          <button key={one} type="button" aria-pressed={view === one} data-view={one} onClick={() => setView(one)} className={cn("min-h-10 rounded-lg px-4 text-[15px] font-semibold", view === one ? "bg-background shadow-sm" : "text-muted-foreground")}>{t(`view.${one}`)}</button>
        ))}
      </div>

      {view === "one"
        ? <div data-tour-id="roles-user-access"><RoleDetail board={board} draft={draft} role={role} name={roleName(role)} groups={groups} scopeName={scopeName} change={change}
            onGive={() => setOpen("give")} onRename={() => setOpen("rename")} onDelete={() => setOpen("delete")} /></div>
        : <RoleCompare board={board} draft={draft} current={role.id} roleName={roleName} groups={groups} scopeName={scopeName} change={change} />}

      {changes > 0 && (
        <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-center gap-3 rounded-2xl bg-[#2b1f18] p-3 text-white shadow-lg" data-testid="roles-bar">
          <span className="text-[15px]" role="status">{problem ?? t("changes", { count: changes })}</span>
          <button type="button" className="min-h-11 rounded-xl border border-stone-500 px-4 font-semibold hover:bg-white/10" onClick={() => change(NO_DRAFT)} data-testid="roles-undo">{t("undo")}</button>
          <Button data-crm-accent="" className="h-11 !rounded-xl px-6 text-[15px]" disabled={saving} onClick={() => void save()} data-testid="roles-save">{t("save")}</Button>
        </div>
      )}

      {open === "new" && <NewRoleDialog roles={board.roles} roleName={roleName} onClose={() => setOpen(null)} onMade={(id) => { setOpen(null); void load().then(() => { setCurrent(id); setView("one") }) }} />}
      {open === "rename" && <RenameRoleDialog role={draft.own[role.id] ?? { name: role.name, icon: (role.icon ?? "star") as Icon }} onClose={() => setOpen(null)}
        onDone={(look) => { change({ ...draft, own: { ...draft.own, [role.id]: look } }); setOpen(null) }} />}
      {open === "give" && <GiveRoleDialog role={role.id} title={roleName(role)} people={board.people} nameOf={nameOf} onClose={() => setOpen(null)}
        onGiven={(id) => setBoard({ ...board, people: board.people.map((person) => (person.id === id ? { ...person, role: role.id } : person)) })} />}
      <DeleteConfirmDialog open={open === "delete"} onOpenChange={(next) => { if (!next) setOpen(null) }} onConfirm={remove} title={t("delete")} itemName={roleName(role)} />
      <LeaveGuardDialog guard={guard} title={t("leave.title")} description={t("leave.about")} confirmLabel={t("leave.go")} />
    </div>
  )
}
