"use client"

/**
 * A price protocol (Əlavə №N) or an acceptance act (Akt №N) of a contract
 * (src/lib/clm/contract-documents.ts): its lines, VAT and totals, the PDF.
 * A draft is edited here; once it went for signing it only reads.
 *
 * A protocol may be split into one-time and monthly services and carry a payment schedule
 * (owner 2026-12-02, «Протокол и оплаты»; src/lib/clm/payment-schedule.ts): edited with the
 * draft, and once signed each share is invoiced from here (contract-payment-schedule.tsx).
 *
 * An amendment (Əlavə razılaşma №N) has its own page (contract-amendment-editor.tsx).
 */
import { Fragment, useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, FileDown, Loader2, Plus, Search, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Hint } from "@/components/hint"
import { CancelDocumentDialog } from "@/components/contracts/cancel-document-dialog"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { ContractDocumentSigning } from "@/components/contracts/contract-document-signing"
import { documentTotals, lineAmount, moneyText, typedNumber } from "@/lib/clm/contract-documents"
import { FieldProblem, PROBLEM_FIELD, jumpToProblem } from "@/components/contracts/field-problem"
import { DEFAULT_PAYMENT_DAYS, scheduleProblem, sectionTotals, type LineSection } from "@/lib/clm/payment-schedule"
import {
  PaymentSchedulePanel,
  ScheduleEditor,
  newStageKey,
  paymentDaysValue,
  type EditStage,
  type ScheduleView,
} from "@/components/contracts/contract-payment-schedule"
import { ContractAmendmentEditor, type AmendmentDocData } from "@/components/contracts/contract-amendment-editor"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { cn } from "@/lib/utils"

interface EditLine {
  key: string
  productId: string | null
  name: string
  unit: string
  quantity: string
  unitPrice: string
  /** A protocol in sections: one-time or monthly; null — no sections. */
  section: LineSection | null
}
interface Doc {
  id: string
  kind: "price_protocol" | "acceptance_act" | "amendment"
  number: number
  status: "draft" | "in_signing" | "signed" | "cancelled"
  documentDate: string
  validFrom: string | null
  validTo: string | null
  currency: string
  vatRate: number
  note: string | null
  invoice: { id: string; invoiceNumber: string } | null
  contract: { id: string; contractNumber: string; title: string; status?: string }
  lines: Array<{ productId: string | null; name: string; unit: string | null; quantity: number | null; unitPrice: number; section?: LineSection | null }>
  billingDay?: number | null
  paymentDays?: number
  /** A protocol in sections: each section's discount, percent (src/lib/clm/payment-schedule.ts). */
  oneTimeDiscountPct?: number | null
  monthlyDiscountPct?: number | null
  schedule?: ScheduleView | null
  /** A protocol a signed amendment made. */
  amendment?: { id: string; number: number } | null
  paperSigned?: { signedAt: string; scan: { fileName: string; originalName: string } | null } | null
}
interface Product { id: string; name: string; unit: string | null; price: number }

const isoDay = (iso: string | null) => (iso ? iso.slice(0, 10) : "")
let keySeq = 0
const nextKey = () => `l${++keySeq}`
const toEdit = (l: Doc["lines"][number]): EditLine => ({
  key: nextKey(),
  productId: l.productId,
  name: l.name,
  unit: l.unit ?? "",
  quantity: l.quantity === null ? "" : String(l.quantity),
  unitPrice: String(l.unitPrice),
  section: l.section ?? null,
})
/** A cell's number as typed — «3 441,47» and «1.200,50» read too; NaN — not a number (the cell says so). */
const num = (s: string) => typedNumber(s)
/** A cell's number for the sums: one that cannot be read counts as nothing, so the sums never read «NaN». */
const readable = (n: number | null) => (n === null || Number.isNaN(n) ? null : n)

export function ContractDocumentEditor({ contractId, docId }: { contractId: string; docId: string }) {
  const t = useTranslations("contractDocuments")
  // the product catalog is Finance's (`/api/v1/products`, pricing): without it a line is typed by hand (audit 2026-12-03)
  const catalogOn = useOrgModules().has("finance")
  const locale = useLocale()
  const router = useRouter()
  const [doc, setDoc] = useState<Doc | null>(null)
  const [missing, setMissing] = useState(false)
  const [lines, setLines] = useState<EditLine[]>([])
  const [documentDate, setDocumentDate] = useState("")
  const [validFrom, setValidFrom] = useState("")
  const [validTo, setValidTo] = useState("")
  const [vatRate, setVatRate] = useState("0.18")
  const [note, setNote] = useState("")
  const [dirty, setDirty] = useState(false)
  // Typed lines and prices are not lost to a stray click on «← договор» or the menu (audit 2026-12-05).
  const leaveGuard = useLeaveGuard(dirty)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  // «Yadda saxla» was pressed with something to fix: from then on every such cell says what it lacks
  const [tried, setTried] = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [search, setSearch] = useState("")
  const [products, setProducts] = useState<Product[]>([])
  const [stages, setStages] = useState<EditStage[]>([])
  const [billingDay, setBillingDay] = useState<number | null>(null)
  const [paymentDays, setPaymentDays] = useState(String(DEFAULT_PAYMENT_DAYS))
  // Each section's own discount, as a quote's block has (owner 2026-12-08): a row of its own in Əlavə №1.
  const [discounts, setDiscounts] = useState<Record<LineSection, string>>({ one_time: "", monthly: "" })
  const ts = useTranslations("contractSchedule")

  const load = useCallback(async () => {
    const res = await fetch(`/api/v1/contracts/${encodeURIComponent(contractId)}/documents/${encodeURIComponent(docId)}`).catch(() => null)
    const json = res?.ok ? await res.json().catch(() => null) : null
    if (!json?.success) {
      setMissing(true)
      return
    }
    const d = json.data as Doc
    setDoc(d)
    setLines(d.lines.map(toEdit))
    setDocumentDate(isoDay(d.documentDate))
    setValidFrom(isoDay(d.validFrom))
    setValidTo(isoDay(d.validTo))
    setVatRate(String(d.vatRate))
    setNote(d.note ?? "")
    setStages((d.schedule?.stages ?? []).map((s) => ({ key: newStageKey(), percent: String(s.percent), trigger: s.trigger, eventText: s.eventText ?? "" })))
    setBillingDay(d.billingDay ?? null)
    setPaymentDays(String(d.paymentDays ?? DEFAULT_PAYMENT_DAYS))
    setDiscounts({
      one_time: d.oneTimeDiscountPct ? String(d.oneTimeDiscountPct).replace(".", ",") : "",
      monthly: d.monthlyDiscountPct ? String(d.monthlyDiscountPct).replace(".", ",") : "",
    })
    setDirty(false)
  }, [contractId, docId])
  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!catalogOpen) return
    const handle = setTimeout(() => {
      fetch(`/api/v1/products?active=1&search=${encodeURIComponent(search)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => setProducts(((json?.data ?? []) as Product[]).slice(0, 20)))
        .catch(() => setProducts([]))
    }, 250)
    return () => clearTimeout(handle)
  }, [catalogOpen, search])

  const editable = doc?.status === "draft"
  const protocol = doc?.kind === "price_protocol"
  const parsedLines = useMemo(
    () => lines.map((l) => ({ quantity: readable(num(l.quantity)), unitPrice: readable(num(l.unitPrice)) ?? 0, section: l.section })),
    [lines],
  )
  const totals = documentTotals(parsedLines, Number(vatRate) || 0)
  const sectioned = protocol && lines.some((l) => l.section)
  const discountOf = (text: string) => (text.trim() === "" ? 0 : Number(text.replace(",", ".")))
  const discountBad = (text: string) => {
    const pct = discountOf(text)
    return !Number.isFinite(pct) || pct < 0 || pct > 100
  }
  const bySection = sectionTotals(parsedLines, Number(vatRate) || 0, {
    one_time: discountBad(discounts.one_time) ? 0 : discountOf(discounts.one_time),
    monthly: discountBad(discounts.monthly) ? 0 : discountOf(discounts.monthly),
  })
  const scheduleStages = stages.map((s) => ({ percent: Number(s.percent.replace(",", ".")), trigger: s.trigger, eventText: s.eventText }))
  const schedule = protocol ? scheduleProblem(scheduleStages, parsedLines) : null
  const badDays = protocol && billingDay !== null && paymentDaysValue(paymentDays) === null
  // What keeps the document from saving, cell by cell (owner 2026-12-09: Əlavə №2 would not save and nothing said
  // why — «Yadda saxla» was simply grey). A number that cannot be read is said at once; an empty cell — after the
  // first «Yadda saxla», as «Новый договор» does.
  const lineProblem = (l: EditLine) => ({
    name: !l.name.trim() ? (tried ? t("problemName") : null) : null,
    quantity: Number.isNaN(num(l.quantity)) ? t("problemNumber") : !protocol && num(l.quantity) === null ? (tried ? t("problemQuantity") : null) : null,
    price: Number.isNaN(num(l.unitPrice)) ? t("problemNumber") : null,
  })
  const problems: string[] = [
    ...lines.flatMap((l) => {
      const p = {
        name: !l.name.trim(),
        quantity: Number.isNaN(num(l.quantity)) || (!protocol && num(l.quantity) === null),
        price: Number.isNaN(num(l.unitPrice)),
      }
      return (["name", "quantity", "price"] as const).filter((field) => p[field]).map((field) => `doc-line-${l.key}-${field}`)
    }),
    ...(sectioned ? (["one_time", "monthly"] as const).filter((section) => discountBad(discounts[section])).map((section) => `doc-discount-${section}`) : []),
    ...(schedule ? ["schedule-editor"] : []),
    ...(badDays ? ["schedule-payment-days"] : []),
  ]
  const trySave = () => {
    if (problems.length > 0) {
      setTried(true)
      jumpToProblem(problems[0])
      return
    }
    void save()
  }
  const setSectioned = (on: boolean) => {
    setLines((ls) => ls.map((l) => ({ ...l, section: on ? l.section ?? "one_time" : null })))
    if (!on) setBillingDay(null)
    setDirty(true)
    setSaved(false)
  }
  const scheduleChange = <T,>(set: (v: T) => void) => (v: T) => {
    set(v)
    setDirty(true)
    setSaved(false)
  }

  const change = (key: string, field: Exclude<keyof EditLine, "section">, value: string) => {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, [field]: value } : l)))
    setDirty(true)
    setSaved(false)
  }

  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/v1/contracts/${encodeURIComponent(contractId)}/documents/${encodeURIComponent(docId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          documentDate,
          ...(protocol ? { validFrom: validFrom || null, validTo: validTo || null } : {}),
          vatRate: Number(vatRate) || 0,
          note: note.trim() || null,
          lines: lines.map((l) => ({
            productId: l.productId,
            name: l.name.trim(),
            unit: l.unit.trim() || null,
            quantity: num(l.quantity),
            unitPrice: num(l.unitPrice) ?? 0,
            ...(protocol ? { section: sectioned ? l.section ?? "one_time" : null } : {}),
          })),
          ...(protocol
            ? {
                stages: scheduleStages.map((s) => ({ percent: s.percent, trigger: s.trigger, eventText: s.trigger === "event" ? s.eventText.trim() || null : null })),
                billingDay: sectioned && lines.some((l) => l.section === "monthly") ? billingDay : null,
                paymentDays: paymentDaysValue(paymentDays) ?? DEFAULT_PAYMENT_DAYS,
                discounts: sectioned
                  ? { one_time: discountOf(discounts.one_time), monthly: discountOf(discounts.monthly) }
                  : { one_time: 0, monthly: 0 },
              }
            : {}),
        }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        const code = String(json?.code ?? "")
        setError(
          code === "NOT_DRAFT" ? t("errNotDraft")
          : code === "INVALID_PERIOD" ? t("errPeriod")
          : ["TOO_MANY_STAGES", "STAGE_PERCENT", "STAGE_EVENT", "STAGES_SUM", "NO_ONE_TIME_LINES"].includes(code) ? ts(`err_${code}`)
          : t("errSave"),
        )
        return
      }
      setDirty(false)
      setSaved(true)
      await load()
      setSaved(true)
    } catch {
      // no answer at all (the network): the form stays as typed and says so
      setError(t("errSave"))
    } finally {
      setSaving(false)
    }
  }

  if (missing) return <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">{t("notFound")}</div>
  if (!doc) {
    return (
      <div className="flex items-center gap-2 rounded-lg border bg-card p-6 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}
      </div>
    )
  }

  if (doc.kind === "amendment") return <ContractAmendmentEditor contractId={contractId} doc={doc as unknown as AmendmentDocData} onReload={load} />

  const title = protocol ? `${t("annex", { n: doc.number })} · ${t("protocolTitle")}` : `${t("actTitle", { n: doc.number })}`
  const pdfUrl = `/api/v1/contracts/${encodeURIComponent(contractId)}/documents/${encodeURIComponent(docId)}/pdf?lang=${locale === "ru" || locale === "en" ? locale : "az"}`

  return (
    <div className="space-y-4" data-testid="contract-document-editor">
      {/* A plain link, not a one-line button: the number and title of a contract are longer than a phone. */}
      <Link href={`/contracts/${contractId}`} className="flex w-fit max-w-full items-start gap-1 rounded-md px-2 py-1 text-sm font-medium hover:bg-muted">
        <ArrowLeft className="mt-0.5 h-4 w-4 shrink-0" />
        <span className="min-w-0 break-words">{`${doc.contract.contractNumber} · ${doc.contract.title}`}</span>
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium" data-testid="document-status">
          {t(`status_${doc.status}`)}
        </span>
      </div>
      {!protocol && doc.invoice && (
        <p className="text-sm text-muted-foreground">
          {t("actFromInvoice")}{" "}
          <Link href={`/invoices/${doc.invoice.id}`} className="font-medium text-foreground underline">
            {doc.invoice.invoiceNumber}
          </Link>
        </p>
      )}
      {protocol && <p className="text-sm text-muted-foreground">{t("protocolExplain")}</p>}
      {protocol && doc.amendment && (
        <p className="text-sm" data-testid="protocol-from-amendment">
          {t("fromAmendmentLine")}{" "}
          <Link href={`/contracts/${contractId}/documents/${doc.amendment.id}`} className="font-medium underline">
            {t("amendmentN", { n: doc.amendment.number })}
          </Link>
        </p>
      )}

      <section className="space-y-4 rounded-xl border bg-card p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <Label htmlFor="doc-date">{t("documentDate")}</Label>
            <Input id="doc-date" type="date" value={documentDate} disabled={!editable} onChange={(e) => { setDocumentDate(e.target.value); setDirty(true) }} />
          </div>
          {protocol && (
            <>
              <div>
                <Label htmlFor="doc-from">{t("validFrom")}</Label>
                <Input id="doc-from" type="date" value={validFrom} disabled={!editable} onChange={(e) => { setValidFrom(e.target.value); setDirty(true) }} />
              </div>
              <div>
                <Label htmlFor="doc-to">{t("validTo")}</Label>
                <Input id="doc-to" type="date" value={validTo} disabled={!editable} onChange={(e) => { setValidTo(e.target.value); setDirty(true) }} />
              </div>
            </>
          )}
          <div>
            <Label htmlFor="doc-vat">{t("vat")}</Label>
            <Select id="doc-vat" value={vatRate} disabled={!editable} onChange={(e) => { setVatRate(e.target.value); setDirty(true) }}>
              <option value="0.18">18%</option>
              <option value="0">{t("noVat")}</option>
              {!["0.18", "0"].includes(vatRate) && <option value={vatRate}>{`${Math.round(Number(vatRate) * 10000) / 100}%`}</option>}
            </Select>
          </div>
        </div>

        {protocol && (editable || sectioned) && (
          <label className="flex items-start gap-2 text-sm" data-testid="sections-toggle">
            <input type="checkbox" className="mt-0.5" checked={sectioned} disabled={!editable} onChange={(e) => setSectioned(e.target.checked)} />
            <span>
              <span className="font-medium">{ts("sectionsToggle")}</span>
              <span className="block text-xs text-muted-foreground">{ts("sectionsHint")}</span>
            </span>
          </label>
        )}

        {/* From `md` up a table. On a phone the same rows are cards — the name across the card, unit,
            quantity and price in one row, the amount under them — so nothing is moved sideways to be
            filled in (owner 2026-12-01, mock «Договоры на телефоне»). One set of inputs for both. */}
        <div className="overflow-x-auto rounded-md border max-md:overflow-visible max-md:border-0">
          <table className="w-full min-w-[640px] text-sm max-md:block max-md:min-w-0" data-testid="document-lines">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground max-md:hidden">
              <tr>
                <th className="w-8 px-2 py-2">№</th>
                <th className="px-2 py-2">{t("colName")}</th>
                <th className="w-24 px-2 py-2">{t("colUnit")}</th>
                <th className="w-28 px-2 py-2 text-right">{protocol ? t("colQuantityOptional") : t("colQuantity")}</th>
                <th className="w-32 px-2 py-2 text-right">{t("colPrice")}</th>
                <th className="w-32 px-2 py-2 text-right">{t("colAmount")}</th>
                {editable && <th className="w-10" />}
              </tr>
            </thead>
            <tbody className="max-md:block max-md:space-y-2">
              {(sectioned
                ? (["one_time", "monthly"] as const).map((section) => ({ section, rows: lines.filter((l) => (l.section ?? "one_time") === section) })).filter((g) => g.rows.length > 0)
                : [{ section: null, rows: lines }]
              ).map((group) => (
                <Fragment key={group.section ?? "all"}>
                {group.section && (
                  <tr className="border-t bg-muted/30 max-md:block max-md:rounded-lg max-md:border-0 max-md:bg-transparent" data-testid={`section-${group.section}`}>
                    <td colSpan={7} className="px-2 py-1.5 text-xs font-bold uppercase tracking-wide text-muted-foreground max-md:block max-md:px-0">{ts(`section_${group.section}`)}</td>
                  </tr>
                )}
                {group.rows.map((l) => {
                  const i = lines.indexOf(l)
                  const problem = editable ? lineProblem(l) : { name: null, quantity: null, price: null }
                  return (
                <tr key={l.key} className="border-t align-top max-md:grid max-md:grid-cols-3 max-md:gap-x-2 max-md:gap-y-1.5 max-md:rounded-lg max-md:border max-md:p-3">
                  <td className="px-2 py-2 text-muted-foreground max-md:col-span-2 max-md:self-center max-md:p-0 max-md:text-xs max-md:font-bold max-md:uppercase">
                    <span className="md:hidden">№ </span>{i + 1}
                  </td>
                  <td className="px-2 py-1.5 max-md:col-span-3 max-md:p-0">
                    <span className="mb-1 block text-xs text-muted-foreground md:hidden" aria-hidden>{t("colName")}</span>
                    <Input
                      id={`doc-line-${l.key}-name`}
                      aria-label={t("colName")}
                      value={l.name}
                      disabled={!editable}
                      aria-invalid={Boolean(problem.name)}
                      className={problem.name ? PROBLEM_FIELD : undefined}
                      onChange={(e) => change(l.key, "name", e.target.value)}
                    />
                    {problem.name && <FieldProblem text={problem.name} testId={`doc-line-${i + 1}-name-problem`} />}
                    {sectioned && editable && (
                      <label className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                        {ts("sectionOf")}
                        {/* A plain select: the form's Select is a full-height field, too much under every line. */}
                        <select
                          aria-label={ts("sectionOf")}
                          className="h-7 rounded-md border border-input bg-card px-1.5 text-xs text-foreground"
                          value={l.section ?? "one_time"}
                          onChange={(e) => { setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, section: e.target.value as LineSection } : x))); setDirty(true); setSaved(false) }}
                        >
                          <option value="one_time">{ts("option_one_time")}</option>
                          <option value="monthly">{ts("option_monthly")}</option>
                        </select>
                      </label>
                    )}
                  </td>
                  {/* Unit, quantity and price: a label that wraps («Miqdar (istəyə bağlı)») keeps the three fields on one line at the bottom. */}
                  <td className="px-2 py-1.5 max-md:flex max-md:flex-col max-md:justify-end max-md:p-0">
                    <span className="mb-1 block text-xs text-muted-foreground md:hidden" aria-hidden>{t("colUnit")}</span>
                    <Input aria-label={t("colUnit")} value={l.unit} disabled={!editable} onChange={(e) => change(l.key, "unit", e.target.value)} />
                  </td>
                  <td className="px-2 py-1.5 max-md:flex max-md:flex-col max-md:justify-end max-md:p-0">
                    <span className="mb-1 block text-xs leading-tight text-muted-foreground md:hidden" aria-hidden>{protocol ? t("colQuantityOptional") : t("colQuantity")}</span>
                    <Input
                      id={`doc-line-${l.key}-quantity`}
                      aria-label={t("colQuantity")}
                      inputMode="decimal"
                      className={cn("text-right", problem.quantity && PROBLEM_FIELD)}
                      value={l.quantity}
                      disabled={!editable}
                      aria-invalid={Boolean(problem.quantity)}
                      onChange={(e) => change(l.key, "quantity", e.target.value)}
                    />
                    {problem.quantity && <FieldProblem text={problem.quantity} testId={`doc-line-${i + 1}-quantity-problem`} />}
                  </td>
                  <td className="px-2 py-1.5 max-md:flex max-md:flex-col max-md:justify-end max-md:p-0">
                    <span className="mb-1 block text-xs text-muted-foreground md:hidden" aria-hidden>{t("colPrice")}</span>
                    <Input
                      id={`doc-line-${l.key}-price`}
                      aria-label={t("colPrice")}
                      inputMode="decimal"
                      className={cn("text-right", problem.price && PROBLEM_FIELD)}
                      value={l.unitPrice}
                      disabled={!editable}
                      aria-invalid={Boolean(problem.price)}
                      onChange={(e) => change(l.key, "unitPrice", e.target.value)}
                    />
                    {problem.price && <FieldProblem text={problem.price} testId={`doc-line-${i + 1}-price-problem`} />}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums max-md:col-span-3 max-md:flex max-md:items-baseline max-md:justify-between max-md:p-0 max-md:font-semibold">
                    <span className="text-xs font-normal text-muted-foreground md:hidden" aria-hidden>{t("colAmount")}</span>
                    {readable(num(l.quantity)) === null ? "—" : moneyText(lineAmount({ quantity: readable(num(l.quantity)), unitPrice: readable(num(l.unitPrice)) ?? 0 }))}
                  </td>
                  {editable && (
                    <td className="px-1 py-1.5 max-md:col-start-3 max-md:row-start-1 max-md:justify-self-end max-md:p-0">
                      <Hint text={t("removeLine")}>
                        <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={t("removeLine")} onClick={() => { setLines((ls) => ls.filter((x) => x.key !== l.key)); setDirty(true) }}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </Hint>
                    </td>
                  )}
                </tr>
                  )
                })}
                </Fragment>
              ))}
              {lines.length === 0 && (
                <tr className="max-md:block">
                  <td colSpan={7} className="px-3 py-6 text-center text-sm text-muted-foreground max-md:block max-md:rounded-lg max-md:border">
                    {t("noLines")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {editable && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => { setLines((ls) => [...ls, { key: nextKey(), productId: null, name: "", unit: "", quantity: protocol ? "" : "1", unitPrice: "0", section: sectioned ? "one_time" : null }]); setDirty(true) }} data-testid="add-line">
              <Plus className="mr-1 h-4 w-4" /> {t("addLine")}
            </Button>
            {sectioned && (
              <Button variant="outline" size="sm" onClick={() => { setLines((ls) => [...ls, { key: nextKey(), productId: null, name: "", unit: "", quantity: "1", unitPrice: "0", section: "monthly" }]); setDirty(true) }} data-testid="add-monthly-line">
                <Plus className="mr-1 h-4 w-4" /> {ts("addMonthlyLine")}
              </Button>
            )}
            {catalogOn && (
              <Button variant="outline" size="sm" onClick={() => setCatalogOpen((o) => !o)} data-testid="add-from-catalog">
                <Search className="mr-1 h-4 w-4" /> {t("addFromCatalog")}
              </Button>
            )}
          </div>
        )}
        {editable && catalogOn && catalogOpen && (
          <div className="space-y-2 rounded-md border p-3" data-testid="catalog-picker">
            <div className="flex items-center gap-2">
              <Input autoFocus placeholder={t("catalogSearch")} value={search} onChange={(e) => setSearch(e.target.value)} />
              <Button variant="ghost" size="icon" aria-label={t("close")} onClick={() => setCatalogOpen(false)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <ul className="divide-y text-sm">
              {products.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left hover:bg-muted"
                    onClick={() => {
                      setLines((ls) => [...ls, { key: nextKey(), productId: p.id, name: p.name, unit: p.unit ?? "", quantity: protocol ? "" : "1", unitPrice: String(p.price ?? 0), section: sectioned ? "one_time" : null }])
                      setDirty(true)
                    }}
                  >
                    <span>{p.name}</span>
                    <span className="tabular-nums text-muted-foreground">{moneyText(Number(p.price) || 0)}</span>
                  </button>
                </li>
              ))}
              {products.length === 0 && <li className="px-2 py-1.5 text-muted-foreground">{t("catalogEmpty")}</li>}
            </ul>
          </div>
        )}

        {sectioned ? (
          <dl className="ml-auto grid w-full max-w-sm grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 text-sm" data-testid="document-totals">
            {(["one_time", "monthly"] as const)
              .filter((section) => lines.some((l) => (l.section ?? "one_time") === section))
              .map((section) => {
                const figures = bySection[section]
                return (
                  <Fragment key={section}>
                    <dt className="text-muted-foreground">
                      <label htmlFor={`doc-discount-${section}`}>{ts(section === "monthly" ? "discountMonthly" : "discountOneTime")}</label>
                    </dt>
                    <dd className="text-right">
                      <Input
                        id={`doc-discount-${section}`}
                        className={cn("ml-auto h-8 w-20 text-right tabular-nums", discountBad(discounts[section]) && PROBLEM_FIELD)}
                        inputMode="decimal"
                        placeholder="0"
                        value={discounts[section]}
                        disabled={!editable}
                        aria-invalid={discountBad(discounts[section])}
                        onChange={(e) => {
                          setDiscounts((d) => ({ ...d, [section]: e.target.value }))
                          setDirty(true)
                          setSaved(false)
                        }}
                        data-testid={`document-discount-${section}`}
                      />
                      {discountBad(discounts[section]) && <FieldProblem text={t("problemDiscount")} testId={`document-discount-${section}-problem`} />}
                    </dd>
                    {figures.discount > 0 && (
                      <>
                        <dt className="text-muted-foreground">{ts("discountRow", { pct: String(figures.discountPct).replace(".", ",") })}</dt>
                        <dd className="text-right tabular-nums text-muted-foreground">{`-${moneyText(figures.discount)} ${doc.currency}`}</dd>
                      </>
                    )}
                    <dt className="font-semibold">{ts(section === "monthly" ? "totalMonthly" : "totalOneTime")}</dt>
                    <dd className="text-right font-semibold tabular-nums" data-testid={`document-total-${section}`}>{`${moneyText(figures.totalAmount)} ${doc.currency}`}</dd>
                  </Fragment>
                )
              })}
            <dd className="col-span-2 text-right text-xs text-muted-foreground">{ts("totalsWithVat", { rate: Math.round((Number(vatRate) || 0) * 10000) / 100 })}</dd>
          </dl>
        ) : (
          <dl className="ml-auto grid w-full max-w-xs grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm" data-testid="document-totals">
            <dt className="text-muted-foreground">{t("subtotal")}</dt>
            <dd className="text-right tabular-nums">{`${moneyText(totals.subtotal)} ${doc.currency}`}</dd>
            <dt className="text-muted-foreground">{t("vatAmount")}</dt>
            <dd className="text-right tabular-nums">{`${moneyText(totals.vatAmount)} ${doc.currency}`}</dd>
            <dt className="font-semibold">{t("total")}</dt>
            <dd className="text-right font-semibold tabular-nums">{`${moneyText(totals.totalAmount)} ${doc.currency}`}</dd>
          </dl>
        )}

        {protocol && doc.status !== "signed" && doc.status !== "cancelled" && (
          <ScheduleEditor
            editable={editable}
            stages={stages}
            onStages={scheduleChange(setStages)}
            oneTime={bySection.one_time}
            currency={doc.currency}
            hasMonthly={sectioned && lines.some((l) => l.section === "monthly")}
            billingDay={billingDay}
            onBillingDay={scheduleChange(setBillingDay)}
            paymentDays={paymentDays}
            onPaymentDays={scheduleChange(setPaymentDays)}
            daysProblem={badDays ? t("problemDays") : null}
          />
        )}
        {editable && schedule && stages.length > 0 && (
          <p className="text-sm text-destructive" data-testid="schedule-problem">{ts(`err_${schedule}`)}</p>
        )}

        <div>
          <Label htmlFor="doc-note">{t("note")}</Label>
          <Input id="doc-note" value={note} disabled={!editable} onChange={(e) => { setNote(e.target.value); setDirty(true) }} />
        </div>
      </section>

      {error && <p className="text-sm text-destructive" data-testid="document-error">{error}</p>}
      {saved && !dirty && <p className="text-sm text-emerald-700 dark:text-emerald-300">{t("saved")}</p>}

      <div className="flex flex-wrap justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <Hint text={t("pdfHint")}>
            <Button variant="outline" onClick={() => window.open(pdfUrl, "_blank")} data-testid="document-pdf">
              <FileDown className="mr-1 h-4 w-4" /> PDF
            </Button>
          </Hint>
          {editable && (
            <Hint text={t("cancelDocHint")}>
              <Button variant="outline" onClick={() => setConfirmCancel(true)} data-testid="document-cancel">
                {t("cancelDoc")}
              </Button>
            </Hint>
          )}
        </div>
        {editable && (
          <div className="flex flex-wrap items-center justify-end gap-3">
            {tried && problems.length > 0 && (
              <span className="flex items-center gap-2 text-sm font-medium text-destructive" data-testid="document-problems">
                {t("problemsLeft", { count: problems.length })}
                <button type="button" className="underline underline-offset-2" onClick={() => jumpToProblem(problems[0])}>
                  {t("problemsFirst")}
                </button>
              </span>
            )}
            {/* Never grey for a mistake: the press shows the cell to fix. Grey only with nothing to save. */}
            <Hint text={dirty ? null : t("nothingToSave")} wrap>
              <Button onClick={trySave} disabled={saving || !dirty} data-testid="document-save">
                {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                {t("save")}
              </Button>
            </Hint>
          </div>
        )}
      </div>

      {protocol && doc.status === "signed" && doc.schedule && (
        <PaymentSchedulePanel
          contractId={contractId}
          docId={docId}
          schedule={doc.schedule}
          currency={doc.currency}
          canInvoice={doc.schedule.canInvoice === true}
          onChanged={() => void load()}
        />
      )}

      {doc.status !== "cancelled" && (
        <ContractDocumentSigning
          contractId={contractId}
          docId={docId}
          status={doc.status}
          hasLines={doc.lines.length > 0}
          unsaved={dirty}
          paperSigned={doc.paperSigned ?? null}
          onChanged={() => void load()}
        />
      )}

      <CancelDocumentDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        onConfirm={async () => {
          const res = await fetch(`/api/v1/contracts/${encodeURIComponent(contractId)}/documents/${encodeURIComponent(docId)}`, { method: "DELETE" }).catch(() => null)
          if (!res?.ok) throw new Error("not cancelled")
          router.push(`/contracts/${contractId}`)
        }}
      />
      <LeaveGuardDialog guard={leaveGuard} />
    </div>
  )
}
