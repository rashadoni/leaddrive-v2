"use client"

/**
 * The contract templates as one list (owner 2026-12-05, mock «Договоры: четыре экрана», «Давай»; the rules —
 * src/lib/clm/template-library.ts).
 *
 * The owner on the page it replaces: «нет изменения готовых шаблонов, нужно создавать новую версию, а старую
 * удалять невозможно». Every row — ready-made or the organization's own — has «Изменить» and «Ещё»:
 *   - «Изменить» on a ready-made template opens its text on the template page; saving it makes «Ваш текст», which
 *     stands in the ready-made template's place. Nothing is copied beside it.
 *   - «Скрыть из списка» takes any row out of «Новый договор»; the hidden ones wait in a block below with
 *     «Вернуть в список».
 *   - «Вернуть готовый текст» deletes the organization's wording — the ready-made text is back. «Удалить шаблон»
 *     is for a template of the organization's own. Both ask first, in the row itself; contracts made earlier keep
 *     their text either way. Both are the administrator's — the server refuses a delete to anyone else, so nobody
 *     else is offered them.
 *   - «Əvvəlki mətni qaytar» (2026-12-08) stands on a template whose text a Word file replaced: the text it had
 *     before comes back, and the present one is kept in its stead (src/lib/clm/template-previous.ts).
 * Under the list — what a manager is offered in «Новый договор» right now, drawn from the same rows.
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { useSession } from "next-auth/react"
import { AlertTriangle, ChevronDown, Eye, EyeOff, FileText, FileUp, History, Loader2, Pencil, Trash2, Undo2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Hint } from "@/components/hint"
import { cn } from "@/lib/utils"
import { checkPermission, type Role } from "@/lib/permissions"
import { contractTypeLabel } from "@/lib/clm/contract-type-label"
import { libraryRows, type LibraryKind, type LibraryRow, type LibraryStarter, type LibraryTemplate } from "@/lib/clm/template-library"
import { readPreviousSummary } from "@/lib/clm/template-previous"
import { doubledNames } from "@/lib/clm/template-name"
import { formatDate } from "@/lib/format-date"

type Translate = (key: string, values?: Record<string, string | number>) => string

const KIND_WORDS: Record<LibraryKind, { chip: string; hint: string; seen: string }> = {
  ready: { chip: "kindReady", hint: "kindReadyHint", seen: "seenReady" },
  mine: { chip: "kindMine", hint: "kindMineHint", seen: "seenMine" },
  own: { chip: "kindOwn", hint: "kindOwnHint", seen: "seenOwn" },
}

interface Props {
  /** What the page's search field holds: rows are narrowed by name and description. */
  search: string
  /** How many templates a manager is offered — the tab's badge. */
  onCount?: (shown: number) => void
}

export function TemplateLibraryList({ search, onCount }: Props) {
  const t = useTranslations("contractTemplates") as unknown as Translate
  const tContracts = useTranslations("contracts") as unknown as (key: string) => string
  const tc = useTranslations("common") as unknown as Translate
  const locale = useLocale()
  const lang = locale === "ru" || locale === "en" ? locale : "az"
  const router = useRouter()
  const { data: session } = useSession()
  const role = (session?.user as { role?: string } | undefined)?.role ?? null
  const canWrite = Boolean(role && checkPermission(role as Role, "contracts", "write"))
  // Deleting a template — and so «Вернуть готовый текст», which deletes the organization's wording — is the
  // administrator's, as the server has it; a manager edits and hides.
  const canDelete = Boolean(role && checkPermission(role as Role, "contracts", "delete"))

  const [rows, setRows] = useState<LibraryRow[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [menu, setMenu] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<{ rowId: string; what: "restore" | "delete" | "previous" } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [flash, setFlash] = useState<string | null>(null)

  const load = useCallback(async () => {
    const read = async (url: string) => {
      const res = await fetch(url)
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) throw new Error(String(res.status))
      return json.data
    }
    try {
      const [own, ready] = await Promise.all([
        read("/api/v1/contract-templates?limit=100"),
        // The ready-made templates are an offer: when they cannot be read, the list is the organization's own.
        read(`/api/v1/contract-templates/starters?lang=${lang}`).catch(() => ({ starters: [] })),
      ])
      const templates: LibraryTemplate[] = ((own.templates ?? []) as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id),
        name: String(row.name ?? ""),
        description: typeof row.description === "string" ? row.description : null,
        version: Number(row.version) || 1,
        clauseCount: Array.isArray(row.clauses) ? row.clauses.length : 0,
        defaultContractType: String(row.defaultContractType ?? "other"),
        isActive: row.isActive !== false,
        starterKey: typeof row.starterKey === "string" ? row.starterKey : null,
        // the server sends a line about the kept text, never the text
        previous: readPreviousSummary(row.previous),
      }))
      setRows(libraryRows((ready.starters ?? []) as LibraryStarter[], templates))
      setFailed(false)
    } catch {
      setFailed(true)
      setRows([])
    }
  }, [lang])

  useEffect(() => {
    void load()
  }, [load])

  // the menu closes on a click elsewhere and on Escape
  useEffect(() => {
    if (!menu) return
    const away = (event: MouseEvent) => {
      if (!(event.target as HTMLElement | null)?.closest?.("[data-library-menu]")) setMenu(null)
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(null)
    }
    document.addEventListener("mousedown", away)
    document.addEventListener("keydown", key)
    return () => {
      document.removeEventListener("mousedown", away)
      document.removeEventListener("keydown", key)
    }
  }, [menu])

  // the row that just changed stays marked for a moment
  useEffect(() => {
    if (!flash) return
    const timer = setTimeout(() => setFlash(null), 2500)
    return () => clearTimeout(timer)
  }, [flash])

  const all = useMemo(() => rows ?? [], [rows])
  const offered = useMemo(() => all.filter((row) => !row.hidden), [all])
  useEffect(() => {
    if (rows !== null) onCount?.(offered.length)
  }, [rows, offered.length, onCount])

  const needle = search.trim().toLocaleLowerCase()
  const matches = (row: LibraryRow) => !needle || row.name.toLocaleLowerCase().includes(needle) || row.description.toLocaleLowerCase().includes(needle)
  const shown = offered.filter(matches)
  const hidden = all.filter((row) => row.hidden && matches(row))
  // Names offered twice — made before one name, one template (template-name.ts): a manager cannot tell them apart.
  const doubles = useMemo(() => doubledNames(offered), [offered])
  const doubled = useMemo(() => new Set(doubles.flatMap((group) => group.rowIds)), [doubles])

  const send = async (url: string, method: "PUT" | "DELETE" | "POST", body?: unknown) => {
    const res = await fetch(url, {
      method,
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    })
    const json = await res.json().catch(() => null)
    // the server's code goes with the refusal: a hidden template whose name another bears is not shown again
    if (!res.ok || !json?.success) throw Object.assign(new Error(String(res.status)), { code: typeof json?.code === "string" ? json.code : null })
  }

  const setHidden = async (row: LibraryRow, hide: boolean) => {
    setMenu(null)
    setBusy(row.rowId)
    try {
      if (row.templateId) await send(`/api/v1/contract-templates/${row.templateId}`, "PUT", { isActive: !hide })
      else await send(`/api/v1/contract-templates/starters/${row.starterKey}`, "PUT", { hidden: hide })
      await load()
      if (hide) {
        toast.success(t("hiddenDone"), { action: { label: t("unhide"), onClick: () => void setHidden(row, false) } })
      } else {
        setFlash(row.rowId)
        toast.success(t("unhiddenDone"))
      }
    } catch (e) {
      toast.error(t((e as { code?: unknown })?.code === "TEMPLATE_NAME_TAKEN" ? "unhideNameTaken" : "actionFailed"))
    } finally {
      setBusy(null)
    }
  }

  const remove = async (row: LibraryRow, what: "restore" | "delete") => {
    if (!row.templateId) return
    setBusy(row.rowId)
    try {
      await send(`/api/v1/contract-templates/${row.templateId}`, "DELETE")
      setConfirm(null)
      // the ready-made text comes back under the row id of the ready-made template
      if (what === "restore" && row.starterKey) setFlash(`starter:${row.starterKey}`)
      await load()
      toast.success(t(what === "restore" ? "restoredDone" : "templateDeleted"))
    } catch {
      toast.error(t("actionFailed"))
    } finally {
      setBusy(null)
    }
  }

  /** «Əvvəlki mətni qaytar»: the text from before the Word file takes the present one's place. */
  const restorePrevious = async (row: LibraryRow) => {
    if (!row.templateId) return
    setBusy(row.rowId)
    try {
      await send(`/api/v1/contract-templates/${row.templateId}/restore-previous`, "POST")
      setConfirm(null)
      setFlash(row.rowId)
      await load()
      toast.success(t("previousDone"))
    } catch {
      toast.error(t("actionFailed"))
    } finally {
      setBusy(null)
    }
  }

  const pageOf = (row: LibraryRow) =>
    row.templateId ? `/contracts/templates/${row.templateId}` : `/contracts/templates/new?starter=${encodeURIComponent(row.starterKey ?? "")}`
  const edit = (row: LibraryRow) => router.push(pageOf(row))
  // «Заменить своим файлом Word» (owner 2026-12-08: his own contract should take the ready one's place, not stand beside
  // it): the template's page opens with its Word button lit; a ready one saved so becomes «Ваш текст» in its place.
  const replaceFromWord = (row: LibraryRow) => router.push(`${pageOf(row)}${row.templateId ? "?" : "&"}from=word`)

  const chip = (row: LibraryRow) => (
    <Hint text={t(KIND_WORDS[row.kind].hint)}>
      <span
        tabIndex={0}
        className={cn(
          "inline-flex cursor-help rounded-md px-1.5 py-px text-xs font-semibold",
          row.kind === "ready" ? "border bg-muted text-muted-foreground" : "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200",
        )}
        data-testid={`template-kind-${row.rowId}`}
      >
        {t(KIND_WORDS[row.kind].chip)}
      </span>
    </Hint>
  )

  const menuItem = (row: LibraryRow, action: string, Icon: typeof EyeOff, title: string, note: string, run: () => void) => (
    <button
      key={action}
      type="button"
      role="menuitem"
      onClick={run}
      className="flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
      data-testid={`template-${action}-${row.rowId}`}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{title}</span>
        <span className="block text-xs text-muted-foreground">{note}</span>
      </span>
    </button>
  )

  const line = (row: LibraryRow) => {
    if (confirm?.rowId === row.rowId) {
      const what = confirm.what
      const words = {
        delete: { label: "menuDelete", title: "confirmDelete", text: t("confirmDeleteText"), yes: "confirmDeleteYes" },
        restore: { label: "menuRestore", title: "confirmRestore", text: t("confirmRestoreText"), yes: "confirmRestoreYes" },
        previous: { label: "menuPrevious", title: "confirmPrevious", text: t("confirmPreviousText", { clauses: row.previous?.clauses ?? 0 }), yes: "confirmPreviousYes" },
      }[what]
      return (
        <div key={row.rowId} role="group" aria-label={t(words.label)} className="flex flex-col gap-3 border-b bg-amber-50/70 px-4 py-3 last:border-b-0 dark:bg-amber-950/30 sm:flex-row sm:items-center" data-testid={`template-confirm-${row.rowId}`}>
          <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{t(words.title, { name: row.name })}</p>
            <p className="text-sm text-muted-foreground">{words.text}</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button size="sm" variant="outline" onClick={() => setConfirm(null)} disabled={busy === row.rowId}>{tc("cancel")}</Button>
            <Button size="sm" autoFocus onClick={() => void (what === "previous" ? restorePrevious(row) : remove(row, what))} disabled={busy === row.rowId} data-testid={`template-confirm-yes-${row.rowId}`}>
              {busy === row.rowId && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
              {t(words.yes)}
            </Button>
          </div>
        </div>
      )
    }
    const open = menu === row.rowId
    return (
      <div
        key={row.rowId}
        className={cn("flex flex-col gap-3 border-b px-4 py-3 last:border-b-0 sm:flex-row sm:items-center", flash === row.rowId && "bg-primary/5 ring-2 ring-inset ring-primary/30")}
        data-testid={`template-row-${row.rowId}`}
        data-kind={row.kind}
      >
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <FileText className={cn("mt-0.5 h-4 w-4 shrink-0", row.kind === "ready" ? "text-muted-foreground" : "text-amber-600 dark:text-amber-400")} aria-hidden />
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold">
              <span className="min-w-0">{row.name}</span>
              {chip(row)}
              {doubled.has(row.rowId) && (
                <Hint text={t("doubleChipHint")}>
                  <span
                    tabIndex={0}
                    className="inline-flex cursor-help items-center gap-1 rounded-md bg-red-100 px-1.5 py-px text-xs font-semibold text-red-800 dark:bg-red-900/40 dark:text-red-200"
                    data-testid={`template-double-${row.rowId}`}
                  >
                    <AlertTriangle className="h-3 w-3" aria-hidden />
                    {t("doubleChip")}
                  </span>
                </Hint>
              )}
            </p>
            {row.description && <p className="mt-0.5 text-sm text-muted-foreground">{row.description}</p>}
            <p className="mt-0.5 text-xs text-muted-foreground">
              {contractTypeLabel(tContracts, row.defaultContractType)} · {row.clauseCount} {t("clausesCount")}
              {row.version !== null && row.kind !== "ready" ? ` · v${row.version}` : ""}
            </p>
          </div>
        </div>
        {canWrite && (
          <div className="relative flex shrink-0 flex-wrap gap-2" data-library-menu>
            <Button size="sm" variant="outline" onClick={() => edit(row)} data-testid={`template-edit-${row.rowId}`}>
              <Pencil className="mr-1.5 h-3.5 w-3.5" />{t("editTemplate")}
            </Button>
            <Button size="sm" variant="outline" aria-haspopup="menu" aria-expanded={open} disabled={busy === row.rowId} onClick={() => setMenu(open ? null : row.rowId)} data-testid={`template-more-${row.rowId}`}>
              {busy === row.rowId ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : null}
              {t("more")}<ChevronDown className="ml-1 h-3.5 w-3.5" />
            </Button>
            {open && (
              <div role="menu" className="absolute right-0 top-full z-30 mt-1 w-72 max-w-[calc(100vw-2rem)] rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg">
                {menuItem(row, "replace-word", FileUp, t("menuReplaceWord"), t(row.kind === "ready" ? "menuReplaceWordNoteReady" : "menuReplaceWordNote"), () => { setMenu(null); replaceFromWord(row) })}
                {row.previous && menuItem(row, "previous", History, t("menuPrevious"), t("menuPreviousNote", { date: formatDate(row.previous.at, locale, { day: "2-digit", month: "2-digit", year: "numeric" }) }), () => { setMenu(null); setConfirm({ rowId: row.rowId, what: "previous" }) })}
                {row.kind === "mine" && canDelete && menuItem(row, "restore", Undo2, t("menuRestore"), t("menuRestoreNote"), () => { setMenu(null); setConfirm({ rowId: row.rowId, what: "restore" }) })}
                {menuItem(row, "hide", EyeOff, t("menuHide"), t("menuHideNote"), () => void setHidden(row, true))}
                {row.kind === "own" && canDelete && menuItem(row, "delete", Trash2, t("menuDelete"), t("menuDeleteNote"), () => { setMenu(null); setConfirm({ rowId: row.rowId, what: "delete" }) })}
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  if (rows === null) {
    return <div className="flex items-center justify-center py-16 text-muted-foreground"><Loader2 className="mr-2 h-6 w-6 animate-spin" />{tc("loading")}</div>
  }
  if (failed) {
    return <p className="rounded-xl border bg-card p-6 text-center text-sm text-destructive">{t("libraryLoadFailed")}</p>
  }

  return (
    <div className="space-y-4" data-testid="template-library">
      <p className="max-w-3xl text-sm text-muted-foreground">{t("libraryIntro")}</p>

      {doubles.length > 0 && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-950 dark:border-red-800/60 dark:bg-red-950/30 dark:text-red-100"
          data-testid="template-library-doubles"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-none text-red-600 dark:text-red-400" aria-hidden />
          <p>
            <b className="block">{t("doublesTitle")}</b>
            {t("doublesText", { names: doubles.map((group) => `«${group.name}» (${group.rowIds.length})`).join(", ") })}
          </p>
        </div>
      )}

      <section className="rounded-xl border bg-card" data-testid="template-library-shown">
        {shown.length > 0 ? (
          shown.map(line)
        ) : (
          <div className="p-6 text-center text-sm text-muted-foreground" data-testid="template-library-none">
            {needle ? (
              t("noMatch")
            ) : (
              <>
                <b className="block text-foreground">{t("allHidden")}</b>
                {t("allHiddenText")}
              </>
            )}
          </div>
        )}
      </section>

      {hidden.length > 0 && (
        <section className="rounded-xl border border-dashed" data-testid="template-library-hidden">
          <div className="px-4 pt-3">
            <h3 className="text-sm font-bold">{t("hiddenTitle", { count: hidden.length })}</h3>
            <p className="text-sm text-muted-foreground">{t("hiddenText")}</p>
          </div>
          <div className="mt-2">
            {hidden.map((row) => (
              <div key={row.rowId} className="flex flex-col gap-2 border-t px-4 py-2.5 sm:flex-row sm:items-center" data-testid={`template-hidden-${row.rowId}`}>
                <div className="flex min-w-0 flex-1 items-center gap-3 text-sm">
                  <EyeOff className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 font-semibold text-muted-foreground">
                    <span className="min-w-0">{row.name}</span>
                    {chip(row)}
                  </span>
                </div>
                {canWrite && (
                  <Button size="sm" variant="outline" className="shrink-0" disabled={busy === row.rowId} onClick={() => void setHidden(row, false)} data-testid={`template-unhide-${row.rowId}`}>
                    {busy === row.rowId ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Eye className="mr-1.5 h-3.5 w-3.5" />}
                    {t("unhide")}
                  </Button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* What a manager is offered right now — the same rows, so it changes with the list. */}
      <section className="rounded-xl border bg-card" data-testid="template-library-seen">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 pt-3">
          <h3 className="text-sm font-bold">{t("seenTitle")}</h3>
          <span className="text-xs text-muted-foreground">{t("seenHint")}</span>
        </div>
        <div className="grid gap-2 p-4 sm:grid-cols-2 lg:grid-cols-3">
          {offered.map((row) => (
            <div key={row.rowId} className={cn("rounded-lg border px-3 py-2", row.kind !== "ready" && "border-amber-300 bg-amber-50/60 dark:border-amber-700/60 dark:bg-amber-950/30")} data-testid={`template-seen-${row.rowId}`}>
              <b className="block text-sm">{row.name}</b>
              <small className="text-xs text-muted-foreground">{t(KIND_WORDS[row.kind].seen)}</small>
            </div>
          ))}
          <div className="rounded-lg border border-dashed px-3 py-2" data-testid="template-seen-blank">
            <b className="block text-sm">{t("seenBlank")}</b>
            <small className="text-xs text-muted-foreground">{t("seenBlankNote")}</small>
          </div>
        </div>
      </section>
    </div>
  )
}
