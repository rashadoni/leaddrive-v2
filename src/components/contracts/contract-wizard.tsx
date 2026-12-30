"use client"

/**
 * «Yeni müqavilə» as a wizard (owner 2026-11-25, mock «Мастер договора по ВÖEN»):
 *   1. Şablon   — one of the organization's templates, a ready-made one
 *                 (owner 2026-11-30, src/lib/clm/starter-templates.ts), or a
 *                 blank contract;
 *   2. Tərəflər — our side from «Settings → Invoices»; the other side by VÖEN
 *                 from the tax registry, its bank from the company card — or a
 *                 private person by FİN (owner 2026-12-02, wizard-person.tsx);
 *   3. Şərtlər  — the contract's number, date, end date and amount (the same
 *                 day: the wizard used to ask none of them), then only what
 *                 neither the CRM nor the registry knows;
 *   4. Yoxlama  — the document as it will be, then a draft or approval.
 *
 * The server builds the text (POST /api/v1/contracts/wizard): the preview is
 * the same code as the contract, so what step 4 shows is what is saved.
 *
 * The same steps edit a contract (`contractId`, owner 2026-12-09, src/lib/clm/contract-wizard-edit.ts): opened with
 * everything it has, step 1 also offers «Hazırkı mətn» — the text kept as it is — and step 4 says what a save changes.
 * What a step lacks is said at its field, not in a line under the form (field-problem.tsx).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { AlertTriangle, ArrowDown, ArrowLeft, ArrowRight, Building2, FileText, Loader2, ShieldCheck, Upload, UserRound } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Hint } from "@/components/hint"
import { HelpButton } from "@/components/help/help-button"
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { OurRequisitesForm } from "@/components/contracts/our-requisites-form"
import { RequisitesFromFileSheet } from "@/components/contracts/requisites-from-file"
import { TaxCheckPanel, type TaxCheckState } from "@/components/contracts/tax-check-panel"
import type { StoredTaxCheck } from "@/lib/clm/counterparty-check-store"
import { checkRows, questionsOf, samePerson } from "@/lib/clm/counterparty-check"
import type { ReadField, ReadValues } from "@/lib/clm/requisites-read"
import { BANK_FIELDS, type BankField } from "@/lib/companies/bank-requisites"
import { isStandardField, isTermField } from "@/lib/clm/standard-fields"
import { cn } from "@/lib/utils"
import { PersonCounterparty, emptyPersonForm, finProblem, personFormFrom, personPayload, type PersonCard, type PersonForm } from "@/components/contracts/wizard-person"
import {
  AUTO_RENEW_DEFAULT_MONTHS,
  AUTO_RENEW_DEFAULT_NOTICE_DAYS,
  AUTO_RENEW_MONTH_CHOICES,
  AUTO_RENEW_NOTICE_CHOICES,
  termMonths,
} from "@/lib/clm/contract-auto-renewal"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import {
  ContractPartsForm,
  emptyPartsDraft,
  partsDraftOf,
  partsInputOf,
  partsProblemTarget,
  partsProblemText,
  useContractParts,
  type PartsDraft,
} from "@/components/contracts/contract-parts-form"
import { FieldProblem, PROBLEM_FIELD, jumpToProblem } from "@/components/contracts/field-problem"
import type { ContractPartsInput } from "@/lib/clm/contract-parts"
import type { EditChange } from "@/lib/clm/contract-wizard-edit"
import { defaultBillingDay } from "@/lib/clm/contract-parts"
import type { StageTrigger } from "@/lib/clm/payment-schedule"

type Bank = Record<BankField, string>
interface Party { name: string; voen: string | null; address: string | null; director: string | null }
interface OurBank { id: string; label: string }
interface TemplateCard {
  id: string
  name: string
  description: string | null
  clauseCount: number
  ownFieldCount: number
  defaultDurationMonths?: number | null
  termFields?: string[]
  autoRenewClause?: boolean
  /** The organization's own wording of a ready-made template: stands in that template's place, `order`. */
  ready?: { key: string; order: number; description: string } | null
}
/** A ready-made template every organization has; its text is in `textLang`. */
interface StarterCard { key: string; name: string; description: string; textLang: string; clauseCount: number; ownFieldCount: number; defaultDurationMonths: number | null; termFields: string[]; autoRenewClause?: boolean; forPeople?: boolean; order?: number }
interface DealCompany extends Party { id: string; externalSource: string | null; bank: Record<BankField, string | null> }
interface Context {
  our: Party
  ourBanks: OurBank[]
  /** «Bizim rekvizitlər» may be saved by this person (settings write): the wizard offers «Doldur», else names who can. */
  ourEditable?: boolean
  templates: TemplateCard[]
  starters?: StarterCard[]
  /** The number the wizard offers; a person may type their own. */
  suggestedNumber?: string
  defaultCurrency?: string
  /** The organization's VAT, a fraction: a contract in two parts starts from it. */
  vatRate?: number
  /** The server's day, `YYYY-MM-DD`. */
  today?: string
  deal: { id: string; name: string; valueAmount: number | null; currency: string | null; company: DealCompany | null } | null
  /** The company the wizard was opened for (`?company=`), without a deal. */
  company?: DealCompany | null
  /** The private person it was opened for (`?contact=`, or a deal's contact when the deal has no company). */
  person?: PersonCard | null
  /** What another module asked a contract for (`?request=`, src/lib/clm/contract-requests.ts). */
  request?: { id: string; sourceNumber: string; side: "sell" | "buy"; title: string; amount: number | null; currency: string; draft: { starter: string | null; typed: Record<string, string | number | boolean>; parts: ContractPartsInput | null; months: number | null; notes: string | null } } | null
  /** The contract being edited (`?contract=`), with everything it already has. */
  edit?: EditContext | null
}
/** What the edit of a contract starts from (GET /api/v1/contracts/wizard?contract=, contract-wizard-edit.ts). */
interface EditContext {
  id: string
  number: string
  title: string
  notes: string | null
  status: string
  refusal: null | "SIGNED_USE_AMENDMENT" | "CONTRACT_NOT_EDITABLE"
  returnsToDraft: boolean
  updatedAt: string
  date: string | null
  endDate: string | null
  amount: number | null
  currency: string
  autoRenew: { months: number; noticeDays: number } | null
  source: { kind: "template"; id: string } | { kind: "starter"; key: string } | { kind: "keep" }
  /** The template's answers were kept: a contract made before has them asked again. */
  answersKnown: boolean
  typed: Record<string, string | number | boolean>
  ourBank: string | null
  counterparty: { voen: string | null; name: string; address: string | null; director: string | null; bank: Partial<Record<BankField, string | null>> } | null
  parts: { input: ContractPartsInput; locked: null | "SIGNING" | "INVOICED" } | null
  handEdited: boolean
}
/** What a save of the edit changes, as the server counted it. */
interface PreviewEdit {
  changes: EditChange[]
  textChanged: boolean
  handEdited: boolean
  returnsToDraft: boolean
  partsLocked: null | "SIGNING" | "INVOICED"
}
/** A template variable as the template editor stores it — `label` is what people read, when the author gave one. */
interface AskedVariable { name: string; type: "string" | "number" | "date" | "boolean"; required: boolean; default?: string | number | boolean; label?: string; placeholder?: string }
/** The contract's own terms as the server resolved them for this preview. */
/** A contract in two parts as the server counted it (src/lib/clm/contract-parts.ts). */
interface PreviewParts {
  oneTime: { totalAmount: number; discountPct: number }
  monthly: { totalAmount: number; discountPct: number }
  invoices: { count: number; open: boolean; first: string | null; last: string | null }
  shares: number[]
  problem: { code: string; section?: "one_time" | "monthly"; line?: number } | null
}
interface PreviewTerms { number: string; numberTaken: boolean; date: string; endDate: string | null; amount: number | null; currency: string; autoRenew?: { months: number; noticeDays: number } | null; parts?: PreviewParts | null }
interface Preview {
  renderedBody: string
  missing: string[]
  asked: AskedVariable[]
  standard: string[]
  company: { action: "update" | "create"; id: string | null; name: string; fields: string[] } | null
  /** A private person's contact card: made, given what it lacked, or left as it is. */
  contact?: { action: "update" | "create"; id: string | null; name: string; fields: string[] } | null
  /** `TEMPLATE_NAMES_COMPANY_SIGNER` — an own template written for a company, used for a person. */
  warnings?: string[]
  terms?: PreviewTerms
  edit?: PreviewEdit
}
interface RegistryCard { name: string; legalForm: string | null; legalAddress: string | null; director: string | null; active: boolean | null; vatPayer: boolean | null }

const BLANK_TEMPLATE = "blank"
/** «Hazırkı mətn» — an edited contract keeps its text as it is (contract-wizard-edit.ts). */
const KEEP_TEXT = "keep"
/** What the parts hook counts while the contract is one amount: nothing. */
const NO_PARTS: PartsDraft = emptyPartsDraft(0, "")
const STARTER_PREFIX = "starter:"
const CURRENCIES = ["AZN", "USD", "EUR"]

/** `2026-11-30` → `30.11.2026`, as the contract's text writes a date. */
const dayText = (day: string) => day.split("-").reverse().join(".")

/** The last day of a term of `months` counted from `start` (`YYYY-MM-DD`), as the server counts it. */
function endOfTerm(start: string, months: number | null | undefined): string {
  if (!months || months <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(start)) return ""
  const end = new Date(`${start}T00:00:00.000Z`)
  if (!Number.isFinite(end.getTime())) return ""
  end.setUTCMonth(end.getUTCMonth() + months)
  end.setUTCDate(end.getUTCDate() - 1)
  return end.toISOString().slice(0, 10)
}

/** `48000` → `48 000,00`, as the contract's text writes a sum. */
function amountText(amount: number): string {
  const [whole, cents] = amount.toFixed(2).split(".")
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ")},${cents}`
}

const emptyBank = (): Bank => Object.fromEntries(BANK_FIELDS.map((f) => [f, ""])) as Bank
const bankFrom = (source: Partial<Record<BankField, string | null>> | null | undefined): Bank =>
  Object.fromEntries(BANK_FIELDS.map((f) => [f, source?.[f] ?? ""])) as Bank
const hasBank = (bank: Bank) => Boolean(bank.bankAccount.trim())

/** `delivery_term` → «Delivery term»: a variable as people read it. */
function fieldLabel(name: string): string {
  const words = name.replace(/_/g, " ").trim()
  return words.charAt(0).toLocaleUpperCase() + words.slice(1)
}

/** The second party's fields the client's requisites file can fill (owner 2026-12-04). */
const WIZARD_FILE_FIELDS: readonly ReadField[] = ["name", "voen", "address", "director", ...BANK_FIELDS]

/** «из файла» next to a field the client's file filled. */
function FromFileTag({ text }: { text: string }) {
  return <span className="rounded bg-primary/10 px-1.5 text-[11px] font-semibold text-primary">{text}</span>
}

export function ContractWizard({
  dealId,
  companyId: forCompany = null,
  contactId: forContact = null,
  templateId: forTemplate = null,
  requestId = null,
  contractId = null,
}: {
  dealId: string | null
  companyId?: string | null
  contactId?: string | null
  /** `?template=<id>` — «Новый договор по шаблону» right after the template is saved: it is chosen already. */
  templateId?: string | null
  /** `?request=<id>` — another module asked for this contract: its goods, sum and other side stand already. */
  requestId?: string | null
  /** The contract being edited: the same steps, opened with what it has (contract-wizard-edit.ts). */
  contractId?: string | null
}) {
  const t = useTranslations("contractWizard")
  const tp = useTranslations("contractParts")
  const tb = useTranslations("companyBank")
  const tr = useTranslations("ourRequisites")
  const tc = useTranslations("common")
  const tx = useTranslations("taxCheck")
  const ts = useTranslations("contractTemplates") as unknown as ((key: string) => string) & { has: (key: string) => boolean }
  const locale = useLocale()
  const router = useRouter()
  const [ourOpen, setOurOpen] = useState(false)
  const lang = locale === "ru" || locale === "en" ? locale : "az"
  // Anything the person typed or chose in a field here: «← К договорам» and the menu ask before it is lost
  // (audit 2026-12-05). What the screen filled in by itself (a deal's company) is not theirs to lose.
  const typedSomething = useRef(false)
  const leaveGuard = useLeaveGuard(() => typedSomething.current)

  const [step, setStep] = useState(1)
  const [ctx, setCtx] = useState<Context | null>(null)
  const [loadError, setLoadError] = useState<null | "right" | "load" | "gone">(null)
  // The contract being edited, as it was when the steps opened; its name and notes are changed here too.
  const [edit, setEdit] = useState<EditContext | null>(null)
  const [title, setTitle] = useState("")
  const [notes, setNotes] = useState("")
  // The steps the person tried to leave: only then do their fields say what they lack (owner 2026-12-09).
  const [tried, setTried] = useState<ReadonlySet<number>>(new Set())
  // A problem to bring into view once its step is on the screen.
  const [jump, setJump] = useState<string | null>(null)

  const [templateId, setTemplateId] = useState<string>(BLANK_TEMPLATE)
  const [ourBank, setOurBank] = useState<string>("")
  // The other side: a company by VÖEN, or a private person by FİN (owner 2026-12-02).
  const [kind, setKind] = useState<"company" | "person">("company")
  const [person, setPerson] = useState<PersonForm>(emptyPersonForm)
  const [companyId, setCompanyId] = useState<string | null>(null)
  const [companyHadBank, setCompanyHadBank] = useState(false)
  const [voen, setVoen] = useState("")
  const [name, setName] = useState("")
  const [address, setAddress] = useState("")
  const [director, setDirector] = useState("")
  const [bank, setBank] = useState<Bank>(emptyBank())
  const [saveBank, setSaveBank] = useState(true)
  // «Реквизиты из файла» (owner 2026-12-04): the client's file laid over these fields; ticked ones are filled in.
  const [fileOpen, setFileOpen] = useState(false)
  const [fromFile, setFromFile] = useState<ReadonlySet<ReadField>>(new Set())
  const [typed, setTyped] = useState<Record<string, string | number | boolean>>({})
  // The contract's own terms (step 3). The number goes to the server only when a
  // person typed one: an untouched offer is picked again there, still free.
  const [number, setNumber] = useState("")
  const [numberTouched, setNumberTouched] = useState(false)
  const [date, setDate] = useState("")
  const [endDate, setEndDate] = useState("")
  const [endTouched, setEndTouched] = useState(false)
  const [amount, setAmount] = useState("")
  const [currency, setCurrency] = useState("")
  // A contract in two parts — once and every month (owner 2026-12-08): the amount is counted from them.
  const [payMode, setPayMode] = useState<"single" | "parts">("single")
  const [parts, setParts] = useState<PartsDraft | null>(null)
  // «The contract renews by itself» (owner 2026-12-01): off unless ticked; the
  // months follow the contract's own term until a person picks another.
  const [autoRenew, setAutoRenew] = useState(false)
  const [autoMonths, setAutoMonths] = useState<number | null>(null)
  const [autoNotice, setAutoNotice] = useState<number>(AUTO_RENEW_DEFAULT_NOTICE_DAYS)

  const [lookup, setLookup] = useState<{ state: "idle" | "busy" | "found" | "error"; card?: RegistryCard; message?: string; duplicate?: { id: string; name: string } | null }>({ state: "idle" })
  // «Заполнить и проверить» (2026-12-04): the tax registry's answer about the other side, beside the fields.
  const [taxCheck, setTaxCheck] = useState<TaxCheckState>({ state: "idle" })
  const [preview, setPreview] = useState<Preview | null>(null)
  const [previewBusy, setPreviewBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState<null | "draft" | "approve">(null)

  /** Our side read again after «Bizim rekvizitlər» was saved over the wizard: nothing typed here is touched. */
  const reloadOurSide = useCallback(() => {
    const query = new URLSearchParams({
      ...(contractId ? { contract: contractId } : {}),
      ...(dealId ? { deal: dealId } : {}),
      ...(forCompany ? { company: forCompany } : {}),
      ...(forContact ? { contact: forContact } : {}),
      ...(requestId ? { request: requestId } : {}),
      lang,
    })
    fetch(`/api/v1/contracts/wizard?${query.toString()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        const data = json?.success ? (json.data as Context) : null
        if (!data) return
        setCtx((prev) => (prev ? { ...prev, our: data.our, ourBanks: data.ourBanks } : prev))
        setOurBank((prev) => (prev && data.ourBanks.some((b) => b.id === prev) ? prev : data.ourBanks[0]?.id ?? ""))
      })
      .catch(() => {})
  }, [contractId, dealId, forCompany, forContact, requestId, lang])

  /**
   * The steps opened with the contract being edited: its template (or its text kept), its other side as the text
   * names it, its number, days, money and clause, Əlavə №1's two parts, the template's answers kept with it.
   */
  const openWith = (data: Context, editing: EditContext) => {
    setEdit(editing)
    setTitle(editing.title)
    setNotes(editing.notes ?? "")
    const source = editing.source
    setTemplateId(
      source.kind === "template" && data.templates.some((x) => x.id === source.id)
        ? source.id
        : source.kind === "starter" && data.starters?.some((x) => x.key === source.key)
          ? `${STARTER_PREFIX}${source.key}`
          : KEEP_TEXT,
    )
    setOurBank(editing.answersKnown ? (editing.ourBank && data.ourBanks.some((b) => b.id === editing.ourBank) ? editing.ourBank : "") : (data.ourBanks[0]?.id ?? ""))
    setTyped(editing.typed)
    setNumber(editing.number)
    // the contract's own number is sent as it is: the server does not count it as taken by itself
    setNumberTouched(true)
    setDate(editing.date ?? data.today ?? new Date().toISOString().slice(0, 10))
    setEndDate(editing.endDate ?? "")
    setEndTouched(true)
    setAmount(editing.amount === null ? "" : String(editing.amount))
    setCurrency(editing.currency)
    if (editing.autoRenew) {
      setAutoRenew(true)
      setAutoMonths(editing.autoRenew.months)
      setAutoNotice(editing.autoRenew.noticeDays)
    }
    if (editing.parts) {
      setPayMode("parts")
      setParts(partsDraftOf(editing.parts.input))
    }
    if (data.company) {
      setCompanyId(data.company.id)
      // the other company as the contract's text names it — the registry's name may not be the card's
      const named = editing.counterparty
      setVoen(named?.voen ?? data.company.voen ?? "")
      setName(named?.name ?? data.company.name)
      setAddress(named?.address ?? data.company.address ?? "")
      setDirector(named?.director ?? data.company.director ?? "")
      const cardBank = bankFrom(data.company.bank)
      const textBank = named ? bankFrom(named.bank) : cardBank
      setBank(hasBank(textBank) ? textBank : cardBank)
      setCompanyHadBank(hasBank(cardBank))
    } else if (data.person) {
      setKind("person")
      setPerson(personFormFrom(data.person))
    }
  }

  // ── What the wizard starts from ────────────────────────────────────────
  useEffect(() => {
    let cancelled = false
    const query = new URLSearchParams({
      ...(contractId ? { contract: contractId } : {}),
      ...(dealId ? { deal: dealId } : {}),
      ...(forCompany ? { company: forCompany } : {}),
      ...(forContact ? { contact: forContact } : {}),
      ...(requestId ? { request: requestId } : {}),
      lang,
    })
    fetch(`/api/v1/contracts/wizard?${query.toString()}`)
      .then(async (r) => ({ ok: r.ok, status: r.status, json: await r.json().catch(() => null) }))
      .then(({ ok, status, json }) => {
        if (cancelled) return
        if (!ok || !json?.success) {
          setLoadError(status === 403 ? "right" : status === 404 ? "gone" : "load")
          return
        }
        const data = json.data as Context
        setCtx(data)
        if (data.edit) {
          openWith(data, data.edit)
          return
        }
        // The organization's own template first; a new organization starts from a ready-made one.
        const named = forTemplate && data.templates.some((x) => x.id === forTemplate) ? forTemplate : null
        setTemplateId(named ?? data.templates[0]?.id ?? (data.starters?.[0] ? `${STARTER_PREFIX}${data.starters[0].key}` : BLANK_TEMPLATE))
        setOurBank(data.ourBanks[0]?.id ?? "")
        setNumber(data.suggestedNumber ?? "")
        setDate(data.today ?? new Date().toISOString().slice(0, 10))
        setCurrency(data.request?.currency ?? data.deal?.currency ?? data.defaultCurrency ?? "AZN")
        if (data.request) {
          const { draft, amount: asked } = data.request, own = data.starters?.some((x) => x.key === draft.starter) ? `${STARTER_PREFIX}${draft.starter}` : data.templates.find((x) => x.ready?.key === draft.starter)?.id
          if (own) setTemplateId(own)
          setTyped(draft.typed)
          if (draft.parts) { setPayMode("parts"); setParts(partsDraftOf(draft.parts)) } else if (asked !== null) setAmount(String(asked))
          if (draft.months) { setEndDate(endOfTerm(data.today ?? new Date().toISOString().slice(0, 10), draft.months)); setEndTouched(true) }
        }
        if (data.deal?.valueAmount !== null && data.deal?.valueAmount !== undefined) setAmount(String(data.deal.valueAmount))
        const company = data.deal?.company ?? data.company ?? null
        if (company) {
          setCompanyId(company.id)
          setVoen(company.voen ?? "")
          setName(company.name)
          setAddress(company.address ?? "")
          setDirector(company.director ?? "")
          const cardBank = bankFrom(company.bank)
          setBank(cardBank)
          setCompanyHadBank(hasBank(cardBank))
        } else if (data.person) {
          // Opened from a person's card, or from a deal with a person and no company: «Физлицо», that person.
          setKind("person")
          setPerson(personFormFrom(data.person))
        }
      })
      .catch(() => !cancelled && setLoadError("load"))
    return () => {
      cancelled = true
    }
    // Loaded once for a deal and a language. Not on `t`: a new translator must not
    // load the start again and put the number, the dates and the template back.
  }, [contractId, dealId, forCompany, forContact, forTemplate, requestId, lang])

  // ── What was picked on step 1 ──────────────────────────────────────────
  const starterKey = templateId.startsWith(STARTER_PREFIX) ? templateId.slice(STARTER_PREFIX.length) : null
  // No template is filled: a blank contract is written in the editor, a kept text stays as it is.
  const noTemplate = templateId === BLANK_TEMPLATE || templateId === KEEP_TEXT
  const picked = useMemo(() => {
    if (!ctx || templateId === BLANK_TEMPLATE || templateId === KEEP_TEXT) return { durationMonths: null as number | null, termFields: [] as string[], autoRenewClause: false }
    const card = starterKey ? ctx.starters?.find((x) => x.key === starterKey) : ctx.templates.find((x) => x.id === templateId)
    return { durationMonths: card?.defaultDurationMonths ?? null, termFields: card?.termFields ?? [], autoRenewClause: card?.autoRenewClause === true }
  }, [ctx, templateId, starterKey])
  // «For the same term»: the contract's own length in whole months, else a year.
  const ownTermMonths = termMonths(date || null, endDate || null)
  const renewMonths = autoMonths ?? ownTermMonths ?? AUTO_RENEW_DEFAULT_MONTHS
  const renewsByItself = autoRenew && Boolean(endDate)

  // The end date follows the template's usual term until a person sets their own.
  useEffect(() => {
    if (!endTouched) setEndDate(endOfTerm(date, picked.durationMonths))
  }, [date, picked.durationMonths, endTouched])

  // A check speaks of the VÖEN it was made for: once the field says another, the panel waits for a new press.
  const voenDigits = voen.replace(/\D/g, "")
  const shownTaxCheck: TaxCheckState = taxCheck.state === "done" && taxCheck.check.voen !== voenDigits ? { state: "idle" } : taxCheck
  const checkedDirector = shownTaxCheck.state === "done" ? shownTaxCheck.check.facts.card.director : null
  const checkQuestions = shownTaxCheck.state === "done" ? questionsOf(checkRows(shownTaxCheck.check.facts, director)) : 0
  /** On a phone the answer stands under the bank fields: a line under the button says it and leads there. */
  const toTaxCheck = () => document.getElementById("wizard-tax-check")?.scrollIntoView?.({ behavior: "smooth", block: "start" })

  // ── VÖEN → registry, and the company card if the CRM has one ───────────
  const takeFromFile = (values: ReadValues) => {
    if (values.name !== undefined) setName(values.name)
    if (values.voen !== undefined) setVoen(values.voen)
    if (values.address !== undefined) setAddress(values.address)
    if (values.director !== undefined) setDirector(values.director)
    setBank((b) => {
      const next = { ...b }
      for (const field of BANK_FIELDS) if (values[field] !== undefined) next[field] = values[field] as string
      return next
    })
    setFromFile((seen) => new Set([...seen, ...(Object.keys(values) as ReadField[])]))
  }

  /**
   * «Заполнить и проверить»: fill the other side from the registry and check it. «Проверить снова» (`fill` false)
   * only asks again: what the person changed in the fields since — a signer by power of attorney — stays.
   */
  const lookUp = useCallback(async (fill: boolean = true) => {
    const digits = voen.replace(/\D/g, "")
    if (digits.length !== 10) {
      setLookup({ state: "error", message: t("errVoen") })
      setTaxCheck({ state: "idle" })
      return
    }
    setLookup({ state: "busy" })
    setTaxCheck({ state: "busy" })
    // The contracts module's own lookup and check (not the CRM's): an organization with Contracts alone fills by VÖEN too.
    const res = await fetch("/api/v1/contracts/wizard/registry-check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voen: digits }),
    }).catch(() => null)
    const json = res ? await res.json().catch(() => null) : null
    // The answer stands beside the fields on a computer and under them on a phone: there it is brought into view.
    requestAnimationFrame(() => {
      const panel = document.getElementById("wizard-tax-check")
      if (!panel || typeof panel.scrollIntoView !== "function" || panel.getBoundingClientRect().top < window.innerHeight * 0.6) return
      const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
      panel.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" })
    })
    if (!fill) {
      setLookup((current) => ({ ...current, state: current.card ? "found" : "idle" }))
      const code = json?.code
      setTaxCheck(
        res?.ok && json?.success && json.data.check
          ? { state: "done", check: json.data.check as StoredTaxCheck }
          : code === "NOT_FOUND" ? { state: "notfound" } : { state: "unavailable" },
      )
      return
    }
    // the company this organization already has with that VÖEN, with its address, director and bank
    const duplicate = (json?.data?.duplicate ?? json?.duplicate ?? null) as ({ id: string; name: string; address?: string | null; director?: string | null } & Partial<Record<BankField, string | null>>) | null
    if (duplicate) {
      // The CRM already knows this company: its card is the counterparty, its bank fills the form.
      setCompanyId(duplicate.id)
      setName(duplicate.name)
      if (duplicate.address) setAddress(duplicate.address)
      if (duplicate.director) setDirector(duplicate.director)
      const cardBank = bankFrom(duplicate)
      if (hasBank(cardBank)) setBank(cardBank)
      setCompanyHadBank(hasBank(cardBank))
    } else {
      setCompanyId(null)
      setCompanyHadBank(false)
    }
    if (res?.ok && json?.success) {
      // The contract names the company as the registry does — its legal name and
      // address — even when the CRM card is called otherwise; the card keeps its name.
      const card = json.data.card as RegistryCard
      setName(card.name)
      if (card.legalAddress) setAddress(card.legalAddress)
      if (card.director) setDirector(card.director)
      setLookup({ state: "found", card, duplicate })
      setTaxCheck(json.data.check ? { state: "done", check: json.data.check as StoredTaxCheck } : { state: "idle" })
      return
    }
    const code = json?.code
    setTaxCheck(code === "NOT_FOUND" ? { state: "notfound" } : code === "INVALID_VOEN" ? { state: "idle" } : { state: "unavailable" })
    setLookup({
      state: "error",
      duplicate,
      message: code === "NOT_FOUND" ? t("errNotFound") : code === "INVALID_VOEN" ? t("errVoen") : t("errRegistry"),
    })
  }, [voen, t])

  // ── The server's preview of the document ───────────────────────────────
  const requestBody = useCallback(
    (previewOnly: boolean) => ({
      preview: previewOnly,
      templateId: noTemplate || starterKey ? null : templateId,
      starter: starterKey,
      ...(edit
        ? { contractId: edit.id, expectedUpdatedAt: edit.updatedAt, keepText: templateId === KEEP_TEXT, title: title.trim() || undefined, notes: notes.trim() || null }
        : {}),
      terms: {
        number: numberTouched ? number.trim() || null : null,
        date: date || null,
        endDate: endDate || null,
        amount: payMode === "parts" || amount.trim() === "" || !Number.isFinite(Number(amount)) ? null : Number(amount),
        currency: currency || null,
        autoRenew: renewsByItself ? { months: renewMonths, noticeDays: autoNotice } : null,
        // only a contract in two parts names them: the server counts its amount from them
        ...(payMode === "parts" && parts ? { parts: partsInputOf(parts) } : {}),
      },
      dealId: ctx?.deal?.id ?? null,
      ...(ctx?.request ? { requestId: ctx.request.id, title: ctx.request.title.slice(0, 255), notes: ctx.request.draft.notes } : {}),
      ...(kind === "person"
        ? {
            companyId: null,
            contactId: person.contactId,
            counterparty: {
              kind: "person" as const,
              name: person.legalName.trim(),
              person: personPayload(person),
              phone: person.phone.trim() || null,
              email: person.email.trim() || null,
              saveDocument: person.saveDocument,
            },
          }
        : {
            companyId,
            counterparty: {
              kind: "company" as const,
              voen: voen.trim() || null,
              name: name.trim(),
              address: address.trim() || null,
              director: director.trim() || null,
              bank: Object.fromEntries(BANK_FIELDS.map((f) => [f, bank[f].trim() || null])),
              saveBank,
            },
          }),
      ourBank: ourBank || null,
      typed,
      lang,
    }),
    [templateId, noTemplate, starterKey, edit, title, notes, number, numberTouched, date, endDate, amount, currency, renewsByItself, renewMonths, autoNotice, payMode, parts, ctx, kind, person, companyId, voen, name, address, director, bank, saveBank, ourBank, typed, lang],
  )

  /** A refusal of the server in the person's words. */
  const refusalText = useCallback(
    (code: unknown): string | null =>
      code === "END_BEFORE_START"
        ? t("errEndBeforeStart")
        : code === "INVALID_DATE"
          ? t("errDate")
          : code === "CONTRACT_NUMBER_TAKEN"
            ? t("errNumberTaken")
            : code === "REQUEST_DONE"
              ? t("errRequestDone")
            : code === "TEMPLATE_INVALID"
              ? t("errTemplate")
              : code === "PERSON_FIN_REQUIRED"
                ? t("personFinRequired")
                : code === "PERSON_FIN_INVALID"
                  ? t("personFinInvalidShort")
                  : code === "PERSON_ISSUED_IN_FUTURE"
                    ? t("errIssuedFuture")
                    : code === "PERSON_ISSUED_NOT_A_DAY"
                      ? t("errDate")
                      : code === "PERSON_NOT_FOR_TEMPLATE"
                        ? t("errPersonTemplate")
                        : typeof code === "string" && code.startsWith("PARTS_")
                          ? partsProblemText(tp, { code: code.slice("PARTS_".length) })
                          : null,
    [t, tp],
  )

  const refreshPreview = useCallback(async () => {
    setPreviewBusy(true)
    setError(null)
    try {
      const res = await fetch("/api/v1/contracts/wizard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody(true)),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        setError(refusalText(json?.code) ?? t("errPreview"))
        return
      }
      setPreview(json.data as Preview)
    } catch {
      setError(t("errPreview"))
    } finally {
      setPreviewBusy(false)
    }
  }, [requestBody, refusalText, t])

  useEffect(() => {
    if (step >= 3) void refreshPreview()
    // Step 3 asks the server which fields are left; step 4 shows the document.
    // Typing on step 3 is sent when the person moves on, not on every key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step])

  // The template's own questions: the contract's terms have their block above them.
  const ownAsked = useMemo(() => (preview ? preview.asked.filter((v) => !isTermField(v.name)) : []), [preview])

  // Fields on step 3 still empty, by the person's latest typing: the terms the
  // template cannot do without, then its own required questions.
  const stillMissing = useMemo(() => {
    const emptyTerm: Record<string, boolean> = {
      contract_date: !date,
      contract_end_date: !endDate,
      contract_amount: payMode !== "parts" && amount.trim() === "",
      contract_currency: !currency,
    }
    const terms = picked.termFields.filter((field) => emptyTerm[field])
    const own = ownAsked.filter((v) => v.required && v.default === undefined && (typed[v.name] === undefined || typed[v.name] === "")).map((v) => v.name)
    return [...terms, ...own]
  }, [picked, ownAsked, typed, date, endDate, amount, currency, payMode])

  // The two parts counted as they are typed — the same functions the server saves with (src/lib/clm/contract-parts.ts).
  const partsNow = useContractParts(parts ?? NO_PARTS, date, endDate)
  const partsBlocker = payMode === "parts" ? partsProblemText(tp, partsNow.problem) : null
  // The monthly invoice's day follows the contract's first day until somebody picks it: 12 months, 12 invoices.
  useEffect(() => {
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return
    setParts((current) =>
      current && !current.monthly.billingDayTouched
        ? { ...current, monthly: { ...current.monthly, billingDay: defaultBillingDay(new Date(`${date}T00:00:00.000Z`)) } }
        : current,
    )
  }, [date])

  const labelOf = useCallback(
    (name: string) => {
      const term: Record<string, string> = {
        contract_number: t("termNumber"),
        contract_date: t("termDate"),
        contract_end_date: t("termEndDate"),
        contract_amount: t("termAmount"),
        contract_currency: t("termCurrency"),
      }
      // A standard field the card left empty (the client's e-mail) is named as the template page names it.
      const side = /^(our|counterparty)_(.+)$/.exec(name)
      const standard =
        side && isStandardField(name) && ts.has(`stdPart_${side[2]}`)
          ? `${ts(side[1] === "our" ? "stdSideOur" : "stdSideCounterparty")} · ${ts(`stdPart_${side[2]}`)}`
          : null
      return term[name] ?? (preview?.asked.find((v) => v.name === name)?.label?.trim() || standard || fieldLabel(name))
    },
    [preview, t, ts],
  )

  // A problem named by «Davam et» is brought into view once its step is drawn.
  useEffect(() => {
    if (!jump) return
    const frame = requestAnimationFrame(() => {
      jumpToProblem(jump)
      setJump(null)
    })
    return () => cancelAnimationFrame(frame)
  }, [jump, step])

  /** An edit saved: the card says what happened, the steps close. */
  const saveEdit = async () => {
    if (!edit) return
    setSaving("draft")
    setError(null)
    try {
      const res = await fetch("/api/v1/contracts/wizard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody(false)),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        const code = json?.code
        setError(
          code === "MISSING_FIELDS"
            ? t("errMissing", { fields: (json.missing as string[]).map(labelOf).join(", ") })
            : code === "STALE_CONTRACT"
              ? t("errStale")
              : code === "PARTS_LOCKED"
                ? t("errPartsLocked")
                : code === "SIGNED_USE_AMENDMENT"
                  ? t("editSignedText")
                  : code === "CONTRACT_NOT_EDITABLE"
                    ? t("editClosedText")
                    : code === "COMPANY_WRITE_DENIED"
                      ? t("errCompanyRight")
                      : code === "CONTACT_WRITE_DENIED"
                        ? t("errContactRight")
                        : (refusalText(code) ?? t("errSave")),
        )
        return
      }
      typedSomething.current = false
      toast.success(json.data.returnedToDraft ? t("editSavedDraft") : json.data.changed ? t("editSaved") : t("editSavedNothing"))
      router.push(`/contracts/${edit.id}`)
    } catch {
      setError(t("errSave"))
    } finally {
      setSaving(null)
    }
  }

  const create = async (andApprove: boolean) => {
    setSaving(andApprove ? "approve" : "draft")
    setError(null)
    try {
      const res = await fetch("/api/v1/contracts/wizard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody(false)),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        setError(
          json?.code === "MISSING_FIELDS"
            ? t("errMissing", { fields: (json.missing as string[]).map(labelOf).join(", ") })
            : json?.code === "COMPANY_WRITE_DENIED"
              ? t("errCompanyRight")
              : json?.code === "CONTACT_WRITE_DENIED"
                ? t("errContactRight")
                : (refusalText(json?.code) ?? t("errCreate")),
        )
        return
      }
      const id = json.data.contract.id as string
      if (templateId === BLANK_TEMPLATE) router.push(`/contracts/${id}/editor`)
      else router.push(andApprove ? `/contracts/${id}?approve=1` : `/contracts/${id}`)
    } catch {
      setError(t("errCreate"))
    } finally {
      setSaving(null)
    }
  }

  if (loadError) {
    return (
      <div className="rounded-lg border bg-card p-6 text-sm text-destructive">{loadError === "right" ? t("errNoRight") : loadError === "gone" ? t("editGone") : t("errLoad")}</div>
    )
  }
  if (!ctx) {
    return (
      <div className="flex items-center gap-2 rounded-lg border bg-card p-6 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}
      </div>
    )
  }

  // A signed contract changes by a supplementary agreement, a closed one not at all: the steps do not open.
  if (edit?.refusal) {
    const signed = edit.refusal === "SIGNED_USE_AMENDMENT"
    return (
      <div className="space-y-3 rounded-xl border bg-card p-5" data-testid="wizard-edit-refused">
        <h2 className="text-lg font-semibold">{signed ? t("editSignedTitle") : t("editClosedTitle")}</h2>
        <p className="max-w-2xl text-sm text-muted-foreground">{signed ? t("editSignedText") : t("editClosedText")}</p>
        <div className="flex flex-wrap gap-2">
          {signed && (
            <Button asChild data-testid="wizard-edit-amendment">
              <Link href={`/contracts/${edit.id}?amend=1`}>{t("editMakeAmendment")}</Link>
            </Button>
          )}
          <Button asChild variant="outline">
            <Link href={`/contracts/${edit.id}`}>{t("editBackToContract")}</Link>
          </Button>
        </div>
      </div>
    )
  }

  const ourIncomplete = !ctx.our.voen || !ctx.our.address || !ctx.our.director
  // «Bizim rekvizitlər» saves for settings write (an administrator); the server says who that is, others are told whom to ask
  const canFillOur = ctx.ourEditable === true
  // «Поставка» is a contract between companies: for a person, step 2 sends back to step 1.
  const pickedStarter = starterKey ? ctx.starters?.find((x) => x.key === starterKey) : undefined
  const starterNotForPeople = kind === "person" && pickedStarter?.forPeople === false
  // A ready-made text is written in its own language; an own template in the interface's.
  const textLang = (pickedStarter?.textLang ?? lang) as "az" | "ru" | "en"
  const steps = [t("stepTemplate"), t("stepParties"), t("stepTerms"), t("stepCheck")]
  // Counted without the contract's terms: those are the block above, not the template's fields.
  const autoCount = preview ? preview.standard.filter((field) => !isTermField(field)).length : 0
  const filledCount = autoCount + ownAsked.filter((v) => !stillMissing.includes(v.name)).length
  const totalCount = autoCount + ownAsked.length
  const starters = ctx.starters ?? []
  const currencies = currency && !CURRENCIES.includes(currency) ? [currency, ...CURRENCIES] : CURRENCIES
  const needs = (field: string) => picked.termFields.includes(field)
  const numberTaken = preview?.terms?.numberTaken === true

  // ── What keeps each step from going on, at its field (owner 2026-12-09) ──
  const termTarget: Record<string, string> = {
    contract_date: "wizard-date",
    contract_end_date: "wizard-end-date",
    contract_amount: "wizard-amount",
    contract_currency: "wizard-currency",
  }
  const problems: Array<{ step: number; target: string; text: string }> = [
    ...(kind === "company"
      ? name.trim()
        ? []
        : [{ step: 2, target: "wizard-name", text: t("nameRequired") }]
      : !person.legalName.trim()
        ? [{ step: 2, target: "wizard-person-name", text: t("personNameRequired") }]
        : finProblem(person) === "required"
          ? [{ step: 2, target: "wizard-person-fin", text: t("personFinRequired") }]
          : finProblem(person) === "invalid"
            ? [{ step: 2, target: "wizard-person-fin", text: t("personFinInvalidShort") }]
            : starterNotForPeople
              ? [{ step: 2, target: "wizard-person-template", text: t("errPersonTemplate") }]
              : []),
    ...stillMissing.map((field) => ({ step: 3, target: termTarget[field] ?? `wizard-var-${field}`, text: t("problemFill") })),
    ...(payMode === "parts" && parts && partsBlocker && !edit?.parts?.locked
      ? [{ step: 3, target: partsProblemTarget(partsNow.problem, parts) ?? "wizard-pay-mode", text: partsBlocker }]
      : []),
  ]
  const partsTarget = payMode === "parts" && parts ? partsProblemTarget(partsNow.problem, parts) : null
  const problemsOn = (n: number) => problems.filter((p) => p.step === n)
  /** What a field lacks — said only after its step was tried. */
  const problemAt = (target: string): string | null => {
    const found = problems.find((p) => p.target === target)
    return found && tried.has(found.step) ? found.text : null
  }
  /** Go to step `n`: a step before it that lacks something opens on its first problem instead. */
  const goTo = (n: number) => {
    if (n <= step) return setStep(n)
    const blocking = problems.filter((p) => p.step >= step && p.step < n)
    if (blocking.length === 0) return setStep(n)
    setTried((prev) => new Set([...prev, ...blocking.map((p) => p.step)]))
    setStep(blocking[0].step)
    setJump(blocking[0].target)
  }
  /** «N yer qalıb — birincisinə keç»: the line under a step that was tried and still lacks something. */
  const leftOn = (n: number) => {
    const left = problemsOn(n)
    if (!tried.has(n) || left.length === 0) return null
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm" data-testid={`wizard-problems-${n}`}>
        <span className="font-medium text-destructive">{t("problemsLeft", { count: left.length })}</span>
        <Button type="button" size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => setJump(left[0].target)} data-testid={`wizard-problems-first-${n}`}>
          {t("problemsFirst")}
        </Button>
      </div>
    )
  }
  // The ready-made templates in their order, an organization's own wording of one in that one's place; its other
  // templates stand apart, above them.
  const readyCards = [
    ...starters.map((starter, i) => ({ kind: "starter" as const, order: starter.order ?? i, starter })),
    ...ctx.templates.flatMap((template) => (template.ready ? [{ kind: "mine" as const, order: template.ready.order, template, ready: template.ready }] : [])),
  ].sort((a, b) => a.order - b.order)
  const ownOnly = ctx.templates.filter((template) => !template.ready)
  /** One card for every template on step 1: the same size in a row, whatever it is. */
  const templateButton = (card: { id: string; testId: string; name: string; description: string | null; clauses: number; fields: number; mine?: boolean; companiesOnly?: boolean }) => (
    <button
      key={card.id}
      type="button"
      onClick={() => setTemplateId(card.id)}
      aria-pressed={templateId === card.id}
      className={`flex h-full flex-col gap-1 rounded-lg border p-3 text-left ${templateId === card.id ? "border-primary bg-primary/5" : ""}`}
      data-testid={card.testId}
    >
      <span className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{card.name}</span>
        {card.mine && (
          <span className="rounded bg-primary/10 px-1.5 text-[11px] font-semibold text-primary" data-testid="wizard-template-mine">
            {t("starterMine")}
          </span>
        )}
      </span>
      {card.description && <span className="block text-sm text-muted-foreground">{card.description}</span>}
      <span className="mt-auto block pt-1 text-xs text-muted-foreground">
        {t("templateMeta", { clauses: card.clauses, fields: card.fields })}
        {card.companiesOnly ? ` · ${t("companiesOnly")}` : ""}
      </span>
    </button>
  )
  const blankCard = (
    <button
      type="button"
      onClick={() => setTemplateId(BLANK_TEMPLATE)}
      aria-pressed={templateId === BLANK_TEMPLATE}
      className={`flex h-full flex-col gap-1 rounded-lg border p-3 text-left ${templateId === BLANK_TEMPLATE ? "border-primary bg-primary/5" : ""}`}
      data-testid="wizard-template-blank"
    >
      <span className="block font-semibold">{t("blankTitle")}</span>
      <span className="block text-sm text-muted-foreground">{t("blankHint")}</span>
    </button>
  )

  // «Hazırkı mətn»: an edited contract's text as it is — only its terms and its parties change.
  const keepCard = (
    <button
      type="button"
      onClick={() => setTemplateId(KEEP_TEXT)}
      aria-pressed={templateId === KEEP_TEXT}
      className={`flex h-full flex-col gap-1 rounded-lg border p-3 text-left ${templateId === KEEP_TEXT ? "border-primary bg-primary/5" : ""}`}
      data-testid="wizard-template-keep"
    >
      <span className="block font-semibold">{t("keepTitle")}</span>
      <span className="block text-sm text-muted-foreground">{t("keepHint")}</span>
    </button>
  )
  // An edited contract's text is not thrown away for a blank one: «Hazırkı mətn» stands in that card's place.
  const lastCard = edit ? keepCard : blankCard

  return (
    <div className="space-y-4" data-testid="contract-wizard" onChangeCapture={() => { typedSomething.current = true }}>
      {edit && (
        <div data-testid="wizard-edit-heading">
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight">
            {t("editHeading", { number: edit.number })}
            <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold text-muted-foreground">{t(`editStatus_${edit.status}` as "editStatus_draft")}</span>
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{t("editSubtitle")}</p>
        </div>
      )}
      <nav className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label={t("title")}>
        {steps.map((label, i) => {
          const n = i + 1
          // A step ahead is offered always: going there brings a step that lacks something to its first problem.
          const left = tried.has(n) ? problemsOn(n).length : 0
          const done = n !== step && left === 0 && (n < step || edit !== null) && problemsOn(n).length === 0
          return (
            <button
              key={label}
              type="button"
              onClick={() => goTo(n)}
              aria-current={step === n ? "step" : undefined}
              className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors ${step === n ? "border-primary bg-primary/5" : "bg-card"} ${left > 0 ? "border-destructive/60" : ""}`}
              data-testid={`wizard-tab-${n}`}
            >
              <span className="block font-semibold">{`${n}. ${label}`}</span>
              {left > 0 ? (
                <span className="rounded-full bg-destructive px-1.5 text-xs font-bold text-destructive-foreground" data-testid={`wizard-tab-problems-${n}`} aria-label={t("problemsLeft", { count: left })}>
                  {left}
                </span>
              ) : done ? (
                <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400" aria-hidden>
                  ✓
                </span>
              ) : null}
            </button>
          )
        })}
      </nav>

      {ctx.deal && (
        <p className="text-sm text-muted-foreground">
          {t("fromDeal")}: <span className="font-medium text-foreground">{ctx.deal.name}</span>
        </p>
      )}

      {/* ── 1. Template ─────────────────────────────────────────────── */}
      {step === 1 && (
        <section className="space-y-4 rounded-xl border bg-card p-4" data-testid="wizard-step-template">
          {ownOnly.length > 0 && (
            <div className="space-y-2" data-testid="wizard-own-templates">
              <h3 className="text-sm font-semibold">{t("ownTemplates")}</h3>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {ownOnly.map((tpl) => templateButton({ id: tpl.id, testId: `wizard-template-${tpl.id}`, name: tpl.name, description: tpl.description, clauses: tpl.clauseCount, fields: tpl.ownFieldCount }))}
              </div>
            </div>
          )}
          {readyCards.length > 0 && (
            <div className="space-y-2" data-testid="wizard-starters">
              <h3 className="text-sm font-semibold">{t("starterTemplates")}</h3>
              <p className="text-xs text-muted-foreground">{t("starterNote")}</p>
              {/* Seven ready-made texts and the blank contract: eight cards fill rows of two and of four with none left alone.
                  An organization's own wording of one stands in its place, the same card with «Sizin mətn» on it. */}
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {readyCards.map((card) =>
                  card.kind === "mine"
                    ? templateButton({
                        id: card.template.id,
                        testId: `wizard-template-${card.template.id}`,
                        name: card.template.name,
                        description: card.template.description?.trim() || card.ready.description,
                        clauses: card.template.clauseCount,
                        fields: card.template.ownFieldCount,
                        mine: true,
                      })
                    : templateButton({
                        id: `${STARTER_PREFIX}${card.starter.key}`,
                        testId: `wizard-starter-${card.starter.key}`,
                        name: card.starter.name,
                        description: card.starter.description,
                        clauses: card.starter.clauseCount,
                        fields: card.starter.ownFieldCount,
                        companiesOnly: card.starter.forPeople === false,
                      }),
                )}
                {lastCard}
              </div>
            </div>
          )}
          {readyCards.length === 0 && <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{lastCard}</div>}
          {edit && (
            <p className="text-sm text-muted-foreground" data-testid="wizard-edit-template-note">
              {templateId === KEEP_TEXT ? t("editKeepNote") : t("editRebuildNote")}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              {t("templatesFrom")}{" "}
              <Link href="/contracts/templates" className="underline">
                {t("templatesLink")}
              </Link>
            </span>
            <Button onClick={() => goTo(2)}>
              {t("next")} <ArrowRight className="ml-1 h-4 w-4" />
            </Button>
          </div>
        </section>
      )}

      {/* ── 2. Parties ──────────────────────────────────────────────── */}
      {step === 2 && (
        <section className="space-y-4" data-testid="wizard-step-parties">
          {/* Our side first and full width: it is filled from «Наши реквизиты» and seldom changes here. */}
          <div className="space-y-3 rounded-xl border bg-card p-4" data-testid="wizard-our-side">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">{t("ourSide")}</h3>
                <Hint text={t("fromSettingsHint")}>
                  <span tabIndex={0} className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200">
                    {t("fromSettings")}
                  </span>
                </Hint>
              </div>
              <div className="grid gap-x-6 gap-y-3 md:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]">
              <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm xl:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)]">
                <dt className="text-muted-foreground">{t("company")}</dt>
                <dd>{ctx.our.name || "—"}</dd>
                <dt className="text-muted-foreground">VÖEN</dt>
                <dd>{ctx.our.voen || "—"}</dd>
                <dt className="text-muted-foreground">{t("address")}</dt>
                <dd>{ctx.our.address || "—"}</dd>
                <dt className="text-muted-foreground">{t("director")}</dt>
                <dd>{ctx.our.director || "—"}</dd>
              </dl>
              <div>
                <Label htmlFor="wizard-our-bank">{t("ourBank")}</Label>
                {ctx.ourBanks.length > 0 ? (
                  <Select id="wizard-our-bank" value={ourBank} onChange={(e) => setOurBank(e.target.value)}>
                    {ctx.ourBanks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.label}
                      </option>
                    ))}
                    <option value="">{t("noOurBank")}</option>
                  </Select>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {t("noOurBanks")}
                    {!canFillOur && !ourIncomplete && <> {t("ourAskAdmin")}</>}
                    {canFillOur && !ourIncomplete && (
                      <Button type="button" size="sm" variant="outline" className="ml-2 h-7 px-2.5 text-xs" onClick={() => setOurOpen(true)} data-testid="wizard-our-bank-fill">
                        {t("ourSettingsLink")}
                      </Button>
                    )}
                  </p>
                )}
              </div>
              </div>
              {ourIncomplete && (
                <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-800 dark:bg-amber-900/30 dark:text-amber-200" data-testid="wizard-our-incomplete">
                  {t("ourIncomplete")}{" "}
                  {canFillOur ? (
                    <Button type="button" size="sm" className="ml-1 h-7 px-2.5 text-xs" onClick={() => setOurOpen(true)} data-testid="wizard-our-fill">
                      {t("ourSettingsLink")}
                    </Button>
                  ) : (
                    t("ourAskAdmin")
                  )}
                </p>
              )}
          </div>

          <div className={cn("grid items-start gap-4", kind === "company" && "lg:grid-cols-2")}>
            <div className="min-w-0 space-y-3 rounded-xl border bg-card p-4">
              <h3 className="font-semibold">{t("counterparty")}</h3>
              {/* Who the other side is: a company by VÖEN, or a private person by FİN. A sole trader has a VÖEN: «Компания». */}
              <div role="radiogroup" aria-label={t("counterpartyKind")} className="grid grid-cols-2 gap-2" data-testid="wizard-kind">
                {(["company", "person"] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={kind === option}
                    onClick={() => setKind(option)}
                    className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm ${kind === option ? "border-primary bg-primary/5 font-semibold" : ""}`}
                    data-testid={`wizard-kind-${option}`}
                  >
                    {option === "company" ? <Building2 className="h-4 w-4 shrink-0" /> : <UserRound className="h-4 w-4 shrink-0" />}
                    <span>
                      {option === "company" ? t("kindCompany") : t("kindPerson")}
                      <span className="ml-1 font-normal text-muted-foreground">{option === "company" ? "VÖEN" : "FİN"}</span>
                    </span>
                  </button>
                ))}
              </div>
              {kind === "person" ? (
                <>
                  {starterNotForPeople && (
                    <p className="rounded-md bg-amber-50 p-2 text-sm text-amber-800 dark:bg-amber-900/30 dark:text-amber-200" data-testid="wizard-person-template">
                      {t("errPersonTemplate")}
                    </p>
                  )}
                  <PersonCounterparty
                    value={person}
                    onChange={setPerson}
                    textLang={textLang}
                    mark={problemAt("wizard-person-name") ? { target: "wizard-person-name", text: problemAt("wizard-person-name")! } : problemAt("wizard-person-fin") ? { target: "wizard-person-fin", text: problemAt("wizard-person-fin")! } : null}
                  />
                </>
              ) : (
                <>
                  <div>
                    <Label htmlFor="wizard-voen" className="flex items-center gap-1.5">VÖEN{fromFile.has("voen") && <FromFileTag text={t("fromFile")} />}</Label>
                    {/* Ten digits must stay readable on a phone: the button drops under the field there. */}
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Input autoComplete={NO_AUTOFILL}
                        id="wizard-voen"
                        inputMode="numeric"
                        className="min-w-[12ch] font-mono tabular-nums sm:flex-1"
                        value={voen}
                        onChange={(e) => setVoen(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault()
                            void lookUp()
                          }
                        }}
                        placeholder="0000000000"
                        aria-invalid={lookup.state === "error" && taxCheck.state === "idle" ? true : undefined}
                        aria-describedby={lookup.state === "error" && taxCheck.state === "idle" ? "wizard-voen-help" : undefined}
                      />
                      <Hint text={t("lookupCheckHint")} wrap>
                        <Button type="button" onClick={() => lookUp()} disabled={lookup.state === "busy"} aria-busy={lookup.state === "busy"} data-testid="wizard-lookup">
                          {lookup.state === "busy" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden /> : <ShieldCheck className="mr-1.5 h-4 w-4" aria-hidden />}
                          {t("lookupCheck")}
                        </Button>
                      </Hint>
                    </div>
                  </div>
                  {/* A VÖEN that is not ten digits is said under the field; the registry's own answers are in the panel. */}
                  {lookup.state === "error" && taxCheck.state === "idle" && (
                    <p id="wizard-voen-help" className="text-sm text-destructive" role="alert" data-testid="wizard-voen-error">{lookup.message}</p>
                  )}
                  {(shownTaxCheck.state === "done" || shownTaxCheck.state === "notfound" || shownTaxCheck.state === "unavailable") && (
                    <button
                      type="button"
                      onClick={toTaxCheck}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-md border px-3 py-2 text-left text-sm font-medium lg:hidden",
                        shownTaxCheck.state === "done" && checkQuestions === 0
                          ? "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"
                          : "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200",
                      )}
                      data-testid="wizard-tax-jump"
                    >
                      {shownTaxCheck.state === "done" && checkQuestions === 0 ? <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden /> : <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />}
                      <span className="min-w-0 flex-1">
                        {shownTaxCheck.state === "done"
                          ? checkQuestions === 0 ? tx("jumpOk") : tx("jumpAsk", { count: checkQuestions })
                          : shownTaxCheck.state === "notfound" ? tx("notFoundTitle") : tx("unavailableTitle")}
                      </span>
                      <ArrowDown className="h-4 w-4 shrink-0" aria-hidden />
                    </button>
                  )}
                  {companyId ? (
                    <p className="flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="wizard-company-known">
                      <Building2 className="h-3.5 w-3.5" /> {t("companyKnown")}
                    </p>
                  ) : (
                    name.trim() && <p className="text-xs text-muted-foreground">{t("companyNew")}</p>
                  )}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <Label htmlFor="wizard-name" className="flex items-center gap-1.5">{`${t("company")} *`}{fromFile.has("name") && <FromFileTag text={t("fromFile")} />}</Label>
                      <Input
                        autoComplete={NO_AUTOFILL}
                        id="wizard-name"
                        className={cn(problemAt("wizard-name") && PROBLEM_FIELD)}
                        aria-invalid={Boolean(problemAt("wizard-name")) || undefined}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                      {problemAt("wizard-name") && <FieldProblem text={problemAt("wizard-name")!} />}
                    </div>
                    <div className="sm:col-span-2">
                      <Label htmlFor="wizard-address" className="flex items-center gap-1.5">{t("address")}{fromFile.has("address") && <FromFileTag text={t("fromFile")} />}</Label>
                      <Input autoComplete={NO_AUTOFILL} id="wizard-address" value={address} onChange={(e) => setAddress(e.target.value)} />
                    </div>
                    <div className="sm:col-span-2">
                      <Label htmlFor="wizard-director" className="flex items-center gap-1.5">
                        {t("director")}
                        {fromFile.has("director") && <FromFileTag text={t("fromFile")} />}
                        {checkedDirector && (
                          <span
                            className={cn(
                              "rounded-full px-2 py-0.5 text-[11px] font-medium",
                              samePerson(checkedDirector, director)
                                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200"
                                : "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200",
                            )}
                            data-testid="wizard-director-tag"
                          >
                            {samePerson(checkedDirector, director) ? tx("tagSame") : tx("tagOther")}
                          </span>
                        )}
                      </Label>
                      <Input autoComplete={NO_AUTOFILL} id="wizard-director" value={director} onChange={(e) => setDirector(e.target.value)} />
                    </div>
                  </div>
                  <fieldset className="space-y-3 rounded-md border p-3">
                    <legend className="flex items-center gap-2 px-1 text-sm font-medium">
                      {tb("title")}
                      <span className={`rounded-full px-2 py-0.5 text-[11px] ${companyHadBank ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200" : "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"}`}>
                        {companyHadBank ? t("bankFromCard") : t("bankNotOnCard")}
                      </span>
                    </legend>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs text-muted-foreground">{t("bankFromFileHint")}</p>
                      <Button type="button" size="sm" variant="outline" onClick={() => setFileOpen(true)} data-testid="wizard-requisites-file">
                        <Upload className="mr-1.5 h-4 w-4" aria-hidden /> {t("bankFromFile")}
                      </Button>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {BANK_FIELDS.map((field) => (
                        <div key={field}>
                          <Label htmlFor={`wizard-${field}`} className="flex items-center gap-1.5">
                            {tb(field)}
                            {fromFile.has(field) && <FromFileTag text={t("fromFile")} />}
                          </Label>
                          <Input autoComplete={NO_AUTOFILL} id={`wizard-${field}`} value={bank[field]} onChange={(e) => setBank((b) => ({ ...b, [field]: e.target.value }))} />
                        </div>
                      ))}
                    </div>
                    <label className="flex items-center gap-2 text-sm text-muted-foreground">
                      <input type="checkbox" checked={saveBank} onChange={(e) => setSaveBank(e.target.checked)} className="accent-[hsl(var(--primary))]" />
                      {t("saveBank")}
                    </label>
                  </fieldset>
                </>
              )}
            </div>
            {kind === "company" && (
              <div id="wizard-tax-check" className="min-w-0 lg:sticky lg:top-4">
                <TaxCheckPanel
                  value={shownTaxCheck}
                  signer={director}
                  onMakeSigner={(registryName) => setDirector(registryName)}
                  onRecheck={() => lookUp(false)}
                />
              </div>
            )}
          </div>
          {leftOn(2)}
          <div className="flex justify-between gap-2">
            <Button variant="outline" onClick={() => setStep(1)}>
              <ArrowLeft className="mr-1 h-4 w-4" /> {t("back")}
            </Button>
            <Button onClick={() => goTo(3)} data-testid="wizard-to-terms">
              {t("next")} <ArrowRight className="ml-1 h-4 w-4" />
            </Button>
          </div>
        </section>
      )}

      {/* ── 3. Terms ────────────────────────────────────────────────── */}
      {step === 3 && (
        <section className="space-y-4 rounded-xl border bg-card p-4" data-testid="wizard-step-terms">
          <fieldset className="space-y-3" data-testid="wizard-terms-block">
            <legend className="text-sm font-semibold">{t("termsTitle")}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="wizard-number">{t("termNumber")}</Label>
                <Input
                  id="wizard-number"
                  value={number}
                  maxLength={100}
                  onChange={(e) => {
                    setNumber(e.target.value)
                    setNumberTouched(true)
                  }}
                />
                {!edit && <p className="mt-1 text-xs text-muted-foreground">{t("termNumberHint")}</p>}
              </div>
              <div>
                <Label htmlFor="wizard-date">{t("termDate")}</Label>
                <Input id="wizard-date" type="date" className={cn(problemAt("wizard-date") && PROBLEM_FIELD)} aria-invalid={Boolean(problemAt("wizard-date")) || undefined} value={date} onChange={(e) => setDate(e.target.value)} />
                {problemAt("wizard-date") && <FieldProblem text={problemAt("wizard-date")!} />}
              </div>
              <div>
                <Label htmlFor="wizard-end-date">{`${t("termEndDate")}${needs("contract_end_date") ? " *" : ""}`}</Label>
                <Input
                  id="wizard-end-date"
                  type="date"
                  className={cn(problemAt("wizard-end-date") && PROBLEM_FIELD)}
                  aria-invalid={Boolean(problemAt("wizard-end-date")) || undefined}
                  value={endDate}
                  min={date || undefined}
                  onChange={(e) => {
                    setEndDate(e.target.value)
                    setEndTouched(true)
                  }}
                />
                {problemAt("wizard-end-date") ? <FieldProblem text={problemAt("wizard-end-date")!} /> : <p className="mt-1 text-xs text-muted-foreground">{t("termEndDateHint")}</p>}
              </div>
              <div>
                {/* The amount is what the client pays: the templates' text says «all taxes included» right after it. */}
                <Label htmlFor="wizard-amount">
                  {t("termAmount")}
                  <span className="ml-1.5 font-normal text-muted-foreground" data-testid="wizard-amount-vat">{t("termAmountVat")}</span>
                  {needs("contract_amount") ? " *" : ""}
                </Label>
                <div className="flex gap-2">
                  {payMode === "parts" ? (
                    // Counted from the two parts below; the server counts it the same way when it saves.
                    <Input
                      id="wizard-amount"
                      readOnly
                      className="min-w-0 flex-1 bg-muted/50 font-semibold tabular-nums"
                      value={partsNow.figures && !partsBlocker ? amountText(partsNow.figures.amount) : ""}
                      placeholder={tp("amountCounted")}
                      data-testid="wizard-amount-counted"
                    />
                  ) : (
                    <Input
                      id="wizard-amount"
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="0.01"
                      className={cn("min-w-0 flex-1", problemAt("wizard-amount") && PROBLEM_FIELD)}
                      aria-invalid={Boolean(problemAt("wizard-amount")) || undefined}
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                    />
                  )}
                  {/* Select wraps itself in a block: the width is the wrapper's, so the amount keeps the rest. */}
                  <div className="w-28 shrink-0">
                    <Select id="wizard-currency" aria-label={t("termCurrency")} className={problemAt("wizard-currency") ? PROBLEM_FIELD : ""} value={currency} onChange={(e) => setCurrency(e.target.value)}>
                      {currencies.map((code) => (
                        <option key={code} value={code}>
                          {code}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>
                {problemAt("wizard-amount") || problemAt("wizard-currency") ? (
                  <FieldProblem text={(problemAt("wizard-amount") ?? problemAt("wizard-currency"))!} />
                ) : (
                  <p className="mt-1 text-xs text-muted-foreground">{needs("contract_amount") ? t("termAmountNeeded") : t("termAmountHint")}</p>
                )}
              </div>
            </div>
            {/* An edited contract's name and note: the window that edited them before is gone (owner 2026-12-09). */}
            {edit && (
              <div className="grid gap-3 sm:grid-cols-2" data-testid="wizard-edit-fields">
                <div>
                  <Label htmlFor="wizard-title">{t("editTitleField")}</Label>
                  <Input id="wizard-title" value={title} maxLength={255} autoComplete={NO_AUTOFILL} onChange={(e) => setTitle(e.target.value)} />
                </div>
                <div>
                  <Label htmlFor="wizard-notes">{t("editNotes")}</Label>
                  <Textarea id="wizard-notes" value={notes} maxLength={5000} rows={2} onChange={(e) => setNotes(e.target.value)} />
                </div>
              </div>
            )}
            {/* How it is paid: one amount, or once and every month (owner 2026-12-08, src/lib/clm/contract-parts.ts). */}
            {edit?.parts?.locked ? (
              // Əlavə №1 out for signature, signed or invoiced: its prices change by a supplementary agreement.
              <p className="rounded-md bg-muted/50 p-2.5 text-sm" data-testid="wizard-parts-locked">
                {edit.parts.locked === "SIGNING" ? t("editPartsLockedSigning") : t("editPartsLockedInvoiced")}
              </p>
            ) : (
            <div className="space-y-3" data-testid="wizard-pay-mode">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm font-medium">{tp("modeLabel")}</span>
                <div className="inline-flex rounded-lg border p-0.5" role="radiogroup" aria-label={tp("modeLabel")}>
                  {(["single", "parts"] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      role="radio"
                      data-crm-color-role="toggle"
                      aria-checked={payMode === mode}
                      onClick={() => {
                        setPayMode(mode)
                        if (mode === "parts") setParts((current) => current ?? emptyPartsDraft(ctx.vatRate ?? 0, date))
                      }}
                      className={cn("rounded-md px-3 py-1.5 text-sm", payMode === mode ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}
                      data-testid={`wizard-pay-mode-${mode}`}
                    >
                      {mode === "single" ? tp("modeSingle") : tp("modeParts")}
                    </button>
                  ))}
                </div>
              </div>
              {payMode === "single" ? (
                <p className="text-xs text-muted-foreground">{tp("modeHint")}</p>
              ) : (
                parts && (
                  <>
                    <ContractPartsForm
                      draft={parts}
                      onChange={setParts}
                      start={date}
                      end={endDate}
                      currency={currency}
                      orgVatRate={ctx.vatRate ?? 0}
                      mark={partsTarget && problemAt(partsTarget) ? { target: partsTarget, text: problemAt(partsTarget)! } : null}
                    />
                    {edit?.parts && <p className="text-xs text-muted-foreground" data-testid="wizard-parts-from-protocol">{t("editPartsFrom")}</p>}
                  </>
                )
              )}
            </div>
            )}
            {/* Auto-renewal: the contract's own clause, written down (src/lib/clm/contract-auto-renewal.ts). */}
            <div className="space-y-3 rounded-lg border p-3" data-testid="wizard-auto-renew">
              <label htmlFor="wizard-auto-renew" className="flex cursor-pointer items-start gap-2 text-sm font-medium">
                <input
                  id="wizard-auto-renew"
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 accent-primary"
                  checked={renewsByItself}
                  disabled={!endDate}
                  onChange={(e) => setAutoRenew(e.target.checked)}
                />
                <span>{t("autoRenew")}</span>
              </label>
              {!endDate ? (
                <p className="text-xs text-muted-foreground">{t("autoRenewNoEnd")}</p>
              ) : renewsByItself ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="wizard-auto-months">{t("autoRenewMonths")}</Label>
                      <Select id="wizard-auto-months" value={String(renewMonths)} onChange={(e) => setAutoMonths(Number(e.target.value))}>
                        {[...new Set([...(ownTermMonths ? [ownTermMonths] : []), ...AUTO_RENEW_MONTH_CHOICES])].map((months) => (
                          <option key={months} value={months}>
                            {months === ownTermMonths ? t("autoRenewSameTerm", { months }) : t("autoRenewMonthsOption", { months })}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="wizard-auto-notice">{t("autoRenewNotice")}</Label>
                      <Select id="wizard-auto-notice" value={String(autoNotice)} onChange={(e) => setAutoNotice(Number(e.target.value))}>
                        {AUTO_RENEW_NOTICE_CHOICES.map((days) => (
                          <option key={days} value={days}>
                            {days === 0 ? t("autoRenewNoticeLastDay") : t("autoRenewNoticeOption", { days })}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground" data-testid="wizard-auto-renew-note">
                    {noTemplate || !picked.autoRenewClause ? t("autoRenewNoClause") : t("autoRenewClauseAdded")}
                  </p>
                </>
              ) : (
                <p className="text-xs text-muted-foreground">{t("autoRenewHint")}</p>
              )}
            </div>
          </fieldset>
          {previewBusy && !preview ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}
            </p>
          ) : noTemplate ? (
            <p className="text-sm text-muted-foreground">{templateId === KEEP_TEXT ? t("editKeepTerms") : t("blankTerms")}</p>
          ) : preview ? (
            <>
              <p className="text-sm font-medium" data-testid="wizard-filled-count">
                {t("filledCount", { filled: filledCount, total: totalCount })}
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-md bg-muted/40 p-3 text-sm">
                  <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">{t("auto")}</span>
                  <p>{t("autoFields", { count: autoCount })}</p>
                </div>
                {ownAsked.map((v) =>
                  v.type === "boolean" ? (
                    // A yes/no question reads as one line; untouched, it shows the template's own answer.
                    <label key={v.name} htmlFor={`wizard-var-${v.name}`} className={cn("flex items-start gap-2 rounded-md border p-3 text-sm", problemAt(`wizard-var-${v.name}`) && PROBLEM_FIELD)} title={`{{${v.name}}}`}>
                      <input
                        id={`wizard-var-${v.name}`}
                        type="checkbox"
                        className="mt-0.5 accent-[hsl(var(--primary))]"
                        checked={(typed[v.name] ?? v.default) === true}
                        onChange={(e) => setTyped((x) => ({ ...x, [v.name]: e.target.checked }))}
                      />
                      <span>{labelOf(v.name)}</span>
                    </label>
                  ) : (
                    <div key={v.name}>
                      {/* The field's technical name is for the template's author: a hover, not a line of the form. */}
                      <Label htmlFor={`wizard-var-${v.name}`} className="flex flex-wrap items-center gap-2" title={`{{${v.name}}}`}>
                        {labelOf(v.name)}
                        {v.required && v.default === undefined ? " *" : ""}
                        {v.default !== undefined && <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">{t("fromTemplate")}</span>}
                      </Label>
                      <Input
                        id={`wizard-var-${v.name}`}
                        className={cn(problemAt(`wizard-var-${v.name}`) && PROBLEM_FIELD)}
                        aria-invalid={Boolean(problemAt(`wizard-var-${v.name}`)) || undefined}
                        type={v.type === "number" ? "number" : v.type === "date" ? "date" : v.name.endsWith("_email") ? "email" : "text"}
                        value={typed[v.name] === undefined ? "" : String(typed[v.name])}
                        placeholder={v.default !== undefined ? String(v.default) : v.placeholder}
                        onChange={(e) =>
                          setTyped((x) => {
                            const raw = e.target.value
                            const next = { ...x }
                            if (raw === "") delete next[v.name]
                            else next[v.name] = v.type === "number" ? Number(raw) : raw
                            return next
                          })
                        }
                      />
                      {problemAt(`wizard-var-${v.name}`) && <FieldProblem text={problemAt(`wizard-var-${v.name}`)!} />}
                    </div>
                  ),
                )}
              </div>
            </>
          ) : null}
          {/* What is left is said at each field; here only how many, and the way to the first (owner 2026-12-09). */}
          {leftOn(3)}
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex justify-between gap-2">
            <Button variant="outline" onClick={() => setStep(2)}>
              <ArrowLeft className="mr-1 h-4 w-4" /> {t("back")}
            </Button>
            <Button onClick={() => goTo(4)} data-testid="wizard-to-check">
              {t("check")} <ArrowRight className="ml-1 h-4 w-4" />
            </Button>
          </div>
        </section>
      )}

      {/* ── 4. Check ────────────────────────────────────────────────── */}
      {step === 4 && (
        <section className="space-y-4 rounded-xl border bg-card p-4" data-testid="wizard-step-check">
          {previewBusy && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}
            </p>
          )}
          {preview && !previewBusy && (
            <>
              {edit && preview.edit && <EditPlan plan={preview.edit} kept={templateId === KEEP_TEXT} status={edit.status} />}
              {preview.warnings?.includes("TEMPLATE_NAMES_COMPANY_SIGNER") && (
                <div className="space-y-1.5 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-900/30 dark:text-amber-100" data-testid="wizard-warning-company-signer">
                  <p className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-4 w-4 shrink-0" /> {t("warnCompanySignerTitle")}
                  </p>
                  <p>{t("warnCompanySigner")}</p>
                  <p>
                    {t("warnCompanySignerFix")} <code className="rounded bg-background/70 px-1">{"{{counterparty_intro}}"}</code>
                    {" · "}
                    <code className="rounded bg-background/70 px-1">{"{{counterparty_fin}}"}</code>
                  </p>
                  {!noTemplate && !starterKey && (
                    <Link href={`/contracts/templates/${encodeURIComponent(templateId)}`} className="inline-block underline">
                      {t("warnCompanySignerOpen")}
                    </Link>
                  )}
                </div>
              )}
              {preview.company && (
                <p className="text-sm text-muted-foreground" data-testid="wizard-company-plan">
                  <Building2 className="mr-1 inline h-4 w-4" />
                  {preview.company.action === "create"
                    ? t("planCreate", { name: preview.company.name })
                    : preview.company.fields.length > 0
                      ? t("planUpdate", { name: preview.company.name, fields: preview.company.fields.map((f) => (BANK_FIELDS.includes(f as BankField) ? tb(f as BankField) : t(`field_${f}` as "field_voen"))).join(", ") })
                      : t("planKeep", { name: preview.company.name })}
                </p>
              )}
              {preview.contact && (
                <div className="space-y-1 text-sm text-muted-foreground" data-testid="wizard-contact-plan">
                  <p>
                    <UserRound className="mr-1 inline h-4 w-4" />
                    {preview.contact.action === "create"
                      ? t(preview.contact.fields.includes("document") ? "planContactCreateDoc" : "planContactCreate", { name: preview.contact.name })
                      : preview.contact.fields.length > 0
                        ? t("planContactUpdate", { name: preview.contact.name, fields: preview.contact.fields.map((f) => t(`contactField_${f}` as "contactField_phone")).join(", ") })
                        : t("planContactKeep", { name: preview.contact.name })}
                  </p>
                  <p>{t("personSigns", { name: preview.contact.name })}</p>
                </div>
              )}
              {preview.terms && (
                <p className="text-sm" data-testid="wizard-terms-summary">
                  <span className="font-medium">{`№ ${preview.terms.number}`}</span>
                  {" · "}
                  {preview.terms.endDate ? `${dayText(preview.terms.date)} — ${dayText(preview.terms.endDate)}` : `${dayText(preview.terms.date)} · ${t("termsNoEnd")}`}
                  {" · "}
                  {preview.terms.amount !== null ? `${amountText(preview.terms.amount)} ${preview.terms.currency}` : t("termsNoAmount")}
                  {preview.terms.autoRenew ? ` · ${t("autoRenewSummary", { months: preview.terms.autoRenew.months })}` : ""}
                </p>
              )}
              {preview.terms?.parts && payMode === "parts" && parts && (
                <PartsPlan figures={preview.terms.parts} currency={preview.terms.currency} draft={parts} />
              )}
              {numberTaken && (
                <p className="rounded-md bg-amber-50 p-2 text-sm text-amber-800 dark:bg-amber-900/30 dark:text-amber-200" data-testid="wizard-number-taken">
                  {t("errNumberTaken")}
                </p>
              )}
              <div className="rounded-lg border bg-background p-4">
                <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
                  <FileText className="h-4 w-4" /> {t("documentPreview")}
                </div>
                <div className="whitespace-pre-wrap break-words text-sm leading-relaxed" data-testid="wizard-document">
                  {preview.renderedBody}
                </div>
              </div>
              {preview.missing.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm" data-testid="wizard-check-missing">
                  <span className="font-medium text-destructive">{t("missingFields", { count: preview.missing.length, fields: preview.missing.map(labelOf).join(", ") })}</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-xs"
                    onClick={() => {
                      setTried((prev) => new Set([...prev, 3]))
                      setStep(3)
                      setJump(termTarget[preview.missing[0]] ?? `wizard-var-${preview.missing[0]}`)
                    }}
                  >
                    {t("problemsFirst")}
                  </Button>
                </div>
              )}
            </>
          )}
          {error && <p className="text-sm text-destructive" data-testid="wizard-error">{error}</p>}
          <div className="flex flex-wrap justify-between gap-2">
            <Button variant="outline" onClick={() => setStep(3)}>
              <ArrowLeft className="mr-1 h-4 w-4" /> {t("back")}
            </Button>
            {edit ? (
              <Hint text={preview?.edit && preview.edit.changes.length === 0 && !preview.edit.textChanged ? t("editNothing") : null} wrap>
                <Button
                  onClick={saveEdit}
                  disabled={
                    saving !== null ||
                    previewBusy ||
                    !preview ||
                    numberTaken ||
                    Boolean(partsBlocker && !edit.parts?.locked) ||
                    (preview?.missing.length ?? 0) > 0 ||
                    (preview?.edit ? preview.edit.changes.length === 0 && !preview.edit.textChanged : false)
                  }
                  data-testid="wizard-save-edit"
                >
                  {saving !== null && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                  {t("editSave")}
                </Button>
              </Hint>
            ) : (
            <div className="flex flex-wrap gap-2">
              <Hint text={t("saveDraftHint")} wrap>
                <Button variant="outline" onClick={() => create(false)} disabled={saving !== null || previewBusy || numberTaken || Boolean(partsBlocker) || (preview?.missing.length ?? 0) > 0} data-testid="wizard-save-draft">
                  {saving === "draft" && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                  {templateId === BLANK_TEMPLATE ? t("saveAndWrite") : t("saveDraft")}
                </Button>
              </Hint>
              {templateId !== BLANK_TEMPLATE && (
                <Hint text={t("sendApprovalHint")} wrap>
                  <Button onClick={() => create(true)} disabled={saving !== null || previewBusy || numberTaken || Boolean(partsBlocker) || (preview?.missing.length ?? 0) > 0} data-testid="wizard-send-approval">
                    {saving === "approve" && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                    {t("sendApproval")}
                  </Button>
                </Hint>
              )}
            </div>
            )}
          </div>
        </section>
      )}

      <RequisitesFromFileSheet
        open={fileOpen}
        onOpenChange={setFileOpen}
        subject={name.trim()}
        whose="theirs"
        fields={WIZARD_FILE_FIELDS}
        current={{ name, voen, address, director, ...bank }}
        onTake={takeFromFile}
      />
      <Sheet open={ourOpen} onOpenChange={setOurOpen}>
        <SheetContent side="right" closeLabel={tc("close")} className="flex w-full flex-col overflow-y-auto sm:max-w-lg" data-testid="wizard-our-sheet">
          <SheetHeader className="pr-10">
            <SheetTitle>{tr("title")}</SheetTitle>
            <p className="text-sm text-muted-foreground">{tr("sheetSubtitle")}</p>
          </SheetHeader>
          {ourOpen && (
            <OurRequisitesForm
              mode="sheet"
              onClose={() => setOurOpen(false)}
              onSaved={() => {
                setOurOpen(false)
                reloadOurSide()
              }}
            />
          )}
        </SheetContent>
      </Sheet>
      <LeaveGuardDialog guard={leaveGuard} />
    </div>
  )
}

/** Step 4 of an edit: what a save changes, was → now, and what it means for the text and the approval. */
function EditPlan({ plan, kept, status }: { plan: PreviewEdit; kept: boolean; status: string }) {
  const t = useTranslations("contractWizard")
  const label: Record<EditChange["field"], string> = {
    number: t("termNumber"),
    party: t("editParty"),
    template: t("editTemplate"),
    date: t("termDate"),
    endDate: t("termEndDate"),
    amount: t("termAmount"),
    currency: t("termCurrency"),
    autoRenew: t("editAutoRenew"),
    parts: t("editParts"),
    title: t("editTitleField"),
    notes: t("editNotes"),
  }
  const value = (change: EditChange, which: "was" | "now"): string => {
    const v = change[which]
    if (v === null || v === undefined || v === "") return t("editEmpty")
    switch (change.field) {
      case "date":
      case "endDate":
        return dayText(String(v))
      case "amount":
        return `${amountText(Number(v))} ${change.currency}`
      case "autoRenew":
        return t("autoRenewSummary", { months: Number(v) })
      case "parts": {
        const p = v as { oneTime: number; monthly: number }
        return t("editPartsValue", { oneTime: `${amountText(p.oneTime)} ${change.currency}`, monthly: `${amountText(p.monthly)} ${change.currency}` })
      }
      default:
        return String(v)
    }
  }
  const nothing = plan.changes.length === 0 && !plan.textChanged
  return (
    <div className="space-y-3" data-testid="wizard-edit-plan">
      <div className="rounded-lg border bg-background p-3">
        <p className="mb-2 text-sm font-semibold">{t("editWhatChanges")}</p>
        {nothing ? (
          <p className="text-sm text-muted-foreground" data-testid="wizard-edit-nothing">{t("editNothing")}</p>
        ) : (
          <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
            {plan.changes.map((change) => (
              <div key={change.field} className="contents" data-testid={`wizard-edit-change-${change.field}`}>
                <dt className="text-muted-foreground">{label[change.field]}</dt>
                <dd className="min-w-0 break-words">
                  {change.field !== "template" || change.was ? <span className="text-muted-foreground line-through">{value(change, "was")}</span> : null}
                  {change.field !== "template" || change.was ? " → " : ""}
                  <span className="font-medium">{value(change, "now")}</span>
                </dd>
              </div>
            ))}
            {(plan.textChanged || kept) && (
              <div className="contents" data-testid="wizard-edit-change-text">
                <dt className="text-muted-foreground">{t("editText")}</dt>
                <dd className="font-medium">{plan.textChanged ? t("editTextRebuilt") : t("editTextKept")}</dd>
              </div>
            )}
          </dl>
        )}
      </div>
      {plan.textChanged && plan.handEdited && (
        <div className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-900/30 dark:text-amber-100" data-testid="wizard-edit-hand-edited">
          <p className="flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0" /> {t("editHandEditedTitle")}
          </p>
          <p>{t("editHandEdited")}</p>
        </div>
      )}
      {kept && plan.changes.some((c) => ["number", "date", "endDate", "amount", "currency", "party", "parts", "autoRenew"].includes(c.field)) && (
        <p className="rounded-md bg-muted/50 p-2.5 text-sm" data-testid="wizard-edit-kept-note">{t("editKeptNote")}</p>
      )}
      {plan.returnsToDraft && (
        <p className="rounded-md border border-amber-300 bg-amber-50 p-2.5 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-900/30 dark:text-amber-100" data-testid="wizard-edit-back-to-draft">
          {status === "approved" ? t("editBackToDraftApproved") : t("editBackToDraftPending")}
        </p>
      )}
    </div>
  )
}

/** Step 4: what is made together with a contract in two parts — Əlavə №1, as the server counted it. */
function PartsPlan({ figures, currency, draft }: { figures: PreviewParts; currency: string; draft: PartsDraft }) {
  const tp = useTranslations("contractParts")
  const m = (n: number) => `${amountText(n)} ${currency}`
  const input = partsInputOf(draft)
  const when = (trigger: StageTrigger, event: string | null) =>
    trigger === "signed" ? tp("planWhenSigned") : trigger === "act" ? tp("planWhenAct") : tp("planWhenEvent", { event: event ?? "" })
  const hasOneTime = input.oneTime.lines.length > 0
  const hasMonthly = input.monthly.lines.length > 0
  return (
    <div className="space-y-1.5 rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm" data-testid="wizard-parts-plan">
      <p className="font-semibold">{tp("planTitle")}</p>
      <p>{tp("planProtocol")}</p>
      <ul className="list-disc space-y-0.5 pl-5">
        {hasOneTime && <li>{tp("planOneTime", { amount: m(figures.oneTime.totalAmount) })}</li>}
        {hasMonthly && <li>{tp("planMonthly", { amount: m(figures.monthly.totalAmount), day: input.monthly.billingDay, count: figures.invoices.count })}</li>}
        {hasOneTime && input.oneTime.stages.length > 0 && (
          <li>
            {tp("planStages", {
              stages: input.oneTime.stages.map((s) => tp("planStage", { percent: String(s.percent).replace(".", ","), when: when(s.trigger, s.eventText ?? null) })).join(", "),
            })}
          </li>
        )}
      </ul>
      <p className="text-muted-foreground">{tp("planNext")}</p>
    </div>
  )
}

/** The page around the wizard: back to the list, the title, one line on what happens. */
/** «Müqaviləni dəyiş» — the contract's edit: the same steps as «Новый договор», with what it already has. */
export function ContractEditScreen({ contractId }: { contractId: string }) {
  const t = useTranslations("contractWizard")
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button asChild variant="ghost" size="sm">
          <Link href={`/contracts/${contractId}`}>
            <ArrowLeft className="mr-1 h-4 w-4" /> {t("editBackToContract")}
          </Link>
        </Button>
        <HelpButton slug="contracts" variant="label" />
      </div>
      <ContractWizard dealId={null} contractId={contractId} />
    </div>
  )
}

export function ContractWizardScreen({
  dealId,
  companyId = null,
  contactId = null,
  templateId = null,
  requestId = null,
}: {
  dealId: string | null
  companyId?: string | null
  contactId?: string | null
  templateId?: string | null
  requestId?: string | null
}) {
  const t = useTranslations("contractWizard")
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button asChild variant="ghost" size="sm">
          <Link href="/contracts">
            <ArrowLeft className="mr-1 h-4 w-4" /> {t("backToList")}
          </Link>
        </Button>
      </div>
      <div>
        <h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight">
          {t("title")}
          <HelpButton slug="contracts" variant="label" />
        </h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>
      <ContractWizard dealId={dealId} companyId={companyId} contactId={contactId} templateId={templateId} requestId={requestId} />
    </div>
  )
}
