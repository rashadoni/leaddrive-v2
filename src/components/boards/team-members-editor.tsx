"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"
import { Check, Pencil, UserMinus, UserPlus, X } from "lucide-react"
import { NewTeamUserDialog } from "@/components/boards/new-team-user-dialog"
import { NAME_IS_EMAIL, nameLooksLikeEmail } from "@/lib/user-name"
import type { TeamDTO, TeamRole } from "@/lib/tasks/board-teams"
import { userOpensModule } from "@/lib/user-module-access"

export interface TeamPerson { id: string; name: string; isActive?: boolean; role?: string; hiddenModules?: string[] | null }

const initials = (name: string) => name.split(/\s+/u).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("")

/**
 * A team's «Üzvlər» tab. Everybody sees who is in the team; the admin changes
 * it right here (Nazrin, Zeytun, 2026-12-01: «bu komandada kim lazım deyilsə
 * silim, kimisə adını dəyişim, kimisə əlavə edim»; owner: «Да, делай»):
 * add a person to the team, their role, take them out of the team — the
 * account stays — and fix a person's name. A NEW person is made with «Yeni işçi
 * əlavə et» (2026-12-02: the pencil was used for that, and a colleague's account
 * got the newcomer's e-mail as its name); the name field refuses an address. The same endpoints as «Komandalar
 * və istifadəçilər», so a person is in one team at most and the server decides.
 */
export function TeamMembersEditor({ team, teams, people, canManage, onChanged }: {
  team: TeamDTO
  /** Every team — to say where a person to be added is now. */
  teams: readonly TeamDTO[]
  /** The organization's people; the admin's «add» list offers those the boards are open to. */
  people: readonly TeamPerson[]
  canManage: boolean
  onChanged: () => Promise<void> | void
}) {
  const t = useTranslations("boardTeams")
  const [error, setError] = useState<"save" | "email" | null>(null)
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [naming, setNaming] = useState<{ userId: string; name: string } | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)

  const send = async (url: string, method: string, body: unknown): Promise<boolean> => {
    setError(null)
    setBusy(true)
    const res = await fetch(url, { method, credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null)
    setBusy(false)
    if (!res?.ok) {
      const json = await res?.json().catch(() => null)
      setError(json?.code === NAME_IS_EMAIL ? "email" : "save")
      return false
    }
    await onChanged()
    return true
  }
  const teamOf = new Map<string, string>()
  for (const other of teams) for (const member of other.members) teamOf.set(member.userId, other.name)
  const inTeam = new Set(team.members.map((member) => member.userId))
  const candidates = people.filter((person) => person.isActive !== false && !inTeam.has(person.id) && userOpensModule(person, "boards"))

  const saveName = async () => {
    if (!naming) return
    const name = naming.name.trim()
    const before = team.members.find((member) => member.userId === naming.userId)?.name
    if (!name || name === before) { setNaming(null); return }
    // An address in the name is a new person meant: they are made with «Yeni işçi əlavə et».
    if (nameLooksLikeEmail(name)) { setError("email"); return }
    if (await send(`/api/v1/users/${encodeURIComponent(naming.userId)}`, "PUT", { name })) setNaming(null)
  }

  return (
    <div className="space-y-2" data-testid="team-members-tab">
      {canManage && (
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="team-member-add" className="text-sm font-medium">{t("addToTeam")}</label>
          <select
            id="team-member-add"
            data-testid="team-member-add"
            value=""
            disabled={busy || candidates.length === 0}
            onChange={(e) => { if (e.target.value) void send("/api/v1/tasks/teams/members", "PUT", { userId: e.target.value, teamId: team.id }) }}
            className="h-9 min-w-64 max-w-full rounded-lg border border-input bg-background px-3 text-sm"
          >
            <option value="">{candidates.length ? t("pickPerson") : t("everyoneInTeam")}</option>
            {candidates.map((person) => {
              const now = teamOf.get(person.id)
              return <option key={person.id} value={person.id}>{now ? `${person.name} — ${t("nowIn", { team: now })}` : person.name}</option>
            })}
          </select>
          <button
            type="button"
            data-testid="team-member-new"
            onClick={() => { setError(null); setNaming(null); setAdding(true) }}
            className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-lg border border-input bg-background px-3 text-sm font-medium hover:bg-muted"
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" /> {t("newEmployee")}
          </button>
        </div>
      )}
      {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2 text-sm text-destructive">{t(error === "email" ? "nameIsEmail" : "saveFailed")}</p>}
      <div className="overflow-hidden rounded-xl border border-border bg-card" data-testid="team-members">
        <table className="w-full text-sm">
          <thead>
            <tr className="h-11 border-b border-border text-left text-muted-foreground">
              <th className="px-3.5 font-normal">{t("colName")}</th>
              <th className="w-48 px-3.5 font-normal">{t("colTeamRole")}</th>
              {canManage && <th className="w-80 px-3.5 font-normal"><span className="sr-only">{t("removeFromTeam")}</span></th>}
            </tr>
          </thead>
          <tbody>
            {team.members.map((member) => (
              <tr key={member.userId} className="h-[49px] border-b border-border last:border-0" data-testid="team-member-row" data-user={member.userId}>
                <td className="px-3.5">
                  {naming?.userId === member.userId ? (
                    <span className="flex items-center gap-1.5">
                      <input
                        autoFocus
                        aria-label={`${t("rename")}: ${member.name}`}
                        data-testid="team-member-name-input"
                        value={naming.name}
                        maxLength={200}
                        onChange={(e) => setNaming({ userId: member.userId, name: e.target.value })}
                        onKeyDown={(e) => { if (e.key === "Enter") void saveName(); if (e.key === "Escape") setNaming(null) }}
                        className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm"
                      />
                      <button type="button" aria-label={t("save")} data-testid="team-member-name-save" onClick={() => void saveName()} disabled={busy} className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-muted"><Check className="h-4 w-4" /></button>
                      <button type="button" aria-label={t("cancel")} onClick={() => setNaming(null)} className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"><X className="h-4 w-4" /></button>
                    </span>
                  ) : (
                    <span className="group flex items-center gap-2.5">
                      <span className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full bg-muted text-[11px] text-muted-foreground" aria-hidden="true">{initials(member.name)}</span>
                      <span className="min-w-0 truncate">{member.name}</span>
                      {canManage && (
                        <button type="button" title={t("rename")} aria-label={`${t("rename")}: ${member.name}`} data-testid="team-member-rename" onClick={() => setNaming({ userId: member.userId, name: member.name })} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </span>
                  )}
                </td>
                <td className="border-l border-border px-3.5">
                  {canManage ? (
                    <select
                      aria-label={`${t("colTeamRole")}: ${member.name}`}
                      data-testid="team-member-role"
                      value={member.role}
                      disabled={busy}
                      onChange={(e) => void send("/api/v1/tasks/teams/members", "PUT", { userId: member.userId, teamId: team.id, role: e.target.value as TeamRole })}
                      className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm"
                    >
                      <option value="member">{t("roleMember")}</option>
                      <option value="leader">{t("roleLeader")}</option>
                    </select>
                  ) : member.role === "leader" ? t("roleLeader") : t("roleMember")}
                </td>
                {canManage && (
                  <td className="border-l border-border px-3.5">
                    {removing === member.userId ? (
                      <span className="flex items-center gap-1.5 whitespace-nowrap">
                        <span className="text-xs text-muted-foreground">{t("removeFromTeamAsk")}</span>
                        <button type="button" data-testid="team-member-remove-yes" disabled={busy} onClick={() => void send("/api/v1/tasks/teams/members", "PUT", { userId: member.userId, teamId: null, fromTeamId: team.id }).then((ok) => { if (ok) setRemoving(null) })} className="h-7 rounded-md bg-destructive/10 px-2.5 text-xs font-medium text-destructive hover:bg-destructive/15">{t("removeFromTeamYes")}</button>
                        <button type="button" onClick={() => setRemoving(null)} className="h-7 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted">{t("no")}</button>
                      </span>
                    ) : (
                      <button type="button" data-testid="team-member-remove" onClick={() => setRemoving(member.userId)} className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">
                        <UserMinus className="h-4 w-4" aria-hidden="true" /> {t("removeFromTeam")}
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
            {team.members.length === 0 && <tr><td colSpan={canManage ? 3 : 2} className="px-3.5 py-8 text-center text-muted-foreground">{t("noMembers")}</td></tr>}
          </tbody>
        </table>
      </div>
      {adding && (
        <NewTeamUserDialog
          teams={teams}
          defaultTeam={team.id}
          onClose={() => setAdding(false)}
          onAdded={async () => { setAdding(false); await onChanged() }}
        />
      )}
    </div>
  )
}
