"use client"

/**
 * Personnel → «Şirkət məlumatları» (owner, 2026-12-25, mock `docs/mockups/staffdrive-inside` — «Давай, строй»): a
 * company that bought Personnel alone had nowhere to write its own name, VÖEN and director — the only pages with them
 * belong to Contracts and Finance — so its orders and labour contracts came out with blanks.
 *
 * There is no second copy: these are the fields of «Настройки → Счета» and «Наши реквизиты», read and saved by the same
 * route, which merges what is sent into what is kept. Only what the person changed is sent.
 */
import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Search } from "lucide-react"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { MARK_MAX_DATA_URL_CHARS, MARK_SOURCE_MAX_BYTES, MarkBox, markPicture } from "@/components/settings/company-mark-picker"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"

const SETTINGS = "/api/v1/settings/invoice"
const TEXTS = ["companyVoen", "companyName", "companyAddress", "signerName", "signerTitle"] as const
const MARKS = ["signerSignatureUrl", "companyStampUrl"] as const
type TextField = (typeof TEXTS)[number]
type MarkField = (typeof MARKS)[number]
type Values = Record<TextField | MarkField, string>
type Taxpayer = { voen: string; name: string; address: string | null; director: string | null; active: boolean | null }
/** What a paper leaves blank without it. */
const NEEDED: readonly TextField[] = ["companyVoen", "companyName", "companyAddress", "signerName"]
const REFUSALS: Record<string, string> = { INVALID_VOEN: "needVoen", NOT_FOUND: "notFound", RATE_LIMITED: "busy" }

const valuesOf = (data: Record<string, unknown>): Values =>
  Object.fromEntries([...TEXTS, ...MARKS].map(key => [key, typeof data[key] === "string" ? data[key] : ""])) as Values

export function MtmAttendanceCompanyPage({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations("personnelCompany"), r = useTranslations("ourRequisites"), tax = useTranslations("setupHelper.company")
  const [kept, setKept] = useState<Values | null>(null), [values, setValues] = useState<Values | null>(null)
  const [failed, setFailed] = useState(false), [busy, setBusy] = useState<"find" | "save" | null>(null)
  const [voenProblem, setVoenProblem] = useState<string | null>(null), [saveProblem, setSaveProblem] = useState<string | null>(null)
  const [found, setFound] = useState<{ active: boolean | null } | null>(null), [saved, setSaved] = useState(false)

  useEffect(() => {
    let gone = false
    void (async () => {
      try {
        const response = await fetch(SETTINGS, { cache: "no-store" }), body = await response.json()
        if (gone) return
        if (!response.ok || !body?.data) { setFailed(true); return }
        const read = valuesOf(body.data as Record<string, unknown>)
        setKept(read); setValues(read)
      } catch { if (!gone) setFailed(true) }
    })()
    return () => { gone = true }
  }, [])

  const set = (changes: Partial<Values>) => { setSaved(false); setSaveProblem(null); setValues(current => current && { ...current, ...changes }) }

  const find = async () => {
    const voen = (values?.companyVoen ?? "").replace(/\D/g, "")
    if (voen.length !== 10) { setVoenProblem(tax("needVoen")); return }
    setBusy("find"); setVoenProblem(null); setFound(null)
    try {
      const response = await fetch("/api/v1/settings/setup-helper/taxpayer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ voen }) })
      const body = await response.json().catch(() => null) as { data?: Taxpayer; code?: string } | null
      if (!response.ok || !body?.data) { setVoenProblem(tax(REFUSALS[body?.code ?? ""] ?? "unavailable")); return }
      const card = body.data
      // Who signs is the company's own word: the register's director is taken only where nobody is named.
      set({ companyVoen: card.voen, companyName: card.name, ...(card.address ? { companyAddress: card.address } : {}), ...(card.director && !values?.signerName.trim() ? { signerName: card.director } : {}) })
      setFound({ active: card.active })
    } catch { setVoenProblem(tax("unavailable")) }
    finally { setBusy(null) }
  }

  const pick = async (field: MarkField, file: File | undefined) => {
    if (!file) return
    if (file.size > MARK_SOURCE_MAX_BYTES) { setSaveProblem(r("markFileTooLarge")); return }
    try {
      const picture = await markPicture(file)
      if (picture.length > MARK_MAX_DATA_URL_CHARS) setSaveProblem(r("markTooLarge"))
      else set({ [field]: picture })
    } catch { setSaveProblem(r("markUnreadable")) }
  }

  const changed = kept && values ? [...TEXTS, ...MARKS].filter(key => values[key] !== kept[key]) : []
  // Typed and not saved: leaving the page asks first (owner, 2026-12-26).
  const guard = useLeaveGuard(canEdit && changed.length > 0)
  const save = async () => {
    if (!values || !changed.length) return
    if (changed.includes("companyVoen") && values.companyVoen.trim() && values.companyVoen.replace(/\D/g, "").length !== 10) { setVoenProblem(tax("needVoen")); return }
    setBusy("save"); setSaveProblem(null)
    try {
      const response = await fetch(SETTINGS, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(changed.map(key => [key, values[key].startsWith("data:") ? values[key] : values[key].trim()]))) })
      const body = await response.json().catch(() => null) as { data?: Record<string, unknown>; code?: string } | null
      if (!response.ok) { setSaveProblem(body?.code === "MARK_TOO_LARGE" ? r("markTooLarge") : body?.code === "MARK_INVALID" ? r("markInvalid") : response.status === 403 ? r("adminOnly") : t("saveFailed")); return }
      // A stored picture comes back as its address: the next save leaves it alone.
      const next = valuesOf({ ...values, ...body?.data })
      setKept(next); setValues(next); setSaved(true)
    } catch { setSaveProblem(t("saveFailed")) }
    finally { setBusy(null) }
  }

  const heading = <div><h1 className="text-2xl font-semibold tracking-tight">{t("pageTitle")}</h1><p className="mt-2 max-w-prose text-sm text-muted-foreground">{t("intro")}</p></div>
  if (failed) return <div className="space-y-4">{heading}<p role="alert" className="text-sm text-destructive" data-testid="company-load-failed">{r("loadError")}</p></div>
  if (!values || !kept) return <div className="space-y-4">{heading}<p role="status" className="text-sm text-muted-foreground">{t("loading")}</p></div>

  const missing = NEEDED.filter(key => !kept[key].trim())
  const field = (key: TextField, className = "") => <div className={`min-w-0 space-y-1.5 ${className}`}>
    <Label htmlFor={`company-${key}`}>{t(`fields.${key}`)}</Label>
    <Input id={`company-${key}`} className="min-h-11" autoComplete={NO_AUTOFILL} maxLength={key === "companyAddress" ? 500 : 200} value={values[key]} disabled={!canEdit || busy !== null} onChange={event => set({ [key]: event.target.value })} />
  </div>
  const markWords = { markNotShown: r("markNotShown"), fileHint: r("fileHint"), replace: r("replace"), remove: r("remove") }

  return <div className="max-w-3xl space-y-5" data-testid="attendance-company">
    {heading}
    {!canEdit && <p className="rounded-md border border-l-4 border-l-amber-500 bg-card px-4 py-3 text-sm" data-testid="company-read-only">{r("adminOnly")}</p>}
    {missing.length > 0 && <p className="rounded-md border border-l-4 border-l-amber-500 bg-card px-4 py-3 text-sm" data-testid="company-missing">{t("missing", { fields: missing.map(key => t(`fields.${key}`)).join(", ") })}</p>}

    <section className="space-y-4 rounded-2xl border bg-card p-5">
      <div>
        <Label htmlFor="company-companyVoen">{t("fields.companyVoen")}</Label>
        <div className="mt-1.5 flex flex-wrap gap-2">
          <Input id="company-companyVoen" inputMode="numeric" autoComplete={NO_AUTOFILL} maxLength={14} value={values.companyVoen} disabled={!canEdit || busy !== null} className={`min-h-11 w-full sm:w-56 ${voenProblem ? PROBLEM_FIELD : ""}`}
            onChange={event => { set({ companyVoen: event.target.value }); setVoenProblem(null); setFound(null) }} onKeyDown={event => { if (event.key === "Enter") void find() }} />
          {canEdit && <Button variant="outline" className="min-h-11" disabled={busy !== null} onClick={() => void find()} data-testid="company-find"><Search className="mr-2 h-4 w-4" aria-hidden="true" />{busy === "find" ? t("finding") : t("find")}</Button>}
        </div>
        {voenProblem && <FieldProblem text={voenProblem} testId="company-voen-problem" />}
        {found && <p role="status" className="mt-2 text-sm text-emerald-700 dark:text-emerald-300" data-testid="company-found">{t("found")}</p>}
        {found?.active === false && <p className="mt-1 text-sm text-amber-800 dark:text-amber-300">{tax("inactive")}</p>}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">{field("companyName", "sm:col-span-2")}{field("companyAddress", "sm:col-span-2")}{field("signerName")}{field("signerTitle")}</div>
    </section>

    <section className="space-y-4 rounded-2xl border bg-card p-5" aria-labelledby="company-marks">
      <div><h2 id="company-marks" className="text-lg font-semibold">{t("marks")}</h2><p className="mt-1 text-sm text-muted-foreground">{t("marksHint")}</p></div>
      <div className="grid gap-4 sm:grid-cols-2">
        <MarkBox testId="company-signature" label={r("signature")} url={values.signerSignatureUrl} uploadText={r("uploadSignature")} canChange={canEdit} c={markWords} onPick={file => void pick("signerSignatureUrl", file)} onRemove={() => set({ signerSignatureUrl: "" })} />
        <MarkBox testId="company-stamp" label={r("stamp")} url={values.companyStampUrl} uploadText={r("uploadStamp")} canChange={canEdit} c={markWords} onPick={file => void pick("companyStampUrl", file)} onRemove={() => set({ companyStampUrl: "" })} />
      </div>
    </section>

    {canEdit && <div className="flex flex-wrap items-center gap-3">
      <Button className="min-h-11 px-8" disabled={busy !== null || !changed.length} onClick={() => void save()} data-testid="company-save">{busy === "save" ? t("saving") : t("save")}</Button>
      {saveProblem ? <p role="alert" className="text-sm text-destructive" data-testid="company-save-problem">{saveProblem}</p>
        : saved && !changed.length ? <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300" data-testid="company-saved">{t("saved")}</p>
        : changed.length ? <p className="text-sm text-muted-foreground">{t("unsaved")}</p> : null}
    </div>}
    <p className="text-sm text-muted-foreground">{t("sameEverywhere")}</p>
    <LeaveGuardDialog guard={guard} />
  </div>
}
