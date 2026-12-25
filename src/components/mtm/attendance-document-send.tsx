"use client"

/**
 * Personnel → «Nə göndərək?»: a wall of tiles, one per paper, and three short questions — to whom, is everything
 * right, who signs — with the paper itself beside them (owner 2026-12-22: «интуитивно понятно с виджетами, иконками»;
 * mock docs/mockups/personnel-documents — «Давай»). The page «Sənədlər» and the employee's card open the same flow;
 * on the card the person is already known.
 *
 * One way for one person and for many: an own PDF or a kept template goes to everybody ticked, a copy of its own to
 * each (POST …/documents/batch); one person is an ordinary sending (POST …/employees/<id>/documents), where somebody
 * of the company may sign first.
 */
import { TripAllowance } from "@/components/mtm/attendance-trip-allowance"
import { EMPTY_TRIP_ALLOWANCE, readTripDraft, tripChanged } from "@/lib/mtm/trip-allowance"
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, FileText, Send, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { ContractSheet, DOCUMENTS_API as BASE, FIELD, Face, FilePick, LinkAndMessage, Notice, PaperSheet, PdfSheet, Picture, documentProblemKey, firstName, useDay, type DocumentPicture, type SavedTemplate } from "@/components/mtm/attendance-document-parts"
import { cn } from "@/lib/utils"
import { EMPLOYEE_DOCUMENT_DEFAULT_DAYS, EMPLOYEE_DOCUMENT_TITLE_MAX, type EmployeeDocumentRow } from "@/lib/mtm/employee-documents"
import {
  EMPLOYEE_BATCH_MAX, TEMPLATE_MAX_PROBATION_MONTHS, TEMPLATE_NUMBER_MAX, TEMPLATE_TEXT_MAX, readTemplateFields, templateNamesPay, templateNeedsCompanySigner, templatePaperText, templateTakesCompanySigner,
  type AnyTemplateFields, type ContractFields, type EmployeeTemplateKey, type PersonnelPaperText, type TemplateCompany, type TemplateStart,
} from "@/lib/mtm/employee-templates"
import type { CertificateKind } from "@/lib/mtm/certificates"
import type { ContractCompany, ContractPerson } from "@/lib/mtm/labour-contract"

/** A paper of the wall: `leave`, `template:hire`, `saved:<id>`, `pdf`. */
export type DocumentId = "leave" | `template:${EmployeeTemplateKey}` | `saved:${string}` | "pdf"
export type SendPerson = { id: string; name: string; position: string | null; team: string | null; reachable: boolean; own: boolean }
export type SendOrder = { id: string; number: string; from: string; to: string; days: number; employee: { id: string; name: string } }
/** `fields` — what is known already: the days of an explanation a reprimand is written from. */
export type SendStart = { doc: DocumentId; personIds?: string[]; title?: string; fields?: Record<string, unknown> }
export type DocumentChoices = {
  documents: EmployeeDocumentRow[]
  leaveOrders: Array<{ id: string; number: string; from: string; to: string; days: number; sent: boolean; paper: PersonnelPaperText }>
  company: TemplateCompany
  templates: TemplateStart
  /** Both sides of a labour contract; the person's numbers are masked. */
  contractParties: { company: ContractCompany; person: ContractPerson }
  currency: string
  savedTemplates: SavedTemplate[]
  companySigners: Array<{ id: string; name: string }>
  reachable: { phone: boolean; email: boolean }
  manageable: boolean
}

const templateOf = (doc: DocumentId) => (doc.startsWith("template:") ? (doc.slice(9) as EmployeeTemplateKey) : null)
const savedOf = (doc: DocumentId) => (doc.startsWith("saved:") ? doc.slice(6) : null)
const pictureOf = (doc: DocumentId): DocumentPicture => doc === "leave" || doc === "pdf" ? doc : templateOf(doc) ?? "template"
/** Kept templates the wall shows at once; the rest open on «Hamısı». */
const SAVED_SHOWN = 6

/** The ready papers by the occasion they are written on; the leave order stands first at work. */
const OCCASIONS: ReadonlyArray<{ id: "hiring" | "work"; keys: readonly EmployeeTemplateKey[] }> = [{ id: "hiring", keys: ["contract", "hire", "acquaintance"] }, { id: "work", keys: ["trip", "bonus", "thanks", "reprimand"] }]

/** «Nə göndərək?» — what can be sent, each with what it is or whom it is ready for. */
export function DocumentWall({ orders, savedTemplates, person, seesPay = true, onPick, onAdd, onCertificate }: { orders: SendOrder[]; savedTemplates: SavedTemplate[]; /** On the card: the papers are for this person. */ person?: boolean; /** Papers that name a salary or a sum are not offered to whoever may not see them. */ seesPay?: boolean; onPick: (doc: DocumentId) => void; onAdd?: () => void; onCertificate?: (kind: CertificateKind) => void }) {
  const t = useTranslations("personnelDocuments"), [all, setAll] = useState(false)
  const saved = all ? savedTemplates : savedTemplates.slice(0, SAVED_SHOWN)
  const tile = (key: string, picture: DocumentPicture, name: string, sub: string, onClick: () => void, hot = false) => <button key={key} type="button" onClick={onClick} data-testid={`document-tile-${key.replace(":", "-")}`}
    className="flex min-h-[5.5rem] items-center gap-3.5 rounded-2xl border-2 border-transparent bg-muted/60 p-3 text-left transition-colors hover:border-border hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
    <Picture name={picture} /><span className="min-w-0"><span className="block break-words font-bold leading-snug">{name}</span>
      <span className={cn("mt-0.5 block text-sm leading-snug", hot ? "font-semibold text-orange-700 dark:text-orange-300" : "text-muted-foreground")}>{sub}</span></span></button>
  const group = (id: string, tiles: ReactNode) => <section key={id} aria-label={t(`occasions.${id}`)}><h3 className="mb-2.5 text-[15px] font-bold text-muted-foreground">{t(`occasions.${id}`)}</h3><div className="grid gap-2.5 @[34rem]:grid-cols-2 @[62rem]:grid-cols-4">{tiles}</div></section>
  const leave = tile("leave", "leave", t("tiles.leave"), orders.length === 0 ? t("tiles.leaveNone") : person || orders.length > 1 ? t("tiles.leaveReady", { count: orders.length }) : t("tiles.leaveReadyFor", { name: firstName(orders[0].employee.name) }), () => onPick("leave"), orders.length > 0)
  return <div className="@container space-y-6" data-testid="document-wall">
    {OCCASIONS.map(({ id, keys }) => group(id, <>{id === "work" ? leave : null}{keys.filter(key => seesPay || !templateNamesPay(key)).map(key => tile(`template:${key}`, key, t(`templates.${key}.name`), t(`templates.${key}.detail`), () => onPick(`template:${key}`)))}</>))}
    {onCertificate ? group("certificates", <>{tile("certificate:work", "certificate", t("tiles.certificateWork"), t("tiles.certificateWorkFor"), () => onCertificate("work"))}
      {seesPay ? tile("certificate:pay", "certificate", t("tiles.certificatePay"), t("tiles.certificatePayFor"), () => onCertificate("pay")) : null}</>) : null}
    {group("own", <>{saved.map(one => tile(`saved:${one.id}`, "template", one.title, t("tiles.saved"), () => onPick(`saved:${one.id}`)))}
    {tile("pdf", "pdf", t("tiles.pdf"), person ? t("tiles.pdfOne") : t("tiles.pdfMany"), () => onPick("pdf"))}
    {onAdd ? <button type="button" onClick={onAdd} data-testid="document-tile-add" className="flex min-h-[5.5rem] items-center gap-3.5 rounded-2xl border-2 border-dashed border-border p-3 text-left transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Picture name="add" /><span className="min-w-0"><span className="block font-bold leading-snug">{t("templateAdd")}</span><span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{t("tiles.add")}</span></span></button> : null}</>)}
    {savedTemplates.length > SAVED_SHOWN ? <Button type="button" variant="ghost" className="mt-3 min-h-11 rounded-full" aria-expanded={all} onClick={() => setAll(!all)}>{all ? t("less") : t("tiles.allTemplates", { count: savedTemplates.length })}</Button> : null}</div>
}

type FieldSpec = {
  name: string; kind: "text" | "date" | "months" | "sum" | "month" | "whole" | "term" | "lines"; max?: number; optional?: boolean; /** Asked as a question: nothing fills it in. */ ask?: boolean; half?: boolean
  /** The word for the field and its example, where the same name is said differently in another paper. */
  label?: string; example?: string; /** What stands after a number: «saat», «gün». */ unit?: "hours" | "days"; when?: (values: Record<string, unknown>) => boolean
}
const REASON = (key: string, max: number): FieldSpec => ({ name: "reason", kind: "text", max, ask: true, label: `${key}Reason`, example: `${key}Reason` })
const NUMBERED: FieldSpec[] = [{ name: "number", kind: "text", max: TEMPLATE_NUMBER_MAX }, { name: "issuedOn", kind: "date" }]
const TEMPLATE_FORM: Record<EmployeeTemplateKey, FieldSpec[]> = {
  contract: [
    { name: "position", kind: "text", max: TEMPLATE_TEXT_MAX.position }, { name: "department", kind: "text", max: TEMPLATE_TEXT_MAX.department, optional: true }, { name: "pay", kind: "sum" },
    { name: "startDate", kind: "date" }, { name: "term", kind: "term" }, { name: "endsOn", kind: "date", when: values => values.term === "fixed" }, { name: "probationMonths", kind: "months", optional: true },
    { name: "weeklyHours", kind: "whole", max: 60, unit: "hours" }, { name: "leaveDays", kind: "whole", max: 120, unit: "days" }, { name: "workplace", kind: "text", max: TEMPLATE_TEXT_MAX.workplace, optional: true },
    { name: "extra", kind: "lines", max: TEMPLATE_TEXT_MAX.extra, optional: true }, { name: "number", kind: "text", max: TEMPLATE_NUMBER_MAX, label: "contractNumber" }, { name: "issuedOn", kind: "date", label: "contractDate" },
  ],
  bonus: [{ name: "amount", kind: "sum", ask: true, half: true }, { name: "month", kind: "month", ask: true, half: true }, REASON("bonus", TEMPLATE_TEXT_MAX.bonusReason), ...NUMBERED],
  thanks: [REASON("thanks", TEMPLATE_TEXT_MAX.thanksReason), ...NUMBERED],
  reprimand: [REASON("reprimand", TEMPLATE_TEXT_MAX.reprimandReason), { name: "happenedOn", kind: "date", ask: true, half: true }, { name: "explainedOn", kind: "date", ask: true, half: true, optional: true }, ...NUMBERED],
  hire: [
    { name: "position", kind: "text", max: TEMPLATE_TEXT_MAX.position }, { name: "department", kind: "text", max: TEMPLATE_TEXT_MAX.department, optional: true },
    { name: "startDate", kind: "date" }, { name: "probationMonths", kind: "months", optional: true },
    { name: "contractNumber", kind: "text", max: TEMPLATE_TEXT_MAX.contractNumber, optional: true }, { name: "contractDate", kind: "date", optional: true },
    { name: "number", kind: "text", max: TEMPLATE_NUMBER_MAX }, { name: "issuedOn", kind: "date" },
  ],
  trip: [
    { name: "destination", kind: "text", max: TEMPLATE_TEXT_MAX.destination, ask: true }, { name: "from", kind: "date", ask: true, half: true }, { name: "to", kind: "date", ask: true, half: true },
    { name: "purpose", kind: "text", max: TEMPLATE_TEXT_MAX.purpose, ask: true }, { name: "number", kind: "text", max: TEMPLATE_NUMBER_MAX }, { name: "issuedOn", kind: "date" },
  ],
  acquaintance: [{ name: "document", kind: "text", max: TEMPLATE_TEXT_MAX.document, ask: true }, { name: "issuedOn", kind: "date" }],
}
const EMPTY_FIELDS: { [K in EmployeeTemplateKey]: AnyTemplateFields } = {
  contract: { number: "", issuedOn: "", startDate: "", term: "indefinite", endsOn: null, probationMonths: null, position: "", department: "", pay: "", weeklyHours: null, leaveDays: null, workplace: "", extra: "" },
  bonus: { number: "", issuedOn: "", amount: "", month: "", reason: "" },
  thanks: { number: "", issuedOn: "", reason: "" },
  reprimand: { number: "", issuedOn: "", happenedOn: "", reason: "", explainedOn: null },
  hire: { number: "", issuedOn: "", startDate: "", position: "", department: "", probationMonths: null, contractNumber: "", contractDate: null },
  trip: { number: "", issuedOn: "", destination: "", from: "", to: "", purpose: "", allowance: EMPTY_TRIP_ALLOWANCE },
  acquaintance: { issuedOn: "", document: "" },
}
type Problem = { field: string; kind: string }
/** What a refusal says about one field: `destination:required`, or the number given this year. */
const readProblem = (code: unknown, problem: unknown): Problem | null => {
  if (code === "MTM_ATTENDANCE_DOCUMENT_NUMBER_TAKEN") return { field: "number", kind: "taken" }
  if (code !== "MTM_ATTENDANCE_DOCUMENT_INVALID" || typeof problem !== "string" || !problem.includes(":")) return null
  const [field, kind] = problem.split(":")
  return { field, kind }
}
const fold = (value: string) => value.toLocaleLowerCase("az").replaceAll("ı", "i").replaceAll("ə", "e").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
/** People the first question draws at once: more are found by name. */
const PEOPLE_SHOWN = 60

/** The salary months a bonus may go with: two before the order, the order's own and five after, and the one that is written. */
function monthsAround(written: string, issuedOn: string): string[] {
  const from = /^\d{4}-\d{2}/.exec(issuedOn)?.[0] ?? /^\d{4}-\d{2}$/.exec(written)?.[0]
  if (!from) return written ? [written] : []
  const [year, month] = from.split("-").map(Number)
  const near = Array.from({ length: 8 }, (_, at) => new Date(Date.UTC(year, month - 3 + at, 1)).toISOString().slice(0, 7))
  return written && !near.includes(written) ? [...near, written].sort() : near
}

/** What the template says, as text with «Dəyiş» beside it; what nothing fills in is asked. */
function TemplateCheck({ templateKey, values, currency, problem, disabled, opened, onOpen, onChange }: { templateKey: EmployeeTemplateKey; values: Record<string, unknown>; currency: string; problem: Problem | null; disabled: boolean; opened: ReadonlySet<string>; onOpen: (name: string) => void; onChange: (name: string, value: unknown) => void }) {
  const t = useTranslations("personnelDocuments"), when = useDay()
  const said = (field: FieldSpec) => {
    const value = values[field.name]
    if (field.kind === "months") return typeof value === "number" ? (value === 0 ? t("noProbation") : t("months", { count: value })) : ""
    if (field.kind === "whole") return typeof value === "number" || (typeof value === "string" && value) ? t(`${field.unit!}Count`, { count: Number(value) }) : ""
    if (field.kind === "term") return t(`terms.${value === "fixed" ? "fixed" : "indefinite"}`)
    if (typeof value !== "string" || !value) return ""
    return field.kind === "date" ? when.full(value) : field.kind === "sum" ? `${value} ${currency}` : field.kind === "lines" ? value.split("\n").filter(line => line.trim()).join("; ") : value
  }
  const labelOf = (field: FieldSpec) => t(`templateFields.${field.label ?? field.name}`)
  const input = (field: FieldSpec) => {
    const id = `template-${field.name}`, wrong = problem?.field === field.name, value = values[field.name]
    return <label key={field.name} className={cn("block space-y-1.5", !field.half && "@[30rem]:col-span-2")}>
      <span className="block text-sm font-semibold">{labelOf(field)}{field.kind === "sum" ? `, ${currency}` : null}{field.optional ? <span className="font-normal text-muted-foreground"> · {t("optional")}</span> : null}</span>
      {field.kind === "months"
        ? <select id={id} className={cn(FIELD, wrong && "border-destructive")} value={value === null || value === undefined ? "" : String(value)} disabled={disabled} data-testid={id} onChange={event => onChange(field.name, event.target.value === "" ? null : Number(event.target.value))}>
            <option value="">—</option>{Array.from({ length: TEMPLATE_MAX_PROBATION_MONTHS + 1 }, (_, months) => <option key={months} value={months}>{months === 0 ? t("noProbation") : t("months", { count: months })}</option>)}</select>
        : field.kind === "month" ? <select id={id} className={cn(FIELD, wrong && "border-destructive")} value={typeof value === "string" ? value : ""} disabled={disabled} data-testid={id} onChange={event => onChange(field.name, event.target.value)}>
            {monthsAround(typeof value === "string" ? value : "", String(values.issuedOn ?? "")).map(month => <option key={month} value={month}>{when.month(month)}</option>)}</select>
        : field.kind === "term" ? <span className="flex flex-wrap gap-2" id={id} role="group">{(["indefinite", "fixed"] as const).map(term => <button key={term} type="button" aria-pressed={(value === "fixed" ? "fixed" : "indefinite") === term} disabled={disabled} data-testid={`${id}-${term}`} onClick={() => onChange(field.name, term)}
            className={cn("min-h-12 rounded-full border-2 px-5 text-[15px] font-semibold", (value === "fixed" ? "fixed" : "indefinite") === term ? "border-orange-600 text-orange-700 dark:text-orange-300" : "border-border hover:border-foreground/40")}>{t(`terms.${term}`)}</button>)}</span>
        : field.kind === "lines" ? <><Textarea id={id} rows={4} maxLength={field.max} className={cn("rounded-xl text-base leading-relaxed", wrong && "border-destructive")} placeholder={t("placeholders.extra")} value={typeof value === "string" ? value : ""} disabled={disabled} aria-invalid={wrong || undefined} data-testid={id} onChange={event => onChange(field.name, event.target.value)} />
            <span className="block text-xs text-muted-foreground">{t("extraHint")}</span></>
        : <Input id={id} type={field.kind === "date" ? "date" : field.kind === "whole" ? "number" : "text"} inputMode={field.kind === "sum" ? "decimal" : undefined} min={field.kind === "whole" ? 0 : undefined} max={field.kind === "whole" ? field.max : undefined}
            className={cn("min-h-12 rounded-xl text-base", wrong && "border-destructive")} maxLength={field.kind === "text" ? field.max : undefined} placeholder={field.kind === "text" && field.ask ? t(`placeholders.${field.example ?? field.name}`) : field.kind === "sum" ? "1 200" : undefined}
            value={typeof value === "string" || typeof value === "number" ? value : ""} disabled={disabled} aria-invalid={wrong || undefined} data-testid={id} onChange={event => onChange(field.name, event.target.value)} />}
      {wrong ? <span className="block text-sm font-medium text-destructive" role="alert" data-testid={`template-problem-${field.name}`}>{t(`fieldProblem.${problem!.kind}`)}</span> : null}
    </label>
  }
  const isInput = (field: FieldSpec) => field.ask || opened.has(field.name) || problem?.field === field.name
  const shown = TEMPLATE_FORM[templateKey].filter(field => !field.when || field.when(values)), asked = shown.filter(field => field.ask), facts = shown.filter(field => !field.ask)
  return <div className="@container space-y-4" data-testid={`template-form-${templateKey}`}>
    {asked.length ? <div className="grid gap-4 @[30rem]:grid-cols-2">{asked.map(input)}</div> : null}
    <dl className="divide-y">{facts.map(field => isInput(field) ? <div key={field.name} className="py-3">{input(field)}</div>
      : <div key={field.name} className="flex flex-wrap items-center gap-x-3 py-1.5" data-testid={`template-fact-${field.name}`}><dt className="w-40 text-sm text-muted-foreground max-sm:w-full">{labelOf(field)}</dt>
          <dd className="m-0 min-w-0 flex-1 break-words font-semibold">{said(field) || <span className="font-normal text-muted-foreground">{t("notWritten")}</span>}</dd>
          <Button type="button" variant="ghost" size="sm" className="text-sm min-h-10 rounded-full text-orange-700 dark:text-orange-300" disabled={disabled} data-testid={`template-change-${field.name}`} onClick={() => onOpen(field.name)}>{t(said(field) ? "change" : "write")}</Button></div>)}</dl>
    {templateKey === "trip" ? <TripAllowance draft={readTripDraft(values.allowance) ?? { ...EMPTY_TRIP_ALLOWANCE, place: "none" }} trip={{ destination: String(values.destination ?? ""), from: String(values.from ?? ""), to: String(values.to ?? "") }} problem={problem?.field.startsWith("allowance") ? problem : null} disabled={disabled} onChange={next => onChange("allowance", next)} /> : null}
  </div>
}

type Step = "who" | "check" | "send"

export function DocumentSend({ start, people, orders, savedTemplates, person, loaded, onSent, onClose, onTemplateRemoved }: {
  start: SendStart
  people: SendPerson[]
  /** Issued leave orders nobody was asked to sign yet. */
  orders: SendOrder[]
  savedTemplates: SavedTemplate[]
  /** On the card: the person is known, and `loaded` is what the card has read about them. */
  person?: { id: string; name: string } | null
  loaded?: DocumentChoices | null
  onSent: (text: string) => void
  onClose: () => void
  onTemplateRemoved?: () => void
}) {
  const t = useTranslations("personnelDocuments"), when = useDay()
  const doc = start.doc, templateKey = templateOf(doc), saved = savedTemplates.find(one => one.id === savedOf(doc)) ?? null
  // An own PDF and a kept template go to as many people as are ticked — on the page; a paper about a person is theirs.
  const many = !person && (doc === "pdf" || saved !== null)
  const steps = useMemo<Step[]>(() => [...((doc === "leave" ? orders.length !== 1 : !person) ? ["who" as const] : []), ...(saved ? [] : ["check" as const]), "send" as const], [doc, orders.length, person, saved])
  const byId = useMemo(() => new Map(people.map(one => [one.id, one])), [people])
  const [who, setWho] = useState<string[]>(() => person ? [person.id] : (start.personIds ?? []).filter(id => { const one = byId.get(id); return one && one.reachable && !one.own }))
  const [orderId, setOrderId] = useState<string | null>(() => doc !== "leave" ? null : orders.length === 1 ? orders[0].id : orders.find(order => start.personIds?.includes(order.employee.id))?.id ?? null)
  const [step, setStep] = useState<Step>(steps[0])
  const [choices, setChoices] = useState<DocumentChoices | null>(loaded ?? null), [loading, setLoading] = useState(false)
  const [fields, setFields] = useState<Record<string, unknown>>(() => templateKey ? { ...(loaded?.templates[templateKey] ?? EMPTY_FIELDS[templateKey]), ...start.fields } : {})
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const [file, setFile] = useState<File | null>(null), [title, setTitle] = useState(start.title ?? ""), [keep, setKeep] = useState(false)
  const [signer, setSigner] = useState(""), [signing, setSigning] = useState(false), [more, setMore] = useState(false)
  const [days, setDays] = useState<number>(EMPLOYEE_DOCUMENT_DEFAULT_DAYS), [message, setMessage] = useState("")
  const [query, setQuery] = useState(""), [team, setTeam] = useState("")
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [problem, setProblem] = useState<Problem | null>(null), [unreached, setUnreached] = useState<ReadonlySet<string>>(new Set())

  const nameOf = (id: string) => (person?.id === id ? person.name : byId.get(id)?.name ?? orders.find(order => order.employee.id === id)?.employee.name ?? "")
  const single = who.length === 1 ? who[0] : null
  const signerAllowed = single !== null && (!templateKey || templateTakesCompanySigner(templateKey))
  const heading = doc === "leave" ? t("tiles.leave") : templateKey ? t(`templates.${templateKey}.name`) : saved ? saved.title : t("tiles.pdf")

  /** The director signs an order first when they work in the CRM; anybody else is the person's choice. */
  const directorOf = useCallback((from: DocumentChoices) => {
    if (doc !== "leave" && !(templateKey && templateTakesCompanySigner(templateKey))) return ""
    const director = from.company.director?.trim()
    return director ? from.companySigners.find(one => fold(one.name) === fold(director))?.id ?? "" : ""
  }, [doc, templateKey])
  const read = useCallback(async (id: string): Promise<boolean> => {
    setLoading(true); setError(null); setChoices(null)
    const response = await fetch(`${BASE}/employees/${encodeURIComponent(id)}/documents`, { cache: "no-store" }).catch(() => null)
    const body = await response?.json().catch(() => null)
    setLoading(false)
    if (!response?.ok || body?.success !== true) { setError(t(documentProblemKey(body?.code))); return false }
    const next = body.data as DocumentChoices
    if (!next.manageable) { setError(t("errors.ownCard")); return false }
    // A contract and a bonus name money: whoever may not see salaries does not write them.
    if (templateKey && !next.templates[templateKey]) { setError(t("errors.payHidden")); return false }
    setChoices(next); setSigner(directorOf(next))
    if (templateKey) setFields({ ...next.templates[templateKey], ...start.fields })
    return true
  }, [directorOf, start.fields, t, templateKey])
  // The person may be known from the start: the card, a single ready order, «Yenidən göndər».
  useEffect(() => {
    if (loaded) { setSigner(directorOf(loaded)); return }
    const known = doc === "leave" ? orders.find(order => order.id === orderId)?.employee.id : !many && who.length === 1 ? who[0] : null
    if (known) { setWho([known]); void read(known).then(ok => { setStep(ok ? (doc === "leave" || templateKey ? "check" : steps[0]) : steps[0]) }) }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the flow opens
  }, [])

  const goTo = (next: Step) => { setError(null); setStep(next) }
  const pickOne = async (id: string) => { setWho([id]); setOpened(new Set()); setProblem(null); if (await read(id)) setStep("check") }
  const pickOrder = async (order: SendOrder) => { setOrderId(order.id); if (person) { setWho([person.id]); setStep("check"); return } setWho([order.employee.id]); if (await read(order.employee.id)) setStep("check") }
  const toggle = (id: string) => setWho(current => current.includes(id) ? current.filter(one => one !== id) : [...current, id])

  const teams = useMemo(() => [...new Set(people.map(one => one.team).filter((name): name is string => Boolean(name)))].sort((a, b) => a.localeCompare(b, "az")), [people])
  const found = useMemo(() => people.filter(one => (!team || one.team === team) && (!query.trim() || fold(one.name).includes(fold(query.trim())))), [people, query, team])
  const pickable = found.filter(one => one.reachable && !one.own), everyone = pickable.length > 0 && pickable.every(one => who.includes(one.id))
  const names = who.length > 2 ? t("people", { count: who.length }) : who.map(id => firstName(nameOf(id))).join(", ")

  const checked = () => {
    if (doc === "pdf" && !file) { setError(t("errors.fileMissing")); return false }
    if (templateKey) {
      // The rules the server reads the fields by: a wrong one is said here, at its field.
      const today = choices?.templates.hire.issuedOn ?? new Date().toISOString().slice(0, 10), result = readTemplateFields(templateKey, fields, today)
      if (!result.ok) { setProblem(readProblem("MTM_ATTENDANCE_DOCUMENT_INVALID", result.problem)); return false }
    }
    return true
  }
  const next = async () => {
    setError(null)
    if (step === "who") {
      if (!who.length) { setError(t("errors.pickPeople")); return }
      if (who.length > EMPLOYEE_BATCH_MAX) { setError(t("errors.tooManyPeople", { max: EMPLOYEE_BATCH_MAX })); return }
      // One person may have somebody of the company sign first: that is read from their card.
      if (who.length === 1) { if (!(await read(who[0]))) return } else { setChoices(null); setSigner("") }
      setStep(steps[steps.indexOf("who") + 1]); return
    }
    if (checked()) setStep("send")
  }

  const refuse = (body: { code?: unknown; problem?: unknown; detail?: { agentIds?: unknown } } | null) => {
    const atField = readProblem(body?.code, body?.problem)
    if (atField) { setProblem(atField); setStep("check"); return }
    if (body?.code === "MTM_ATTENDANCE_DOCUMENT_NO_CONTACT" && Array.isArray(body.detail?.agentIds)) { setUnreached(new Set(body.detail.agentIds as string[])); setStep("who"); setError(t("errors.someUnreachable")); return }
    if (body?.code === "MTM_ATTENDANCE_DOCUMENT_FILE") setStep(steps.includes("check") ? "check" : step)
    setError(t(documentProblemKey(body?.code, body?.problem)))
  }
  const post = async (url: string, input: Record<string, unknown>, upload: File | null) => {
    const form = upload ? new FormData() : null
    if (form && upload) { form.set("file", upload); form.set("input", JSON.stringify(input)) }
    const response = await fetch(url, form ? { method: "POST", body: form } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) })
    return { ok: response.ok, body: await response.json().catch(() => null) }
  }
  const send = async () => {
    if (templateKey && templateNeedsCompanySigner(templateKey) && !signer) { setSigning(true); setError(t("errors.signerRequired")); return }
    setError(null); setProblem(null); setUnreached(new Set()); setBusy(true)
    const how = { expiresInDays: days, ...(message.trim() ? { message: message.trim() } : {}) }, named = doc === "pdf" && title.trim() ? { title: title.trim() } : {}
    try {
      if (single) {
        const { ok, body } = await post(`${BASE}/employees/${encodeURIComponent(single)}/documents`, {
          source: templateKey ? "template" : doc === "leave" ? "leave_order" : "file",
          ...(doc === "leave" ? { leaveOrderId: orderId } : {}), ...(templateKey ? { templateKey, fields } : {}), ...(saved ? { savedTemplateId: saved.id } : {}), ...named, ...(doc === "pdf" && keep ? { saveAsTemplate: true } : {}),
          companySignerId: signerAllowed ? signer || null : null, ...how,
        }, doc === "pdf" ? file : null)
        if (!ok || body?.success !== true) { refuse(body); return }
        const reached = body.data?.delivery && (body.data.delivery.whatsapp === "sent" || body.data.delivery.email === "sent")
        const kept = body.data?.templateSaved === "saved" ? t("templateKept") : body.data?.templateSaved === "NAME_TAKEN" ? t("templateNotKeptName") : body.data?.templateSaved ? t("templateNotKept") : ""
        onSent([reached ? t("sentOk", { name: body.data.firstSigner }) : t("sentNoDelivery", { name: body.data.firstSigner }), kept].filter(Boolean).join(" "))
        return
      }
      let templateId = saved?.id ?? null
      if (doc === "pdf" && keep && file) {
        const form = new FormData(); form.set("file", file); if (title.trim()) form.set("title", title.trim())
        const response = await fetch(`${BASE}/document-templates`, { method: "POST", body: form }), body = await response.json().catch(() => null)
        if (!response.ok) { setStep("check"); setError(t(documentProblemKey(body?.code, body?.problem))); return }
        templateId = body.data.id
        setKeep(false)
      }
      const { ok, body } = await post(`${BASE}/documents/batch`, { agentIds: who, ...(templateId ? { savedTemplateId: templateId } : {}), ...named, ...how }, templateId ? null : file)
      if (!ok || body?.success !== true) { refuse(body); return }
      onSent(body.data.notDelivered ? t("batchSentSome", { total: body.data.total, missed: body.data.notDelivered }) : t("batchSent", { total: body.data.total }))
    } catch { setError(t("errors.failed")) }
    finally { setBusy(false) }
  }

  const order = choices?.leaveOrders.find(one => one.id === orderId) ?? null, orderLine = orders.find(one => one.id === orderId) ?? null
  const company: TemplateCompany = choices?.company ?? { company: "", director: null, directorTitle: null }
  const contract = templateKey === "contract" && choices ? { fields: fields as unknown as ContractFields, parties: choices.contractParties, currency: choices.currency } : null
  const paper = doc === "leave" ? order?.paper ?? null : templateKey && templateKey !== "contract" ? templatePaperText(templateKey, fields as unknown as AnyTemplateFields, company, single ? nameOf(single) : "", choices?.currency) : null
  const savedUrl = saved ? `${BASE}/document-templates/${encodeURIComponent(saved.id)}` : null
  const lookAtTemplate = async () => {
    if (!templateKey || !single || !checked()) return
    const tab = window.open("", "_blank")
    try {
      const response = await fetch(`${BASE}/employees/${encodeURIComponent(single)}/documents/preview`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ source: "template", templateKey, fields, companySignerId: signer || null }) })
      if (!response.ok) { tab?.close(); refuse(await response.json().catch(() => null)); return }
      const url = URL.createObjectURL(await response.blob())
      if (tab) tab.location.href = url; else window.open(url, "_blank")
    } catch { tab?.close(); setError(t("errors.failed")) }
  }
  const removeTemplate = async () => {
    if (!saved || !window.confirm(t("templateRemoveConfirm", { title: saved.title }))) return
    const response = await fetch(savedUrl!, { method: "DELETE" }).catch(() => null)
    if (!response?.ok) { const body = await response?.json().catch(() => null); setError(t(documentProblemKey(body?.code))); return }
    onTemplateRemoved?.()
  }

  const question = (text: string) => <h3 className="mb-4 text-balance text-xl font-bold leading-snug">{text}</h3>
  const cancel = <Button type="button" variant="ghost" className="min-h-12 rounded-full px-4" disabled={busy} data-testid="send-cancel" onClick={onClose}>{t("cancel")}</Button>
  const personCard = (one: SendPerson) => {
    const shut = one.own ? t("ownCardShort") : !one.reachable || unreached.has(one.id) ? t("noContactShort") : null, chosen = who.includes(one.id)
    const inside = <><Face name={one.name} /><span className="min-w-0 flex-1"><span className="block break-words font-semibold leading-snug">{one.name}</span>
      <span className="block break-words text-sm leading-snug text-muted-foreground">{shut ?? [one.position, one.team].filter(Boolean).join(" · ")}</span></span></>
    if (shut) return <div key={one.id} className="flex min-h-16 items-center gap-3 rounded-2xl bg-muted/40 p-2.5" data-testid="send-person" data-person={one.id} data-shut="true"><span className="flex min-w-0 flex-1 items-center gap-3 opacity-70">{inside}</span>
      {one.own ? null : <Link href={`/mtm/attendance/people/${encodeURIComponent(one.id)}?tab=main`} prefetch={false} className="shrink-0 text-sm font-semibold text-orange-700 underline-offset-4 hover:underline dark:text-orange-300">{t("openCard")}</Link>}</div>
    return <button key={one.id} type="button" aria-pressed={chosen} disabled={busy || loading} data-testid="send-person" data-person={one.id} onClick={() => many ? toggle(one.id) : void pickOne(one.id)}
      className={cn("flex min-h-16 items-center gap-3 rounded-2xl border-2 p-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", chosen ? "border-orange-600 bg-card" : "border-transparent bg-muted/60 hover:border-border")}>
      {inside}{many ? <span className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-md border-2 [&_svg]:h-4 [&_svg]:w-4", chosen ? "border-orange-600 text-orange-700 dark:text-orange-300" : "border-border text-transparent")} aria-hidden="true"><Check strokeWidth={3.5} /></span> : null}</button>
  }

  let content: ReactNode
  if (step === "who" && doc === "leave") content = orders.length ? <>{question(t("which"))}
    <div className="grid gap-2 @[36rem]:grid-cols-2">{orders.map(one => <button key={one.id} type="button" data-testid="send-order" disabled={loading} onClick={() => void pickOrder(one)}
      className={cn("flex min-h-16 items-center gap-3 rounded-2xl border-2 p-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", one.id === orderId ? "border-orange-600 bg-card" : "border-transparent bg-muted/60 hover:border-border")}><Face name={one.employee.name} /><span className="min-w-0"><span className="block break-words font-semibold leading-snug">{one.employee.name}</span>
      <span className="block text-sm leading-snug text-muted-foreground">{t("orderLine", { number: one.number, from: when.plain(one.from), to: when.plain(one.to) })}</span></span></button>)}</div>
    <div className="mt-5">{cancel}</div></>
    : <>{question(t("noOrders"))}<p className="mb-5 max-w-prose text-muted-foreground">{t("noOrdersHow")}</p>
      <div className="flex flex-wrap gap-2"><Button asChild className="min-h-12 rounded-full px-6"><Link href="/mtm/attendance/leave" prefetch={false} data-testid="send-open-leave">{t("openLeave")}</Link></Button>{cancel}</div></>
  else if (step === "who") content = <>{question(t(many ? "whoMany" : "whoOne"))}
    <div className="mb-3 flex flex-wrap gap-2"><Input type="search" autoFocus className="min-h-12 flex-[1_1_14rem] rounded-xl text-base" placeholder={t("searchEmployee")} aria-label={t("searchEmployee")} value={query} data-testid="send-search" onChange={event => setQuery(event.target.value)} />
      {teams.length > 1 ? <select className={cn(FIELD, "w-auto flex-[0_1_14rem]")} value={team} aria-label={t("allTeams")} data-testid="send-team" onChange={event => setTeam(event.target.value)}><option value="">{t("allTeams")}</option>{teams.map(name => <option key={name} value={name}>{name}</option>)}</select> : null}</div>
    <div className="grid gap-2 @[36rem]:grid-cols-2" data-testid="send-people">{found.slice(0, PEOPLE_SHOWN).map(personCard)}</div>
    {found.length === 0 ? <p className="py-4 text-muted-foreground">{t("noPeople")}</p> : found.length > PEOPLE_SHOWN ? <p className="mt-3 text-sm text-muted-foreground">{t("morePeople", { count: found.length - PEOPLE_SHOWN })}</p> : null}
    <div className="mt-5 flex flex-wrap gap-2">
      {many ? <><Button type="button" className="min-h-12 rounded-full px-6" disabled={!who.length || loading} data-testid="send-next" onClick={() => void next()}>{who.length ? t("nextWith", { names }) : t("next")}</Button>
        <Button type="button" variant="outline" className="min-h-12 rounded-full px-5" disabled={!pickable.length} data-testid="send-all" onClick={() => setWho(current => everyone ? current.filter(id => !pickable.some(one => one.id === id)) : [...new Set([...current, ...pickable.map(one => one.id)])])}>{everyone ? t("clearAll") : t("chooseAll", { count: pickable.length })}</Button></> : null}{cancel}</div></>
  else if (step === "check") content = <>{question(t(doc === "pdf" ? "whichFile" : templateKey === "trip" ? "askTrip" : templateKey === "acquaintance" ? "askAcquaintance" : templateKey === "bonus" ? "askBonus" : templateKey === "thanks" ? "askThanks" : templateKey === "reprimand" ? "askReprimand" : "allRight"))}
    {doc === "leave" && orderLine ? <><dl className="divide-y">{[[t("facts.who"), orderLine.employee.name], [t("facts.leave"), t("leaveOrderDetail", { from: when.plain(orderLine.from), to: when.full(orderLine.to), days: orderLine.days })], [t("templateFields.number"), orderLine.number]].map(([name, value]) =>
      <div key={name} className="flex flex-wrap gap-x-3 py-3"><dt className="w-40 text-sm leading-6 text-muted-foreground max-sm:w-full">{name}</dt><dd className="m-0 min-w-0 flex-1 break-words font-semibold">{value}</dd></div>)}</dl>
      <p className="mt-2 text-sm text-muted-foreground">{t("orderWrong")} <Link href="/mtm/attendance/leave" prefetch={false} className="font-semibold text-orange-700 underline-offset-4 hover:underline dark:text-orange-300">{t("openLeave")}</Link></p></> : null}
    {templateKey ? <TemplateCheck templateKey={templateKey} values={fields} currency={choices?.currency ?? "AZN"} problem={problem} disabled={busy} opened={opened} onOpen={name => { setOpened(current => new Set([...current, name])); window.setTimeout(() => document.getElementById(`template-${name}`)?.focus(), 0) }}
      onChange={(name, value) => { setFields(current => ({ ...current, [name]: value, ...(templateKey === "trip" && name !== "allowance" ? { allowance: tripChanged(current.allowance, name) } : {}) })); if (problem?.field === name || (name === "allowance" && problem?.field.startsWith("allowance"))) setProblem(null) }} /> : null}
    {doc === "pdf" ? <div className="space-y-4"><div className="rounded-2xl border-2 border-dashed border-border p-4" onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); const dropped = event.dataTransfer.files?.[0]; if (dropped) { setFile(dropped); setError(null) } }}>
        <div className="flex flex-wrap items-center gap-3"><Picture name="pdf" /><FilePick accept="application/pdf,.pdf" file={file} disabled={busy} testId="send-file" onPick={picked => { setFile(picked); setError(null) }} /></div><p className="mt-2 text-sm text-muted-foreground">{t("dropFile")}</p></div>
      <label className="block space-y-1.5"><span className="block text-sm font-semibold">{t("docTitle")}</span><Input className="min-h-12 rounded-xl text-base" maxLength={EMPLOYEE_DOCUMENT_TITLE_MAX} value={title} disabled={busy} onChange={event => setTitle(event.target.value)} data-testid="send-title" /></label>
      <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="h-5 w-5 accent-orange-600" checked={keep} disabled={busy} onChange={event => setKeep(event.target.checked)} data-testid="send-keep-template" />{t("keepAsTemplate")}</label></div> : null}
    <div className="mt-5 flex flex-wrap gap-2"><Button type="button" className="min-h-12 rounded-full px-6" disabled={loading || (doc !== "pdf" && !choices)} data-testid="send-next" onClick={() => void next()}>{t(doc === "leave" || templateKey === "hire" || templateKey === "contract" ? "yesNext" : "next")}</Button>{cancel}</div></>
  else content = <>{question(t(who.length > 1 ? "eachCopyQuestion" : signerAllowed && signer ? "companyFirst" : "whoSigns"))}
    <ol className="m-0 list-none space-y-3 p-0" data-testid="send-signers">
      {signerAllowed && signer ? <li className="flex items-center gap-3"><Face name={choices?.companySigners.find(one => one.id === signer)?.name ?? ""} /><span className="min-w-0 flex-1"><span className="block break-words font-semibold">{choices?.companySigners.find(one => one.id === signer)?.name}</span><span className="block text-sm text-muted-foreground">{t("onBehalf")}</span></span>
        <Button type="button" variant="ghost" size="sm" className="text-sm min-h-10 rounded-full" disabled={busy} data-testid="send-signer-remove" onClick={() => { setSigner(""); setSigning(false) }}>{t("takeOut")}</Button></li> : null}
      {signerAllowed && !signer ? <li>{signing || (templateKey && templateNeedsCompanySigner(templateKey)) ? <label className="block space-y-1.5"><span className="block text-sm font-semibold">{t("companySigner")}</span><select className={FIELD} value="" disabled={busy} data-testid="send-company-signer" onChange={event => { setSigner(event.target.value); setSigning(false) }}><option value="">—</option>{(choices?.companySigners ?? []).map(one => <option key={one.id} value={one.id}>{one.name}</option>)}</select></label>
        : <Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={busy} data-testid="send-signer-add" onClick={() => setSigning(true)}>{t("addSigner")}</Button>}</li> : null}
      {who.slice(0, 6).map(id => <li key={id} className="flex items-center gap-3"><Face name={nameOf(id)} /><span className="min-w-0 flex-1"><span className="block break-words font-semibold">{nameOf(id)}</span><span className="block break-words text-sm text-muted-foreground">{byId.get(id)?.position ?? t("employeeSigner")}</span></span></li>)}
      {who.length > 6 ? <li className="text-sm font-semibold text-muted-foreground">{t("andMore", { count: who.length - 6 })}</li> : null}
    </ol>
    <div className="mt-5 flex items-center gap-3 rounded-2xl bg-muted/60 p-3"><Picture name="whatsapp" className="h-11 w-11" /><p className="min-w-0 flex-1 text-sm leading-relaxed" data-testid="send-how">{t(single && choices && !choices.reachable.phone ? "emailOnly" : who.length > 1 ? "howMany" : "howOne")} {t("linkLives", { days: t("days", { count: days }) })}</p></div>
    {more ? <div className="mt-4"><LinkAndMessage days={days} message={message} disabled={busy} onDays={setDays} onMessage={setMessage} /></div> : <Button type="button" variant="ghost" size="sm" className="text-sm mt-2 min-h-10 rounded-full text-orange-700 dark:text-orange-300" data-testid="send-more" onClick={() => setMore(true)}>{t("moreOptions")}</Button>}
    <div className="mt-5 flex flex-wrap gap-2"><Button type="button" className="min-h-12 rounded-full px-6" disabled={busy || loading} data-testid="send-submit" onClick={() => void send()}><Send className="mr-2 h-4 w-4" aria-hidden="true" />{busy ? t("sending") : t("sendTo", { names })}</Button>{cancel}</div></>

  const at = steps.indexOf(step)
  return <section className="@container rounded-3xl border bg-card p-4 sm:p-6" aria-label={heading} data-testid="document-send">
    <div className="grid gap-7 @[52rem]:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
      <div className="@container min-w-0">
        <div className="mb-5 flex flex-wrap items-center gap-3.5"><Picture name={pictureOf(doc)} /><h2 className="min-w-0 flex-1 break-words text-xl font-bold leading-snug">{heading}</h2>
          {saved ? <span className="flex gap-1"><Button asChild variant="ghost" size="sm" className="text-sm min-h-10 rounded-full"><a href={savedUrl!} target="_blank" rel="noreferrer" data-testid="template-open"><FileText className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("preview")}</a></Button>
            {onTemplateRemoved ? <Button type="button" variant="ghost" size="sm" className="text-sm min-h-10 rounded-full text-destructive" data-testid="template-remove" onClick={() => void removeTemplate()}><Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("templateRemove")}</Button> : null}</span> : null}</div>
        {doc === "leave" && !orders.length ? null : <ol className="mb-6 flex list-none gap-2 p-0" data-testid="send-steps">{steps.map((one, index) => <li key={one} className="min-w-0 flex-1"><button type="button" disabled={index >= at || busy} aria-current={index === at ? "step" : undefined} data-testid={`send-step-${one}`} onClick={() => goTo(one)}
          className={cn("flex min-h-11 w-full items-center justify-center gap-1.5 border-b-[3px] px-1 text-[15px] font-semibold", index === at ? "border-orange-600 text-foreground" : index < at ? "border-emerald-600 text-emerald-700 hover:text-foreground dark:text-emerald-400" : "border-border text-muted-foreground")}>
          {index < at ? <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" /> : null}{t(`steps.${one === "who" && doc === "leave" ? "which" : one}`)}</button></li>)}</ol>}
        {content}
        {loading ? <p className="mt-3 text-sm text-muted-foreground" role="status">{t("loading")}</p> : null}
        {error ? <div className="mt-4"><Notice tone="error" testId="send-error">{error}</Notice></div> : null}
      </div>
      {(doc === "leave" && !paper) || (templateKey === "contract" && !contract) ? null : <div className="min-w-0">
        {contract ? <ContractSheet {...contract} name={single ? nameOf(single) : ""} agentId={single} caption={t("contractCaption")} /> : paper ? <PaperSheet text={paper} signers={{ company: signerAllowed && signer ? 1 : 0, employee: signerAllowed && signer ? 2 : 1 }} caption={t("paperCaption")} /> : <PdfSheet file={file} url={savedUrl} caption={t("fileCaption")} />}
        {templateKey === "contract" ? <p className="mt-2 text-xs text-muted-foreground">{t("contractEmas")}</p> : null}
        {templateKey ? <div className="mt-1 flex flex-wrap items-center justify-center gap-x-3 text-center"><Button type="button" variant="ghost" size="sm" className="text-sm min-h-10 rounded-full" disabled={busy || !choices} data-testid="template-preview" onClick={() => void lookAtTemplate()}><FileText className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("preview")}</Button>
          <span className="text-xs text-muted-foreground">{t("templateSample")}</span></div> : null}
      </div>}
    </div>
  </section>
}

/** «Şablon əlavə et»: a PDF the company sends often, kept to be a tile of the wall. */
export function DocumentTemplateAdd({ onAdded, onClose }: { onAdded: () => void; onClose: () => void }) {
  const t = useTranslations("personnelDocuments")
  const [file, setFile] = useState<File | null>(null), [title, setTitle] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null)
  const add = async () => {
    setError(null)
    if (!file) { setError(t("errors.fileMissing")); return }
    setBusy(true)
    try {
      const form = new FormData(); form.set("file", file); if (title.trim()) form.set("title", title.trim())
      const response = await fetch(`${BASE}/document-templates`, { method: "POST", body: form }), body = await response.json().catch(() => null)
      if (!response.ok) { setError(t(documentProblemKey(body?.code, body?.problem))); return }
      onAdded()
    } catch { setError(t("errors.failed")) }
    finally { setBusy(false) }
  }
  return <section className="space-y-4 rounded-3xl border bg-card p-4 sm:p-6" aria-label={t("templateAdd")} data-testid="template-add-form">
    <div className="flex items-center gap-3.5"><Picture name="template" /><div><h2 className="text-xl font-bold leading-snug">{t("templateAdd")}</h2><p className="text-sm text-muted-foreground">{t("templateAddHow")}</p></div></div>
    <div className="rounded-2xl border-2 border-dashed border-border p-4"><FilePick accept="application/pdf,.pdf" file={file} disabled={busy} testId="template-file" onPick={setFile} /></div>
    <label className="block max-w-xl space-y-1.5"><span className="block text-sm font-semibold">{t("templateName")}</span><Input className="min-h-12 rounded-xl text-base" maxLength={EMPLOYEE_DOCUMENT_TITLE_MAX} placeholder={t("templateNamePlaceholder")} value={title} disabled={busy} onChange={event => setTitle(event.target.value)} data-testid="template-name" /></label>
    {error ? <Notice tone="error" testId="template-error">{error}</Notice> : null}
    <div className="flex flex-wrap gap-2"><Button type="button" className="min-h-12 rounded-full px-6" disabled={busy} data-testid="template-add" onClick={() => void add()}>{t(busy ? "adding" : "templateKeep")}</Button><Button type="button" variant="ghost" className="min-h-12 rounded-full px-4" disabled={busy} onClick={onClose}>{t("cancel")}</Button></div>
  </section>
}
