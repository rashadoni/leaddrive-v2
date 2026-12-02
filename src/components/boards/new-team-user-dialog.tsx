"use client"

import { useMemo, useState } from "react"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { Loader2, X } from "lucide-react"
import { PasswordActions, PasswordInput, PasswordRules, generateTemporaryPassword, passwordIsAcceptable } from "@/components/settings/password-field"
import { orgFromSession } from "@/lib/nav-items"
import { tenantHideableModules } from "@/lib/user-module-access"
import { nameLooksLikeEmail } from "@/lib/user-name"
import type { TeamDTO } from "@/lib/tasks/board-teams"

/**
 * «İstifadəçi əlavə et» — a new person with a login of their own, straight into a team. The admin
 * types the password and hands it over (owner, 2026-11-14: «Оставить пароль»). Used on «Komandalar
 * və istifadəçilər» and on a team's «Üzvlər» tab (Nazrin, 2026-12-02: «burada add yoxdur»).
 */
export function NewTeamUserDialog({ teams, defaultTeam, onClose, onAdded }: {
  teams: readonly TeamDTO[]
  /** The team the person goes to unless the admin picks another; "" = none. */
  defaultTeam: string
  onClose: () => void
  onAdded: () => void | Promise<void>
}) {
  const t = useTranslations("boardTeams")
  const { data: session } = useSession()
  // A person added here works on the boards: the other sections stay closed until the admin opens them on the user card.
  const hiddenModules = useMemo(
    () => tenantHideableModules(orgFromSession(session?.user)).filter((id) => id !== "boards"),
    [session?.user?.id, session?.user?.organizationId], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [teamId, setTeamId] = useState(defaultTeam)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The newcomer's address goes in «E-poçt», not in the name (src/lib/user-name.ts).
  const nameIsEmail = nameLooksLikeEmail(name)
  const valid = name.trim().length > 0 && !nameIsEmail && /.+@.+\..+/u.test(email.trim()) && passwordIsAcceptable(password)

  const submit = async () => {
    if (!valid || saving) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch("/api/v1/users", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), email: email.trim(), password, role: "sales", hiddenModules }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) { setError(typeof json?.error === "string" ? json.error : t("saveFailed")); return }
      const userId = json?.data?.id
      if (userId && teamId) {
        await fetch("/api/v1/tasks/teams/members", {
          method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId, teamId }),
        }).catch(() => null)
      }
      await onAdded()
    } catch {
      setError(t("saveFailed"))
    } finally {
      setSaving(false)
    }
  }
  const field = "h-10 w-full rounded-lg border border-input bg-background px-3 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
  const label = "mb-1.5 block text-sm font-medium"

  return (
    // A window taller than a laptop's screen (the password's rules) scrolls as a whole instead of losing its top and its buttons.
    <div className="fixed inset-0 z-50 flex overflow-y-auto bg-black/50 p-4" onClick={onClose} onKeyDown={(e) => { if (e.key === "Escape") onClose() }}>
      <div data-crm-dialog="" role="dialog" aria-modal="true" aria-labelledby="team-user-title" className="m-auto w-full max-w-md rounded-xl border border-border/60 bg-card p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 id="team-user-title" className="text-lg font-semibold tracking-tight">{t("addUser")}</h2>
            <p className="mt-1 text-sm leading-5 text-muted-foreground">{t("addUserHint")}</p>
          </div>
          <button type="button" aria-label={t("close")} onClick={onClose} className="-mr-1.5 -mt-1.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"><X className="h-4 w-4" /></button>
        </div>
        <div className="grid gap-4">
          <div>
            <label className={label} htmlFor="team-user-name">{t("colName")}</label>
            <input id="team-user-name" data-testid="teams-new-user-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} aria-invalid={nameIsEmail || undefined} aria-describedby={nameIsEmail ? "team-user-name-email" : undefined} className={field} />
            {nameIsEmail && <p id="team-user-name-email" className="mt-1.5 text-xs leading-5 text-destructive">{t("nameIsEmailInDialog")}</p>}
          </div>
          <div>
            <label className={label} htmlFor="team-user-email">{t("email")}</label>
            <input id="team-user-email" data-testid="teams-new-user-email" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="ad.soyad@company.az" className={field} />
          </div>
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <label className="block text-sm font-medium" htmlFor="team-user-password">{t("password")}</label>
              <PasswordActions
                className="mt-0"
                value={password}
                onGenerate={() => {
                  setPassword(generateTemporaryPassword())
                  // A password made up here has to be read to be handed over.
                  setShowPassword(true)
                }}
              />
            </div>
            {/* The same box as «Ayarlar → İstifadəçilər» (owner, 2026-11-14: «Да, добавь» — «и показать пароль»): the
                server's rules while typing, the eye, «make one up» and «copy» — the admin hands the password over. */}
            <PasswordInput
              id="team-user-password"
              name="new-user-password"
              testId="teams-new-user-password"
              value={password}
              onChange={setPassword}
              visible={showPassword}
              onToggleVisible={() => setShowPassword((shown) => !shown)}
              describedBy="team-user-password-rules"
              invalid={password !== "" && !passwordIsAcceptable(password)}
              className="bg-background focus-visible:border-input focus-visible:ring-ring/50"
            />
            <p className="mt-1.5 text-xs leading-5 text-muted-foreground">{t("passwordHint")}</p>
            <PasswordRules id="team-user-password-rules" password={password} />
          </div>
          <div>
            <label className={label} htmlFor="team-user-team">{t("colTeam")}</label>
            <select id="team-user-team" data-testid="teams-new-user-team" value={teamId} onChange={(e) => setTeamId(e.target.value)} className={field}>
              <option value="">{t("noTeam")}</option>
              {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
            </select>
          </div>
        </div>
        {error && <p role="alert" className="mt-4 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-10 rounded-lg border border-input px-4 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">{t("cancel")}</button>
          <button type="button" data-crm-button="default" data-testid="teams-new-user-save" disabled={!valid || saving} onClick={() => void submit()} className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50">
            {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} {t("add")}
          </button>
        </div>
      </div>
    </div>
  )
}
