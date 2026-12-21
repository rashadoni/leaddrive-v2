"use client"

/**
 * Personnel → «Elanlar» (step 6 of the mock «Панель, карточка сотрудника, SİMA»): HR writes an announcement for the
 * whole company or one department, pins what must stay on top, and may send a push to everyone it is for; employees
 * read it on the kabinet panel and in Time. Beside it, the birthdays of the next month and the company's switch
 * (src/lib/mtm/announcements-store.ts).
 */
import { useCallback, useEffect, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Bell, Cake, Megaphone, Pencil, Pin, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { formatDate } from "@/lib/format-date"
import { ANNOUNCEMENT_BODY_MAX, ANNOUNCEMENT_TITLE_MAX, announcementProblem, type AnnouncementProblem } from "@/lib/mtm/announcements"
import type { AnnouncementRow, AnnouncementsPage } from "@/lib/mtm/announcements-store"

const BASE = "/api/v1/mtm/attendance"
type Draft = { id: string | null; title: string; body: string; pinned: boolean; departmentId: string; showUntil: string; notify: boolean; updatedAt: string | null; notified: boolean }
const EMPTY: Draft = { id: null, title: "", body: "", pinned: false, departmentId: "", showUntil: "", notify: true, updatedAt: null, notified: false }

export function MtmAttendanceAnnouncementsPage() {
  const t = useTranslations("personnelAnnouncements"), locale = useLocale()
  const [page, setPage] = useState<AnnouncementsPage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [problem, setProblem] = useState<AnnouncementProblem | null>(null)
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [switching, setSwitching] = useState(false)

  const load = useCallback(async () => {
    try {
      const response = await fetch(`${BASE}/announcements`, { cache: "no-store" })
      const body = await response.json().catch(() => null)
      if (!response.ok || body?.success !== true) { setError(response.status === 403 ? t("managersOnly") : t("errors.failed")); return }
      setPage(body.data); setError(null)
    } catch { setError(t("errors.failed")) }
  }, [t])
  useEffect(() => { void load() }, [load])

  const day = (key: string) => formatDate(`${key}T12:00:00Z`, locale, { day: "numeric", month: "long", timeZone: "UTC" })
  const fullDay = (key: string) => formatDate(`${key}T12:00:00Z`, locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
  const problemText = (field: AnnouncementProblem["field"]) => problem && problem.field === field ? t(`problems.${field}.${problem.problem}`) : null

  const edit = (row: AnnouncementRow) => {
    setDraft({ id: row.id, title: row.title, body: row.body, pinned: row.pinned, departmentId: row.department?.id ?? "", showUntil: row.showUntil ?? "",
      notify: false, updatedAt: row.updatedAt, notified: row.notified })
    setProblem(null); setTried(false); setNotice(null)
  }
  const change = (next: Partial<Draft>) => setDraft((current) => {
    const value = current ? { ...current, ...next } : current
    if (value && tried && page) setProblem(announcementProblem({ title: value.title.trim(), body: value.body.trim(), showUntil: value.showUntil || null }, page.today))
    return value
  })

  const save = async () => {
    if (!draft || !page) return
    setTried(true)
    const local = announcementProblem({ title: draft.title.trim(), body: draft.body.trim(), showUntil: draft.showUntil || null }, page.today)
    setProblem(local)
    if (local) return
    setSaving(true); setNotice(null)
    try {
      const response = await fetch(draft.id ? `${BASE}/announcements/${encodeURIComponent(draft.id)}` : `${BASE}/announcements`, {
        method: draft.id ? "PATCH" : "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: draft.title, body: draft.body, pinned: draft.pinned, departmentId: draft.departmentId || null, showUntil: draft.showUntil || null,
          notify: draft.notify && !draft.notified, ...(draft.updatedAt ? { expectedUpdatedAt: draft.updatedAt } : {}) }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok || body?.success !== true) {
        if (body?.field) setProblem({ field: body.field, problem: body.problem })
        else setNotice(body?.code === "MTM_ATTENDANCE_ANNOUNCEMENT_STALE" ? t("errors.stale") : body?.code === "MTM_ATTENDANCE_ANNOUNCEMENTS_FULL" ? t("errors.full") : t("errors.failed"))
        return
      }
      setNotice(draft.id ? t("saved") : draft.notify ? t("publishedAndTold") : t("published"))
      setDraft(null); await load()
    } catch { setNotice(t("errors.failed")) } finally { setSaving(false) }
  }

  const remove = async (id: string) => {
    setDeleting(null); setNotice(null)
    const response = await fetch(`${BASE}/announcements/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null)
    if (!response?.ok) { setNotice(t("errors.failed")); return }
    setNotice(t("deleted")); await load()
  }

  const switchBirthdays = async (shown: boolean) => {
    setSwitching(true)
    try {
      const response = await fetch(`${BASE}/policy`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ attendanceBirthdaysShown: shown }) })
      if (!response.ok) setNotice(t("errors.failed"))
      await load()
    } finally { setSwitching(false) }
  }

  if (error) return <div className="space-y-4"><h1 className="text-2xl font-semibold">{t("pageTitle")}</h1>
    <p className="rounded-md border border-l-4 border-l-amber-500 bg-card px-4 py-3 text-sm" role="alert">{error}</p></div>
  if (!page) return <div className="space-y-4"><h1 className="text-2xl font-semibold">{t("pageTitle")}</h1><p className="text-sm text-muted-foreground">{t("loading")}</p></div>

  const shownNow = page.announcements.filter((row) => row.showUntil === null || row.showUntil >= page.today)
  const past = page.announcements.filter((row) => row.showUntil !== null && row.showUntil < page.today)

  return <div className="space-y-6" data-testid="announcements-page">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold">{t("pageTitle")}</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{t("pageHint")}</p>
      </div>
      {!draft && <Button onClick={() => { setDraft({ ...EMPTY }); setProblem(null); setTried(false); setNotice(null) }} data-testid="announcement-new"><Plus className="mr-1.5 h-4 w-4" />{t("new")}</Button>}
    </div>
    {notice && <p className="rounded-md border bg-card px-4 py-2 text-sm" role="status" data-testid="announcements-notice">{notice}</p>}

    {draft && <section className="space-y-4 rounded-xl border bg-card p-5" data-testid="announcement-form">
      <h2 className="text-lg font-semibold">{draft.id ? t("editTitle") : t("newTitle")}</h2>
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">{t("fields.title")}</span>
        <Input value={draft.title} maxLength={ANNOUNCEMENT_TITLE_MAX} onChange={(event) => change({ title: event.target.value })} placeholder={t("fields.titlePlaceholder")}
          aria-invalid={Boolean(problemText("title"))} className={problemText("title") ? "border-red-500" : undefined} data-testid="announcement-title" />
        {problemText("title") && <span className="text-xs text-red-600" data-testid="field-problem">{problemText("title")}</span>}
      </label>
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">{t("fields.body")}</span>
        <textarea value={draft.body} maxLength={ANNOUNCEMENT_BODY_MAX} rows={5} onChange={(event) => change({ body: event.target.value })} placeholder={t("fields.bodyPlaceholder")}
          className="w-full rounded-md border bg-background px-3 py-2 text-sm" data-testid="announcement-body" />
        <span className="text-xs text-muted-foreground">{t("fields.bodyCount", { count: draft.body.length, max: ANNOUNCEMENT_BODY_MAX })}</span>
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">{t("fields.audience")}</span>
          <select value={draft.departmentId} onChange={(event) => change({ departmentId: event.target.value })} className="h-9 w-full rounded-md border bg-background px-2 text-sm" data-testid="announcement-department">
            <option value="">{t("fields.wholeCompany")}</option>
            {page.departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
          </select>
          {problemText("departmentId") && <span className="text-xs text-red-600" data-testid="field-problem">{problemText("departmentId")}</span>}
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">{t("fields.showUntil")}</span>
          <Input type="date" value={draft.showUntil} min={page.today} onChange={(event) => change({ showUntil: event.target.value })}
            aria-invalid={Boolean(problemText("showUntil"))} className={problemText("showUntil") ? "border-red-500" : undefined} data-testid="announcement-until" />
          <span className="text-xs text-muted-foreground">{problemText("showUntil") ? <span className="text-red-600" data-testid="field-problem">{problemText("showUntil")}</span> : t("fields.showUntilHint")}</span>
        </label>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={draft.pinned} onChange={(event) => change({ pinned: event.target.checked })} className="mt-0.5" data-testid="announcement-pinned" />
        <span><b>{t("fields.pinned")}</b> — {t("fields.pinnedHint")}</span>
      </label>
      {draft.notified ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Bell className="h-4 w-4" />{t("fields.alreadyTold")}</p>
        : <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={draft.notify} onChange={(event) => change({ notify: event.target.checked })} className="mt-0.5" data-testid="announcement-notify" />
          <span><b>{t("fields.notify")}</b> — {t("fields.notifyHint")}</span>
        </label>}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void save()} disabled={saving} data-testid="announcement-save">{saving ? t("saving") : draft.id ? t("save") : t("publish")}</Button>
        <Button variant="outline" onClick={() => setDraft(null)} disabled={saving}>{t("cancel")}</Button>
      </div>
    </section>}

    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <section className="space-y-3" data-testid="announcements-list">
        <h2 className="flex items-center gap-2 text-base font-semibold"><Megaphone className="h-4 w-4" />{t("shownNow", { count: shownNow.length })}</h2>
        {shownNow.length === 0 && <p className="rounded-xl border border-dashed bg-card p-6 text-center text-sm text-muted-foreground">{t("none")}</p>}
        {[...shownNow, ...past].map((row) => {
          const over = row.showUntil !== null && row.showUntil < page.today
          return <article key={row.id} className={`rounded-xl border bg-card p-4 ${over ? "opacity-60" : ""} ${row.pinned && !over ? "border-amber-300" : ""}`} data-testid="announcement-row">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="flex items-center gap-1.5 font-semibold">{row.pinned && <Pin className="h-4 w-4 text-amber-600" aria-label={t("pinned")} />}{row.title}</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {[row.department ? row.department.name : t("fields.wholeCompany"), formatDate(row.publishedAt, locale, { day: "numeric", month: "long", year: "numeric" }), row.author,
                    over ? t("over") : row.showUntil ? t("until", { date: fullDay(row.showUntil) }) : null, row.notified ? t("told") : null].filter(Boolean).join(" · ")}
                </p>
              </div>
              <div className="flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => edit(row)} aria-label={t("edit")}><Pencil className="h-4 w-4" /></Button>
                {deleting === row.id
                  ? <><Button size="sm" variant="destructive" onClick={() => void remove(row.id)} data-testid="announcement-delete-confirm">{t("deleteConfirm")}</Button>
                    <Button size="sm" variant="ghost" onClick={() => setDeleting(null)}>{t("cancel")}</Button></>
                  : <Button size="sm" variant="ghost" onClick={() => setDeleting(row.id)} aria-label={t("delete")} data-testid="announcement-delete"><Trash2 className="h-4 w-4" /></Button>}
              </div>
            </div>
            {row.body && <p className="mt-2 whitespace-pre-wrap text-sm">{row.body}</p>}
          </article>
        })}
      </section>

      <aside className="space-y-3 rounded-xl border bg-card p-4" data-testid="birthdays-card">
        <h2 className="flex items-center gap-2 text-base font-semibold"><Cake className="h-4 w-4" />{t("birthdays.title")}</h2>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={page.birthdaysShown} disabled={switching} onChange={(event) => void switchBirthdays(event.target.checked)} className="mt-0.5" data-testid="birthdays-shown" />
          <span><b>{t("birthdays.switch")}</b> — {t("birthdays.switchHint")}</span>
        </label>
        {page.birthdays.length === 0 ? <p className="text-sm text-muted-foreground">{t("birthdays.none")}</p>
          : <ul className="space-y-1.5" data-testid="birthdays-list">{page.birthdays.map((person) => (
            <li key={person.agentId} className="flex items-center justify-between gap-2 text-sm">
              <span className="min-w-0 truncate"><b className={person.inDays === 0 ? "text-amber-700" : undefined}>{person.name}</b>{person.department && <span className="text-muted-foreground"> · {person.department}</span>}</span>
              <span className="shrink-0 text-muted-foreground">{person.inDays === 0 ? t("birthdays.today") : day(person.date)}</span>
            </li>
          ))}</ul>}
        <p className="text-xs text-muted-foreground">{t("birthdays.where")}</p>
      </aside>
    </div>
  </div>
}
