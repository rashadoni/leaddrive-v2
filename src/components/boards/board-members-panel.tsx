"use client"

import { useEffect, useMemo, useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2, Plus } from "lucide-react"
import { MEMBER_FLAGS, MemberPicker, type OrgUser, type PickerState } from "@/components/boards/member-picker"

interface PermissionRow { userId: string; canView: boolean; user?: { id: string; name: string } | null }

async function readPermissions(divisionId: string): Promise<PermissionRow[] | null> {
  const res = await fetch(`/api/v1/board-permissions?divisionId=${encodeURIComponent(divisionId)}`, { credentials: "include" }).catch(() => null)
  if (!res?.ok) return null
  const json = await res.json().catch(() => null)
  return (json?.data?.permissions ?? []) as PermissionRow[]
}

/**
 * «Üzvlər» — who works on this board (Bordio's Members tool). The same grants
 * the board's edit dialog writes (`BoardPermission`, full access): tick people
 * and press «Yadda saxla». People who come with the department are listed
 * apart — they are given or taken on the department, not here; so are the people
 * of the team that owns the board or its department (lib/tasks/team-boards.ts) —
 * given or taken on «Komandalar». Admins see every board and are not listed.
 *
 * A team's board shows the team first, and of the rest only the people ticked here: Nazrin
 * (Zeytun, 2026-12-10) — «зачем я должна видеть HR-ские… других людей… в моём борде они не
 * должны быть». Someone from outside the team is added behind «Komandadan kənar birini əlavə et». Only for the roles that may manage a board (the
 * permissions API refuses everyone else).
 */
export function BoardMembersPanel({ divisionId, parentDivisionId, parentName }: {
  divisionId: string
  parentDivisionId?: string | null
  parentName?: string | null
}) {
  const t = useTranslations("board")
  const [users, setUsers] = useState<OrgUser[]>([])
  const [usersState, setUsersState] = useState<PickerState>("loading")
  const [original, setOriginal] = useState<Set<string>>(new Set())
  const [members, setMembers] = useState<Set<string>>(new Set())
  const [inherited, setInherited] = useState<{ id: string; name: string }[]>([])
  const [fromTeam, setFromTeam] = useState<{ name: string; people: { id: string; name: string }[] } | null>(null)
  // A team's board: the people outside the team are listed only when asked for.
  const [showOutside, setShowOutside] = useState(false)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let alive = true
    Promise.all([
      fetch("/api/v1/users/assignable?module=boards", { credentials: "include" }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      readPermissions(divisionId),
      parentDivisionId ? readPermissions(parentDivisionId) : Promise.resolve([] as PermissionRow[]),
      fetch("/api/v1/tasks/teams", { credentials: "include" }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([usersRes, own, parent, teamsRes]) => {
      if (!alive) return
      if (usersRes) { setUsers(usersRes.data ?? []); setUsersState("ready") } else setUsersState("error")
      const direct = new Set((own ?? []).filter((row) => row.canView).map((row) => row.userId))
      const deniedHere = new Set((own ?? []).filter((row) => !row.canView).map((row) => row.userId))
      setOriginal(direct)
      setMembers(new Set(direct))
      setInherited((parent ?? [])
        .filter((row) => row.canView && !deniedHere.has(row.userId))
        .map((row) => ({ id: row.userId, name: row.user?.name ?? row.userId })))
      // The team that owns this board or its department: its people work here without a tick.
      const deniedAbove = new Set((parent ?? []).filter((row) => !row.canView).map((row) => row.userId))
      const teams = (teamsRes?.data?.teams ?? []) as Array<{ name: string; boards?: { id: string }[]; members: { userId: string; name: string }[] }>
      const owner = teams.find((team) => (team.boards ?? []).some((board) => board.id === divisionId || board.id === parentDivisionId))
      setFromTeam(owner ? {
        name: owner.name,
        people: owner.members
          .filter((m) => !deniedHere.has(m.userId) && (direct.has(m.userId) || !deniedAbove.has(m.userId)))
          .map((m) => ({ id: m.userId, name: m.name })),
      } : null)
    })
    return () => { alive = false }
  }, [divisionId, parentDivisionId, reloadKey])

  const changed = useMemo(
    () => members.size !== original.size || [...members].some((id) => !original.has(id)),
    [members, original],
  )

  async function save() {
    if (!changed || saving) return
    setSaving(true)
    setMessage(null)
    const toAdd = [...members].filter((id) => !original.has(id))
    const toRemove = [...original].filter((id) => !members.has(id))
    const results = await Promise.allSettled([
      ...toAdd.map((userId) => fetch("/api/v1/board-permissions", {
        method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include",
        body: JSON.stringify({ userId, divisionId, ...MEMBER_FLAGS }),
      }).then((r) => { if (!r.ok) throw new Error("grant") })),
      ...toRemove.map((userId) => fetch(`/api/v1/board-permissions?userId=${encodeURIComponent(userId)}&divisionId=${encodeURIComponent(divisionId)}`, {
        method: "DELETE", credentials: "include",
      }).then((r) => { if (!r.ok) throw new Error("revoke") })),
    ])
    const failed = results.some((result) => result.status === "rejected")
    setMessage({ ok: !failed, text: failed ? t("changeFailed") : t("membersSaved") })
    setReloadKey((key) => key + 1)
    setSaving(false)
  }

  const inTeam = new Set((fromTeam?.people ?? []).map((person) => person.id))
  const outside = users.filter((user) => !inTeam.has(user.id))
  const toggle = (id: string) => setMembers((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next })

  return (
    <div className="max-w-2xl px-5 pb-8 pt-3" data-testid="board-members">
      <p className="mb-3 text-sm text-muted-foreground">{t("membersAdminsNote")}</p>

      {fromTeam && (
        <div className="mb-6" data-testid="board-members-team">
          <h2 className="mb-1 text-sm font-semibold">{t("membersFromTeam", { name: fromTeam.name })}</h2>
          {fromTeam.people.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("membersFromTeamNone")}</p>
          ) : (
            <ul className="flex flex-wrap gap-1.5">
              {fromTeam.people.map((person) => (
                <li key={person.id} className="rounded-full border px-2.5 py-0.5 text-sm">{person.name}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <h2 className="mb-1 text-sm font-semibold">{fromTeam ? t("membersOutsideTeam") : t("membersDirect")}</h2>
      {fromTeam && !showOutside ? (
        <div data-testid="board-members-outside">
          {/* Those on the board now, and any unticked before saving — an untick does not make the row vanish. */}
          {outside.some((user) => original.has(user.id) || members.has(user.id)) ? (
            <div className="rounded-md border">
              {outside.filter((user) => original.has(user.id) || members.has(user.id)).map((user) => (
                <label key={user.id} className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm hover:bg-muted">
                  <input type="checkbox" checked={members.has(user.id)} onChange={() => toggle(user.id)} />
                  <span className="truncate">{user.name}</span>
                  {user.email && <span className="ml-auto truncate text-xs text-muted-foreground">{user.email}</span>}
                </label>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("membersOutsideNone")}</p>
          )}
          <button
            type="button"
            data-testid="board-members-add-outside"
            onClick={() => setShowOutside(true)}
            className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-input bg-background px-3 py-1.5 text-sm font-medium hover:bg-muted"
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> {t("membersAddOutside")}
          </button>
        </div>
      ) : (
        <MemberPicker
          users={fromTeam ? outside : users}
          state={usersState}
          selected={members}
          fullHeight
          onToggle={toggle}
        />
      )}
      <div className="mt-3 flex items-center gap-3">
        <button
          type="button"
          data-crm-button="default"
          onClick={save}
          disabled={!changed || saving}
          className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {t("membersSave")}
        </button>
        {message && <span className={`text-sm ${message.ok ? "text-muted-foreground" : "text-destructive"}`}>{message.text}</span>}
      </div>

      {parentDivisionId && (
        <div className="mt-6">
          <h2 className="mb-1 text-sm font-semibold">{t("membersFromDepartment", { name: parentName ?? "" })}</h2>
          {inherited.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("noInheritedAccess")}</p>
          ) : (
            <ul className="flex flex-wrap gap-1.5">
              {inherited.map((person) => (
                <li key={person.id} className="rounded-full border px-2.5 py-0.5 text-sm">{person.name}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
