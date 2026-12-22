"use client"

/**
 * Personnel → documents (src/lib/mtm/employee-documents.ts): the card's «Sənədlər» tab — what was sent to the
 * person for signature and the files HR keeps for them — and the send panel the menu page «Sənədlər» opens too.
 * The signing is «İmzalar»'s: a link and a code in WhatsApp. Calm colours: a state is the colour of its words.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react"
import { useLocale, useTranslations } from "next-intl"
import { FileSignature, FileText, FolderOpen, Paperclip, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { HomePill, type HomeTone } from "@/components/mtm/home-parts"
import { createDateFormatter } from "@/lib/format-date"
import {
  EMPLOYEE_DOCUMENT_DEFAULT_DAYS, EMPLOYEE_DOCUMENT_LINK_DAYS, EMPLOYEE_DOCUMENT_MESSAGE_MAX, EMPLOYEE_DOCUMENT_TITLE_MAX, EMPLOYEE_FILE_MAX_BYTES,
  currentSigner, type EmployeeDocumentRow, type EmployeeDocumentStatus,
} from "@/lib/mtm/employee-documents"
import {
  EMPLOYEE_TEMPLATE_KEYS, TEMPLATE_MAX_PROBATION_MONTHS, TEMPLATE_NUMBER_MAX, TEMPLATE_TEXT_MAX, templateTakesCompanySigner, type EmployeeTemplateKey, type TemplateStart,
} from "@/lib/mtm/employee-templates"

const BASE = "/api/v1/mtm/attendance"
export const STATUS_TONE: Record<EmployeeDocumentStatus, HomeTone> = { waiting: "amber", signed: "green", declined: "red", recalled: "zinc", expired: "zinc", draft: "zinc" }

/** A refusal in the screen's words: the code, and for files the reason. */
export function documentProblemKey(code: unknown, problem?: unknown): string {
  const p = typeof problem === "string" ? problem : ""
  switch (code) {
    case "MTM_ATTENDANCE_FILE_INVALID": return ({ TYPE: "errors.fileType", TOO_LARGE: "errors.fileTooLarge", TOO_MANY: "errors.fileTooMany" } as Record<string, string>)[p] ?? "errors.fileMissing"
    case "MTM_ATTENDANCE_DOCUMENT_FILE": return ({ NOT_PDF: "errors.pdfNotPdf", PASSWORD: "errors.pdfPassword", SIGNED: "errors.pdfSigned", TOO_MANY_PAGES: "errors.pdfTooManyPages", TOO_LARGE: "errors.pdfTooLarge" } as Record<string, string>)[p] ?? "errors.pdfBroken"
    case "MTM_ATTENDANCE_DOCUMENT_NO_CONTACT": return "errors.noContact"
    case "MTM_ATTENDANCE_DOCUMENT_SIGNER_UNAVAILABLE": return "errors.signerUnavailable"
    case "MTM_ATTENDANCE_DOCUMENT_ORDER_UNAVAILABLE": return "errors.orderUnavailable"
    case "MTM_ATTENDANCE_DOCUMENT_ALREADY_SENT": return "errors.alreadySent"
    case "MTM_ATTENDANCE_DOCUMENTS_OWN": return "errors.ownCard"
    case "MTM_ATTENDANCE_DOCUMENT_NOT_CONFIGURED": return "errors.notConfigured"
    case "MTM_ATTENDANCE_DOCUMENT_NOT_OUT": case "ENVELOPE_CLOSED": case "SIGNER_NOT_WAITING": case "OUT_OF_ORDER": return "errors.notOut"
    case "REMINDED_RECENTLY": return "errors.remindedRecently"
    case "MTM_ATTENDANCE_DOCUMENT_NUMBER_TAKEN": return "errors.numberTaken"
    case "MTM_ATTENDANCE_TEMPLATE_NAME_TAKEN": return "errors.templateNameTaken"
    case "MTM_ATTENDANCE_TEMPLATE_NOT_FOUND": case "MTM_ATTENDANCE_TEMPLATE_UNAVAILABLE": return "errors.templateMissing"
    case "MTM_ATTENDANCE_TEMPLATE_INVALID": return ({ TOO_MANY: "errors.templatesTooMany", TOO_LARGE: "errors.pdfTooLarge" } as Record<string, string>)[p] ?? "errors.fileMissing"
    case "MTM_ATTENDANCE_BATCH_NOT_FOUND": return "errors.batchMissing"
    case "MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND": return "errors.personMissing"
    case "MTM_ATTENDANCE_DOCUMENT_INVALID": return p === "PEOPLE" ? "errors.pickPeople" : p === "NO_FILE" ? "errors.fileMissing" : "errors.invalid"
    default: return "errors.failed"
  }
}

export function useDay() {
  const locale = useLocale()
  return useMemo(() => {
    const day = createDateFormatter(locale, { day: "numeric", month: "long", year: "numeric" })
    const time = createDateFormatter(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
    return { day: (iso: string) => day.format(new Date(iso)), time: (iso: string) => time.format(new Date(iso)) }
  }, [locale])
}

export function Notice({ tone, children, testId }: { tone: "ok" | "warn" | "error"; children: ReactNode; testId?: string }) {
  const edge = tone === "ok" ? "border-l-emerald-500" : tone === "warn" ? "border-l-amber-500" : "border-l-destructive"
  return <p role={tone === "error" ? "alert" : "status"} data-testid={testId} className={`rounded-md border border-l-4 ${edge} bg-card px-3 py-2 text-sm`}>{children}</p>
}

/** A file field in the screen's own words: the browser's own control speaks the browser's language. */
export function FilePick({ accept, file, disabled, testId, inputRef, onPick }: { accept: string; file: File | null; disabled: boolean; testId: string; inputRef?: RefObject<HTMLInputElement | null>; onPick: (file: File | null) => void }) {
  const t = useTranslations("personnelDocuments"), own = useRef<HTMLInputElement | null>(null), ref = inputRef ?? own
  return <span className="flex min-w-0 flex-wrap items-center gap-2">
    <input ref={ref} type="file" accept={accept} className="sr-only" tabIndex={-1} data-testid={testId} disabled={disabled} onChange={event => onPick(event.target.files?.[0] ?? null)} />
    <Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={disabled} onClick={() => ref.current?.click()}><Paperclip className="mr-2 h-4 w-4" aria-hidden="true" />{t("pickFile")}</Button>
    <span className={`min-w-0 truncate text-sm ${file ? "" : "text-muted-foreground"}`} data-testid={`${testId}-name`}>{file ? file.name : t("noFilePicked")}</span>
  </span>
}

function Card({ icon, title, action, children, testId }: { icon: ReactNode; title: string; action?: ReactNode; children: ReactNode; testId?: string }) {
  return <section className="rounded-xl border bg-card p-5" data-testid={testId}>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <h2 className="flex items-center gap-2 text-base font-semibold">{icon}{title}</h2>{action}
    </div>
    {children}
  </section>
}

/** One document: what it is, where it stands, and what may be done with it now. */
export function EmployeeDocumentList({ rows, showEmployee, onChanged }: { rows: EmployeeDocumentRow[]; showEmployee?: boolean; onChanged: () => void }) {
  const t = useTranslations("personnelDocuments"), when = useDay()
  const [busy, setBusy] = useState<string | null>(null), [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null)
  const act = async (row: EmployeeDocumentRow, kind: "remind" | "recall") => {
    if (kind === "recall" && !window.confirm(t("recallConfirm", { title: row.title }))) return
    setBusy(`${kind}:${row.id}`); setNotice(null)
    try {
      const response = await fetch(`${BASE}/documents/${encodeURIComponent(row.id)}/${kind}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(kind === "remind" ? { signerId: currentSigner(row)?.id } : {}) })
      const body = await response.json().catch(() => null)
      if (!response.ok) { setNotice({ tone: "error", text: t(documentProblemKey(body?.code)) }); return }
      setNotice({ tone: "ok", text: t(kind === "remind" ? "reminded" : "recalled") })
      onChanged()
    } catch { setNotice({ tone: "error", text: t("errors.failed") }) }
    finally { setBusy(null) }
  }
  if (rows.length === 0) return <p className="text-sm text-muted-foreground" data-testid="documents-empty">{t(showEmployee ? "noDocumentsAll" : "noDocuments")}</p>
  return <div className="space-y-3">
    {notice ? <Notice tone={notice.tone} testId="documents-notice">{notice.text}</Notice> : null}
    <ul className="divide-y">
      {rows.map(row => {
        const turn = currentSigner(row), declined = row.signers.find(signer => signer.state === "declined")
        const detail = row.status === "signed" && row.signedAt ? t("signedOn", { date: when.day(row.signedAt) })
          : declined ? (declined.declineReason ? t("declinedWhy", { name: declined.fullName, reason: declined.declineReason }) : t("declinedBy", { name: declined.fullName }))
          : turn ? (turn.openedAt ? t("openedBy", { name: turn.fullName, time: when.time(turn.openedAt) }) : t("turnOf", { name: turn.fullName }))
          : null
        return <li key={row.id} className="flex flex-wrap items-center gap-3 py-3" data-testid="document-row">
          <FileSignature className="hidden h-5 w-5 shrink-0 text-muted-foreground sm:block" aria-hidden="true" />
          <div className="min-w-0 flex-[1_1_16rem]">
            <p className="font-medium leading-snug">{row.title}</p>
            <p className="text-sm text-muted-foreground">
              {showEmployee ? <span className="font-medium text-foreground">{row.employee.name} · </span> : null}
              {row.sentAt ? t("sentOn", { date: when.time(row.sentAt) }) : null}{row.batchId ? ` · ${t("eachCopy")}` : null}{detail ? ` · ${detail}` : null}
            </p>
            {turn?.notDelivered ? <p className="text-sm text-destructive">{t("notDelivered", { name: turn.fullName })}</p> : null}
          </div>
          <HomePill tone={STATUS_TONE[row.status]}>{t(`status.${row.status}`)}</HomePill>
          <div className="flex flex-wrap gap-2">
            {row.manageable && turn ? <Button type="button" size="sm" variant="outline" className="min-h-9 rounded-full" data-testid="document-remind" disabled={busy !== null} onClick={() => void act(row, "remind")}>{t("remind")}</Button> : null}
            {row.manageable && row.status === "waiting" ? <Button type="button" size="sm" variant="ghost" className="min-h-9 rounded-full" data-testid="document-recall" disabled={busy !== null} onClick={() => void act(row, "recall")}>{t("recall")}</Button> : null}
            <Button asChild size="sm" variant="ghost" className="min-h-9 rounded-full"><a href={`${BASE}/documents/${encodeURIComponent(row.id)}/file`} target="_blank" rel="noreferrer" data-testid="document-pdf">{t("pdf")}</a></Button>
          </div>
        </li>
      })}
    </ul>
  </div>
}

type SavedTemplate = { id: string; title: string; pages: number; fileName: string; fileSize: number; createdAt: string; createdBy: string | null }
export type DocumentChoices = {
  documents: EmployeeDocumentRow[]
  leaveOrders: Array<{ id: string; number: string; from: string; to: string; days: number; sent: boolean }>
  templates: TemplateStart
  savedTemplates: SavedTemplate[]
  companySigners: Array<{ id: string; name: string }>
  reachable: { phone: boolean; email: boolean }
  manageable: boolean
}

type FieldSpec = { name: string; kind: "text" | "date" | "months"; max?: number; wide?: boolean; optional?: boolean }
const TEMPLATE_FORM: Record<EmployeeTemplateKey, FieldSpec[]> = {
  hire: [
    { name: "number", kind: "text", max: TEMPLATE_NUMBER_MAX }, { name: "issuedOn", kind: "date" }, { name: "startDate", kind: "date" },
    { name: "position", kind: "text", max: TEMPLATE_TEXT_MAX.position }, { name: "department", kind: "text", max: TEMPLATE_TEXT_MAX.department, optional: true },
    { name: "probationMonths", kind: "months", optional: true }, { name: "contractNumber", kind: "text", max: TEMPLATE_TEXT_MAX.contractNumber, optional: true }, { name: "contractDate", kind: "date", optional: true },
  ],
  trip: [
    { name: "number", kind: "text", max: TEMPLATE_NUMBER_MAX }, { name: "issuedOn", kind: "date" }, { name: "destination", kind: "text", max: TEMPLATE_TEXT_MAX.destination },
    { name: "from", kind: "date" }, { name: "to", kind: "date" }, { name: "purpose", kind: "text", max: TEMPLATE_TEXT_MAX.purpose, wide: true },
  ],
  acquaintance: [{ name: "document", kind: "text", max: TEMPLATE_TEXT_MAX.document, wide: true }, { name: "issuedOn", kind: "date" }],
}
const INPUT = "min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"

/** What a ready template asks, filled in from the card; a refusal is said at its field. */
function TemplateForm({ templateKey, values, problem, disabled, onChange }: { templateKey: EmployeeTemplateKey; values: Record<string, unknown>; problem: { field: string; kind: string } | null; disabled: boolean; onChange: (name: string, value: unknown) => void }) {
  const t = useTranslations("personnelDocuments")
  return <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2" data-testid={`template-form-${templateKey}`}>
    {TEMPLATE_FORM[templateKey].map(field => {
      const id = `template-${field.name}`, wrong = problem?.field === field.name
      const value = values[field.name]
      return <label key={field.name} className={`space-y-1.5 text-sm ${field.wide ? "sm:col-span-2" : ""}`}>
        <span className="font-medium">{t(`templateFields.${field.name}`)}{field.optional ? <span className="font-normal text-muted-foreground"> · {t("optional")}</span> : null}</span>
        {field.kind === "months"
          ? <select id={id} className={`${INPUT} ${wrong ? "border-destructive" : ""}`} value={value === null || value === undefined ? "" : String(value)} disabled={disabled} data-testid={id}
              onChange={event => onChange(field.name, event.target.value === "" ? null : Number(event.target.value))}>
              <option value="">—</option>
              {Array.from({ length: TEMPLATE_MAX_PROBATION_MONTHS + 1 }, (_, months) => <option key={months} value={months}>{months === 0 ? t("noProbation") : t("months", { count: months })}</option>)}
            </select>
          : <Input id={id} type={field.kind === "date" ? "date" : "text"} className={`min-h-11 ${wrong ? "border-destructive" : ""}`} maxLength={field.max} value={typeof value === "string" ? value : ""} disabled={disabled} aria-invalid={wrong || undefined} data-testid={id}
              onChange={event => onChange(field.name, event.target.value)} />}
        {wrong ? <span className="block text-sm text-destructive" data-testid={`template-problem-${field.name}`}>{t(`fieldProblem.${problem!.kind}`)}</span> : null}
      </label>
    })}
  </div>
}

/** «İşə qəbul əmri», «Ezamiyyət əmri», «Tanışlıq vərəqi»: what the field problem `destination:required` means. */
const readProblem = (code: unknown, problem: unknown): { field: string; kind: string } | null => {
  if (code === "MTM_ATTENDANCE_DOCUMENT_NUMBER_TAKEN") return { field: "number", kind: "taken" }
  if (code !== "MTM_ATTENDANCE_DOCUMENT_INVALID" || typeof problem !== "string" || !problem.includes(":")) return null
  const [field, kind] = problem.split(":")
  return { field, kind }
}

/** Send one document to this person: what, who of the company signs first, how long the link lives. */
export function EmployeeDocumentSend({ agentId, name, choices, onSent, onClose }: { agentId: string; name: string; choices: DocumentChoices; onSent: (text: string) => void; onClose: () => void }) {
  const t = useTranslations("personnelDocuments"), locale = useLocale()
  const day = useMemo(() => createDateFormatter(locale, { timeZone: "UTC", day: "numeric", month: "long" }), [locale])
  const firstOrder = choices.leaveOrders.find(order => !order.sent)
  const [what, setWhat] = useState<string>(firstOrder ? `order:${firstOrder.id}` : "template:hire")
  const [file, setFile] = useState<File | null>(null), [title, setTitle] = useState(""), [keep, setKeep] = useState(false)
  const [fields, setFields] = useState<Record<EmployeeTemplateKey, Record<string, unknown>>>(() => ({ hire: { ...choices.templates.hire }, trip: { ...choices.templates.trip }, acquaintance: { ...choices.templates.acquaintance } }))
  const [signer, setSigner] = useState(""), [days, setDays] = useState<number>(EMPLOYEE_DOCUMENT_DEFAULT_DAYS), [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [problem, setProblem] = useState<{ field: string; kind: string } | null>(null)
  const reachable = choices.reachable.phone || choices.reachable.email
  const templateKey = what.startsWith("template:") ? (what.slice(9) as EmployeeTemplateKey) : null
  const companyAllowed = !templateKey || templateTakesCompanySigner(templateKey)
  const choose = (value: string) => { setWhat(value); setProblem(null); setError(null); if (value === "template:acquaintance") setSigner("") }
  const input = () => ({
    source: templateKey ? "template" : what === "file" || what.startsWith("saved:") ? "file" : "leave_order",
    ...(what.startsWith("order:") ? { leaveOrderId: what.slice(6) } : {}),
    ...(templateKey ? { templateKey, fields: fields[templateKey] } : {}),
    ...(what.startsWith("saved:") ? { savedTemplateId: what.slice(6) } : {}),
    ...(what === "file" && title.trim() ? { title: title.trim() } : {}),
    ...(what === "file" && keep ? { saveAsTemplate: true } : {}),
    companySignerId: companyAllowed ? signer || null : null, expiresInDays: days, ...(message.trim() ? { message: message.trim() } : {}),
  })
  const refuse = (body: { code?: unknown; problem?: unknown } | null) => {
    const atField = readProblem(body?.code, body?.problem)
    setProblem(atField)
    setError(atField ? t("errors.fieldsWrong") : t(documentProblemKey(body?.code, body?.problem)))
  }
  const preview = async () => {
    if (!templateKey) return
    setError(null); setProblem(null)
    const tab = window.open("", "_blank")
    try {
      const response = await fetch(`${BASE}/employees/${encodeURIComponent(agentId)}/documents/preview`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input()) })
      if (!response.ok) { tab?.close(); refuse(await response.json().catch(() => null)); return }
      const url = URL.createObjectURL(await response.blob())
      if (tab) tab.location.href = url
      else window.open(url, "_blank")
    } catch { tab?.close(); setError(t("errors.failed")) }
  }
  const send = async () => {
    setError(null); setProblem(null)
    if (what === "file" && !file) { setError(t("errors.fileMissing")); return }
    setBusy(true)
    try {
      let init: RequestInit
      if (what === "file" && file) {
        const form = new FormData(); form.set("file", file); form.set("input", JSON.stringify(input()))
        init = { method: "POST", body: form }
      } else init = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input()) }
      const response = await fetch(`${BASE}/employees/${encodeURIComponent(agentId)}/documents`, init)
      const body = await response.json().catch(() => null)
      if (!response.ok || body?.success !== true) { refuse(body); return }
      const reached = body.data?.delivery && (body.data.delivery.whatsapp === "sent" || body.data.delivery.email === "sent")
      const kept = body.data?.templateSaved === "saved" ? t("templateKept") : body.data?.templateSaved === "NAME_TAKEN" ? t("templateNotKeptName") : body.data?.templateSaved ? t("templateNotKept") : ""
      onSent([reached ? t("sentOk", { name: body.data.firstSigner }) : t("sentNoDelivery", { name: body.data.firstSigner }), kept].filter(Boolean).join(" "))
    } catch { setError(t("errors.failed")) }
    finally { setBusy(false) }
  }
  const option = (value: string, label: string, detail: string, disabled = false) => <label key={value} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${what === value ? "border-primary" : ""} ${disabled ? "cursor-not-allowed opacity-60" : ""}`}>
    <input type="radio" name="document-what" className="mt-1" checked={what === value} disabled={disabled || busy} onChange={() => choose(value)} data-testid={`send-what-${value.replace(":", "-")}`} />
    <span><span className="block font-medium">{label}</span><span className="block text-sm text-muted-foreground">{detail}</span></span>
  </label>
  return <section className="space-y-5 rounded-xl border bg-card p-5" data-testid="document-send">
    <div><h3 className="text-base font-semibold">{t("sendTitle")}</h3><p className="text-sm text-muted-foreground">{t("sendFor", { name })}</p></div>
    {!reachable ? <Notice tone="error" testId="send-no-contact">{t("errors.noContact")}</Notice> : !choices.reachable.phone ? <Notice tone="warn">{t("emailOnly")}</Notice> : null}
    <fieldset className="space-y-2"><legend className="mb-1 text-sm font-semibold">{t("whatTitle")}</legend>
      {choices.leaveOrders.map(order => option(`order:${order.id}`, t("leaveOrderOption", { number: order.number }),
        order.sent ? t("leaveOrderSent") : t("leaveOrderDetail", { from: day.format(new Date(`${order.from}T00:00:00Z`)), to: day.format(new Date(`${order.to}T00:00:00Z`)), days: order.days }), order.sent))}
      {choices.leaveOrders.length === 0 ? <p className="text-sm text-muted-foreground">{t("noLeaveOrders")}</p> : null}
      <p className="pt-2 text-sm font-semibold">{t("readyTitle")}</p>
      <div className="grid gap-2 sm:grid-cols-3">
        {EMPLOYEE_TEMPLATE_KEYS.map(key => option(`template:${key}`, t(`templates.${key}.name`), t(`templates.${key}.detail`)))}
      </div>
      {templateKey ? <div className="space-y-2 pl-1">
        <TemplateForm templateKey={templateKey} values={fields[templateKey]} problem={problem} disabled={busy} onChange={(field, value) => { setFields(current => ({ ...current, [templateKey]: { ...current[templateKey], [field]: value } })); if (problem?.field === field) setProblem(null) }} />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" size="sm" className="min-h-9 rounded-full" disabled={busy} data-testid="template-preview" onClick={() => void preview()}><FileText className="mr-2 h-4 w-4" aria-hidden="true" />{t("preview")}</Button>
          <span className="text-xs text-muted-foreground">{t("templateSample")}</span>
        </div>
      </div> : null}
      {choices.savedTemplates.length ? <>
        <p className="pt-2 text-sm font-semibold">{t("savedTitle")}</p>
        <div className="grid gap-2 sm:grid-cols-3">{choices.savedTemplates.map(one => option(`saved:${one.id}`, one.title, t("savedDetail", { pages: one.pages })))}</div>
      </> : null}
      <p className="pt-2 text-sm font-semibold">{t("orFile")}</p>
      {option("file", t("ownFile"), t("ownFileDetail"))}
      {what === "file" ? <div className="grid gap-3 pl-1 sm:grid-cols-2">
        <div className="space-y-1.5 text-sm"><span className="block font-medium">{t("chooseFile")}</span>
          <FilePick accept="application/pdf,.pdf" file={file} disabled={busy} testId="send-file" onPick={setFile} /></div>
        <label className="space-y-1.5 text-sm"><span className="font-medium">{t("docTitle")}</span>
          <Input className="min-h-11" maxLength={EMPLOYEE_DOCUMENT_TITLE_MAX} value={title} disabled={busy} onChange={event => setTitle(event.target.value)} data-testid="send-title" /></label>
        <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={keep} disabled={busy} onChange={event => setKeep(event.target.checked)} data-testid="send-keep-template" />{t("keepAsTemplate")}</label>
      </div> : null}
    </fieldset>
    <fieldset className="space-y-2"><legend className="mb-1 text-sm font-semibold">{t("whoTitle")}</legend>
      {companyAllowed ? <label className="block space-y-1.5 text-sm"><span className="font-medium">1. {t("companySigner")}</span>
        <select className={INPUT} value={signer} disabled={busy} onChange={event => setSigner(event.target.value)} data-testid="send-company-signer">
          <option value="">{t("companyNone")}</option>
          {choices.companySigners.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
        </select></label> : <p className="text-sm text-muted-foreground" data-testid="send-employee-only">{t("employeeOnly")}</p>}
      <p className="text-sm"><span className="font-medium">{signer && companyAllowed ? 2 : 1}. {name}</span> <span className="text-muted-foreground">· {t("employeeSigner")}</span></p>
    </fieldset>
    <fieldset className="space-y-2"><legend className="mb-1 text-sm font-semibold">{t("howTitle")}</legend>
      <label className="flex items-start gap-3 rounded-lg border border-primary p-3"><input type="radio" className="mt-1" checked readOnly /><span><span className="block font-medium">{t("simple")}</span><span className="block text-sm text-muted-foreground">{t("simpleDetail")}</span></span></label>
      <label className="flex items-start gap-3 rounded-lg border p-3 opacity-60"><input type="radio" className="mt-1" disabled /><span><span className="block font-medium">{t("sima")}</span><span className="block text-sm text-muted-foreground">{t("simaSoon")}</span></span></label>
    </fieldset>
    <LinkAndMessage days={days} message={message} disabled={busy} onDays={setDays} onMessage={setMessage} />
    {error ? <Notice tone="error" testId="send-error">{error}</Notice> : null}
    <div className="flex flex-wrap gap-2">
      <Button type="button" className="min-h-11 rounded-full px-6" data-testid="send-submit" disabled={busy || !reachable} onClick={() => void send()}><Send className="mr-2 h-4 w-4" aria-hidden="true" />{t(busy ? "sending" : "send")}</Button>
      <Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={busy} onClick={onClose}>{t("cancel")}</Button>
    </div>
  </section>
}

/** How long the link lives and a word for the person — the same two fields in both send panels. */
export function LinkAndMessage({ days, message, disabled, onDays, onMessage }: { days: number; message: string; disabled: boolean; onDays: (days: number) => void; onMessage: (message: string) => void }) {
  const t = useTranslations("personnelDocuments")
  return <div className="grid gap-3 sm:grid-cols-2">
    <label className="space-y-1.5 text-sm"><span className="font-medium">{t("linkDays")}</span>
      <select className={INPUT} value={days} disabled={disabled} onChange={event => onDays(Number(event.target.value))}>
        {EMPLOYEE_DOCUMENT_LINK_DAYS.map(count => <option key={count} value={count}>{t("days", { count })}</option>)}
      </select></label>
    <label className="space-y-1.5 text-sm"><span className="font-medium">{t("message")}</span>
      <Input className="min-h-11" maxLength={EMPLOYEE_DOCUMENT_MESSAGE_MAX} value={message} disabled={disabled} onChange={event => onMessage(event.target.value)} /></label>
  </div>
}

type FileRow = { id: string; title: string; fileName: string; mimeType: string; fileSize: number; createdAt: string; uploadedBy: string | null }

/** The card's «Sənədlər» tab. */
export function EmployeeDocumentsPanel({ agentId, name, sendNow = false }: { agentId: string; name: string; /** Opens on the send form: the card's «Sənəd göndər». */ sendNow?: boolean }) {
  const t = useTranslations("personnelDocuments"), when = useDay()
  const [choices, setChoices] = useState<DocumentChoices | null>(null), [files, setFiles] = useState<{ files: FileRow[]; manageable: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null), [sending, setSending] = useState(sendNow), [notice, setNotice] = useState<string | null>(null)
  const [upload, setUpload] = useState<File | null>(null), [uploadTitle, setUploadTitle] = useState(""), [uploading, setUploading] = useState(false), [fileError, setFileError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement | null>(null)
  const load = useCallback(async () => {
    setError(null)
    try {
      const [docs, kept] = await Promise.all([
        fetch(`${BASE}/employees/${encodeURIComponent(agentId)}/documents`, { cache: "no-store" }).then(async response => ({ ok: response.ok, body: await response.json().catch(() => null) })),
        fetch(`${BASE}/employees/${encodeURIComponent(agentId)}/files`, { cache: "no-store" }).then(async response => ({ ok: response.ok, body: await response.json().catch(() => null) })),
      ])
      if (!docs.ok || !kept.ok) { setError(t(documentProblemKey(docs.body?.code ?? kept.body?.code))); return }
      setChoices(docs.body.data as DocumentChoices); setFiles(kept.body.data)
    } catch { setError(t("errors.failed")) }
  }, [agentId, t])
  useEffect(() => { void load() }, [load])

  const addFile = async () => {
    if (!upload) { setFileError(t("errors.fileMissing")); return }
    if (upload.size > EMPLOYEE_FILE_MAX_BYTES) { setFileError(t("errors.fileTooLarge")); return }
    setUploading(true); setFileError(null)
    try {
      const form = new FormData(); form.set("file", upload); if (uploadTitle.trim()) form.set("title", uploadTitle.trim())
      const response = await fetch(`${BASE}/employees/${encodeURIComponent(agentId)}/files`, { method: "POST", body: form })
      const body = await response.json().catch(() => null)
      if (!response.ok) { setFileError(t(documentProblemKey(body?.code, body?.problem))); return }
      setUpload(null); setUploadTitle(""); if (input.current) input.current.value = ""
      await load()
    } catch { setFileError(t("errors.failed")) }
    finally { setUploading(false) }
  }
  const removeFile = async (row: FileRow) => {
    if (!window.confirm(t("removeConfirm", { title: row.title }))) return
    const response = await fetch(`${BASE}/employees/${encodeURIComponent(agentId)}/files/${encodeURIComponent(row.id)}`, { method: "DELETE" }).catch(() => null)
    const body = await response?.json().catch(() => null)
    if (!response?.ok) { setFileError(t(documentProblemKey(body?.code))); return }
    await load()
  }

  if (error) return <Notice tone="error" testId="documents-error">{error}</Notice>
  if (!choices || !files) return <p className="text-sm text-muted-foreground">{t("loading")}</p>
  return <div className="space-y-5" data-testid="documents-panel">
    {!choices.manageable ? <Notice tone="warn" testId="documents-own">{t("errors.ownCard")}</Notice> : null}
    {notice ? <Notice tone="ok" testId="documents-sent">{notice}</Notice> : null}
    <Card icon={<FileSignature className="h-5 w-5 text-muted-foreground" aria-hidden="true" />} title={t("sentTitle")} testId="documents-sent-card"
      action={choices.manageable && !sending ? <Button type="button" size="sm" className="min-h-9 rounded-full" data-testid="document-send-open" onClick={() => { setSending(true); setNotice(null) }}><Send className="mr-2 h-4 w-4" aria-hidden="true" />{t("sendButton")}</Button> : null}>
      <div className="space-y-4">
        {sending ? <EmployeeDocumentSend agentId={agentId} name={name} choices={choices} onClose={() => setSending(false)} onSent={text => { setSending(false); setNotice(text); void load() }} /> : null}
        <EmployeeDocumentList rows={choices.documents} onChanged={() => void load()} />
      </div>
    </Card>
    <Card icon={<FolderOpen className="h-5 w-5 text-muted-foreground" aria-hidden="true" />} title={t("filesTitle")} testId="documents-files-card">
      <div className="space-y-3">
        {files.manageable ? <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <div className="min-w-0 space-y-1.5 text-sm"><span className="block font-medium">{t("chooseAnyFile")}</span>
            <FilePick inputRef={input} accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp" file={upload} disabled={uploading} testId="file-input" onPick={setUpload} /></div>
          <label className="space-y-1.5 text-sm"><span className="font-medium">{t("fileTitle")}</span>
            <Input className="min-h-11" maxLength={200} placeholder={t("fileTitlePlaceholder")} value={uploadTitle} disabled={uploading} onChange={event => setUploadTitle(event.target.value)} data-testid="file-title" /></label>
          <Button type="button" variant="outline" className="min-h-11 rounded-full" data-testid="file-add" disabled={uploading} onClick={() => void addFile()}><Paperclip className="mr-2 h-4 w-4" aria-hidden="true" />{t(uploading ? "adding" : "addFile")}</Button>
          <p className="text-xs text-muted-foreground sm:col-span-3">{t("fileHint")}</p>
        </div> : null}
        {fileError ? <Notice tone="error" testId="file-error">{fileError}</Notice> : null}
        {files.files.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="files-empty">{t("noFiles")}</p> : <ul className="divide-y">
          {files.files.map(row => <li key={row.id} className="flex flex-wrap items-center gap-3 py-3" data-testid="file-row">
            <FileText className="hidden h-5 w-5 shrink-0 text-muted-foreground sm:block" aria-hidden="true" />
            <div className="min-w-0 flex-[1_1_16rem]"><p className="font-medium leading-snug">{row.title}</p>
              <p className="text-sm text-muted-foreground">{t("uploadedOn", { date: when.day(row.createdAt) })}{row.uploadedBy ? ` · ${row.uploadedBy}` : ""} · {t("sealed")}</p></div>
            <div className="flex gap-2">
              <Button asChild size="sm" variant="ghost" className="min-h-9 rounded-full"><a href={`${BASE}/employees/${encodeURIComponent(agentId)}/files/${encodeURIComponent(row.id)}`} target="_blank" rel="noreferrer" data-testid="file-open">{t("open")}</a></Button>
              {files.manageable ? <Button type="button" size="sm" variant="ghost" className="min-h-9 rounded-full text-destructive" data-testid="file-remove" onClick={() => void removeFile(row)}>{t("remove")}</Button> : null}
            </div>
          </li>)}
        </ul>}
      </div>
    </Card>
  </div>
}
