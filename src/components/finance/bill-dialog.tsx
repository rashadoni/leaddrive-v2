"use client"

/**
 * A supplier's bill: one window to enter it and to correct it (owner 2026-12-14, «Да, начни»). Until then a bill could
 * only be entered — as text, without a currency, a date or the bill itself — and a mistake in it was for ever.
 *
 * What is missing or refused is said at the field, and the button always answers. A new bill is saved first and its
 * files go after it: when a file is not taken, the window stays on the bill already saved and says which file.
 */
import { useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { ExternalLink, FileText, Paperclip, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { CompanyPicker } from "@/components/companies/company-picker"
import { FieldProblem, PROBLEM_FIELD, jumpToProblem } from "@/components/contracts/field-problem"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { typedNumber } from "@/lib/clm/contract-documents"
import { CURRENCY_SYMBOLS, getCurrencySymbol } from "@/lib/currency"
import { BILL_FILE_ACCEPT, BILL_FILES_MAX, REFUSED_FIELD, billFileRefusal, type BillRefusal } from "@/lib/finance/bills"
import { FinanceApiError, useAddBillFile, useCreateBill, useCreateBillPayment, useRemoveBillPayment, useReadBillFile, useRemoveBillFile, useUpdateBill, type BillFileRead } from "@/lib/finance/hooks"
import type { Bill, BillFile, BillInput } from "@/lib/finance/types"
import { formatDate } from "@/lib/format-date"
import { formatFileSize } from "@/lib/format-file-size"
import { useCurrencyField } from "@/lib/use-org-default-currency"
import { BillFieldMarkPill, BillFilePreview, BillFileReader, billReadRefusal, type BillFieldMark, type BillReadState } from "./bill-file-reader"
import { money } from "./finance-shared"
import { usePayRefusal } from "./pay-refusal"

type Field = "vendor" | "billNumber" | "title" | "totalAmount" | "currency" | "issueDate" | "dueDate"
const FIELD_ORDER: Field[] = ["vendor", "billNumber", "title", "totalAmount", "currency", "issueDate", "dueDate"]
const fieldId = (field: Field) => `bill-${field}`

/** Today in the person's own calendar, as a date field holds it. */
export const localDay = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`
const dayOf = (value?: string | null) => value?.slice(0, 10) ?? ""

function formOf(bill: Bill | null) {
  return {
    vendorId: bill?.vendorId ?? null,
    vendorName: bill?.vendorName ?? "",
    billNumber: bill?.billNumber ?? "",
    title: bill?.title ?? "",
    totalAmount: bill ? String(bill.totalAmount) : "",
    issueDate: bill ? dayOf(bill.issueDate) : localDay(),
    dueDate: dayOf(bill?.dueDate),
    category: bill?.category ?? "",
    notes: bill?.notes ?? "",
  }
}

export const billFileUrl = (billId: string, fileId: string) => `/api/finance/payables/${billId}/files/${fileId}`

export function BillDialog({ bill, readOnly, mayRemoveFiles, categories, fromFile = false, onClose }: {
  /** The bill as the list has it now; null — a new one. */
  bill: Bill | null
  readOnly: boolean
  /** A new bill opened to be read from the supplier's file (Da Vinci's job on the page). */
  fromFile?: boolean
  /** A file already stored, and a payment, go only by the hand of who may delete in «Finance». */
  mayRemoveFiles: boolean
  /** Categories already used: «Аренда» and «аренда » would be two slices of the overview. */
  categories: string[]
  onClose: () => void
}) {
  const t = useTranslations("finance.ap")
  const locale = useLocale()
  const create = useCreateBill()
  const update = useUpdateBill()
  const addFile = useAddBillFile()
  const removeFile = useRemoveBillFile()
  const readFile = useReadBillFile()
  const removePayment = useRemoveBillPayment()
  const payRefusal = usePayRefusal()
  const { currency, setCurrency } = useCurrencyField(bill?.currency)

  const [start, setStart] = useState(() => formOf(bill))
  const [form, setForm] = useState(start)
  const [startCurrency, setStartCurrency] = useState<string | null>(bill?.currency ?? null)
  /** The bill this window saves to: the one opened, or the one it has just created. */
  const [billId, setBillId] = useState<string | null>(bill?.id ?? null)
  const [files, setFiles] = useState<BillFile[]>(bill?.files ?? [])
  const [queue, setQueue] = useState<Array<{ file: File; problem?: string }>>([])
  const [tried, setTried] = useState(false)
  const [refused, setRefused] = useState<{ field: Field | null; text: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  /** The supplier's file the form was filled from, and what it gave: said at each field until the person changes it. */
  const [read, setRead] = useState<BillReadState>({ step: "idle" })
  const [marks, setMarks] = useState<Partial<Record<Field, BillFieldMark>>>({})
  const [vat, setVat] = useState<string | null>(null)
  const readFrom = read.step === "done" ? read.file : null

  const paid = bill?.paidAmount ?? 0
  const set = (changes: Partial<typeof form>) => {
    setForm((now) => ({ ...now, ...changes }))
    setRefused(null)
    // A field the person has changed is theirs now, not the file's.
    const touched = Object.keys(changes).map((key) => (key === "vendorName" || key === "vendorId" ? "vendor" : key)) as Field[]
    setMarks((now) => (touched.some((field) => now[field]) ? Object.fromEntries(Object.entries(now).filter(([field]) => !touched.includes(field as Field))) : now))
  }
  const total = typedNumber(form.totalAmount)
  const changed = JSON.stringify(form) !== JSON.stringify(start) || (startCurrency !== null && currency !== startCurrency) || queue.length > 0

  const problems: Partial<Record<Field, string>> = {}
  if (tried) {
    if (!form.vendorName.trim()) problems.vendor = t("needVendor")
    if (!form.billNumber.trim()) problems.billNumber = t("needNumber")
    if (!form.title.trim()) problems.title = t("needTitle")
    if (total === null || Number.isNaN(total) || total <= 0) problems.totalAmount = t("needAmount")
    if (!form.issueDate) problems.issueDate = t("needIssueDate")
  }
  // A sum that is not a number is said at once, not after the button.
  if (total !== null && Number.isNaN(total)) problems.totalAmount = t("needAmount")
  if (refused?.field) problems[refused.field] = refused.text

  const refusalText = (error: unknown): { field: Field | null; text: string } => {
    const code = error instanceof FinanceApiError ? (error.code as BillRefusal | undefined) : undefined
    const field = (code && REFUSED_FIELD[code]) ?? null
    if (code === "NUMBER_TAKEN") return { field, text: t("refusedNumber") }
    if (code === "CURRENCY_HAS_PAYMENTS") return { field, text: t("currencyLocked", { currency: startCurrency ?? "" }) }
    if (code === "TOTAL_BELOW_PAID") return { field, text: t("refusedTotal", { paid: money(paid, startCurrency ?? currency) }) }
    if (code === "AMOUNT_INVALID") return { field, text: t("needAmount") }
    if (code === "SUPPLIER_NOT_FOUND") return { field, text: t("refusedSupplier") }
    if (code === "DATE_INVALID") return { field, text: t("refusedDate") }
    return { field: null, text: t("saveFailed") }
  }
  const fileProblem = (code: string | undefined) => (
    code === "FILE_TYPE" ? t("fileType") : code === "FILE_TOO_BIG" ? t("fileTooBig") : code === "FILE_EMPTY" || code === "FILE_CONTENT" ? t("fileBroken")
      : code === "TOO_MANY_FILES" ? t("fileTooMany", { count: BILL_FILES_MAX }) : t("fileFailed")
  )

  const choose = (chosen: FileList | null) => {
    if (!chosen) return
    const free = BILL_FILES_MAX - files.length - queue.length
    const added = [...chosen].map((file, index) => {
      const problem = index >= free ? "TOO_MANY_FILES" : billFileRefusal(file)
      return problem ? { file, problem: fileProblem(problem) } : { file }
    })
    setQueue((now) => [...now, ...added])
  }

  const readProblem = (code: string | undefined, said: string) => (
    code === "FILE_TYPE" ? t("readType") : code === "FILE_TOO_BIG" ? t("fileTooBig") : code === "IMAGE_TOO_BIG" ? t("readImageTooBig")
      : code === "FILE_EMPTY" || code === "NO_FILE" ? t("fileBroken") : code === "RATE_LIMITED" ? t("readBusy") : code === "NOTHING_READ" ? t("readNothing")
        // Why Da Vinci is not there is said by the gateway itself, in the reader's language.
        : code === "AI_UNAVAILABLE" && said ? said : t("readFailed")
  )

  /** What the file says goes into the form; what it does not say is marked, never guessed. */
  const applyRead = (file: File, result: BillFileRead) => {
    const { values, gaps, vendor } = result
    const changes: Partial<typeof form> = {}
    const next: Partial<Record<Field, BillFieldMark>> = {}
    if (values.vendorName) {
      Object.assign(changes, { vendorName: vendor?.name ?? values.vendorName, vendorId: vendor?.id ?? null })
      next.vendor = "file"
    } else next.vendor = gaps.vendorName
    for (const key of ["billNumber", "title", "totalAmount", "issueDate", "dueDate"] as const) {
      const value = values[key]
      if (value) { changes[key] = value; next[key] = "file" } else next[key] = gaps[key]
    }
    if (values.currency) { setCurrency(values.currency); next.currency = "file" } else next.currency = gaps.currency
    // To the cent: a tax is not rounded to whole manats the way the lists round a debt.
    const taxed = values.vatAmount ? `${Number(values.vatAmount).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${getCurrencySymbol(values.currency ?? currency)}` : null
    if (taxed && !form.notes.trim()) changes.notes = t("readVat", { sum: taxed })
    setForm((now) => ({ ...now, ...changes }))
    setMarks(next)
    setVat(taxed)
    setRefused(null)
    setRead({ step: "done", file, filled: Object.values(next).filter((mark) => mark === "file").length })
  }

  const chooseToRead = (file: File) => {
    // The file read before gives way to this one, among the bill's files too.
    const before = read.step === "idle" ? null : read.file
    setQueue((now) => [...now.filter((item) => item.file !== before), ...(billFileRefusal(file) || files.length + now.length >= BILL_FILES_MAX ? [] : [{ file }])])
    setMarks({})
    setVat(null)
    const refusal = billReadRefusal(file)
    if (refusal) { setRead({ step: "failed", file, text: readProblem(refusal, "") }); return }
    setRead({ step: "reading", file })
    readFile.mutate(file, {
      onSuccess: (result) => applyRead(file, result),
      onError: (error) => setRead({ step: "failed", file, text: readProblem(error instanceof FinanceApiError ? error.code : undefined, error instanceof Error ? error.message : "") }),
    })
  }

  // Read from a file, the bill is kept as a draft: no debt until the person takes it into work.
  const asDraft = !billId && read.step === "done"
  const asInput = (): BillInput => ({
    vendorId: form.vendorId, vendorName: form.vendorName.trim(), billNumber: form.billNumber.trim(), title: form.title.trim(),
    totalAmount: total ?? 0, currency, issueDate: form.issueDate, dueDate: form.dueDate || null,
    category: form.category.trim() || null, notes: form.notes.trim() || null,
    ...(asDraft ? { status: "draft" as const } : {}),
  })

  const save = async () => {
    setTried(true)
    setRefused(null)
    const missing = FIELD_ORDER.find((field) => (
      field === "vendor" ? !form.vendorName.trim() : field === "billNumber" ? !form.billNumber.trim() : field === "title" ? !form.title.trim()
        : field === "totalAmount" ? total === null || Number.isNaN(total) || total <= 0 : field === "issueDate" ? !form.issueDate : false
    ))
    if (missing) { jumpToProblem(fieldId(missing)); return }

    setSaving(true)
    try {
      let id = billId
      const now = asInput()
      const draft = asDraft
      if (!id) {
        id = (await create.mutateAsync(now)).id
        setBillId(id)
      } else {
        // Only what was changed is sent: the rest may have been corrected by somebody else meanwhile.
        const changes: Partial<BillInput> = {}
        if (form.vendorName !== start.vendorName || form.vendorId !== start.vendorId) Object.assign(changes, { vendorName: now.vendorName, vendorId: now.vendorId })
        if (currency !== startCurrency) changes.currency = currency
        for (const key of ["billNumber", "title", "totalAmount", "issueDate", "dueDate", "category", "notes"] as const) {
          if (form[key] !== start[key]) Object.assign(changes, { [key]: now[key] })
        }
        if (Object.keys(changes).length > 0) await update.mutateAsync({ id, ...changes })
      }
      setStart(form)
      setStartCurrency(currency)

      const left: typeof queue = []
      for (const item of queue) {
        // A file already refused by its type or size stays refused; one the network dropped is sent again.
        const problem = billFileRefusal(item.file)
        if (problem) { left.push({ file: item.file, problem: fileProblem(problem) }); continue }
        try {
          const stored = await addFile.mutateAsync({ billId: id, file: item.file })
          setFiles((list) => [...list, stored])
        } catch (error) {
          left.push({ file: item.file, problem: fileProblem(error instanceof FinanceApiError ? error.code : undefined) })
        }
      }
      setQueue(left)
      if (left.length > 0) { toast.error(t("savedWithoutFiles", { count: left.length })); return }
      toast.success(t(draft ? "draftSaved" : bill ? "saved" : "created"))
      onClose()
    } catch (error) {
      const refusal = refusalText(error)
      setRefused(refusal)
      if (refusal.field) jumpToProblem(fieldId(refusal.field))
    } finally {
      setSaving(false)
    }
  }

  const close = () => {
    if (saving) return
    if (!readOnly && changed && !confirm(t("closeUnsaved"))) return
    onClose()
  }

  const field = (name: Field) => ({ id: fieldId(name), "aria-invalid": Boolean(problems[name]), className: problems[name] ? PROBLEM_FIELD : undefined })
  const problem = (name: Field) => problems[name] && <FieldProblem text={problems[name]} testId={`bill-problem-${name}`} />
  const payments = bill?.payments ?? []

  return (
    <Dialog open onOpenChange={(open) => { if (!open) close() }} widthClassName={readFrom ? "max-w-[66rem]" : "max-w-[42rem]"} maxHeightClassName="max-h-[92vh]">
      <DialogHeader><DialogTitle>{bill ? t("billTitleOf", { number: bill.billNumber }) : t("newBillTitle")}</DialogTitle></DialogHeader>
      <DialogContent>
       <div className={readFrom ? "grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]" : undefined}>
        {readFrom && <BillFilePreview file={readFrom} />}
        <div className="min-w-0">
        {!bill && !readOnly && !billId && <BillFileReader state={read} highlighted={fromFile} disabled={saving} onChoose={chooseToRead} />}
        <fieldset disabled={readOnly || saving || read.step === "reading"} className="grid gap-4">
          <div>
            <Label htmlFor={fieldId("vendor")}>{t("vendor")} *</Label><BillFieldMarkPill mark={marks.vendor} />
            <div className={problems.vendor ? `mt-1 rounded-md ${PROBLEM_FIELD}` : "mt-1"}>
              <CompanyPicker
                id={fieldId("vendor")}
                source="/api/finance/payables/suppliers"
                selected={form.vendorId ? { id: form.vendorId, name: form.vendorName } : null}
                onSelect={(company) => set(company ? { vendorId: company.id, vendorName: company.name } : { vendorId: null })}
                text={form.vendorName}
                onTextChange={(vendorName) => set({ vendorName })}
                placeholder={t("vendorPlaceholder")}
                unlinkedHint={t("vendorUnlinked")}
                disabled={readOnly || saving}
                allowCreate
              />
            </div>
            {problem("vendor")}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor={fieldId("billNumber")}>{t("billNumber")} *</Label><BillFieldMarkPill mark={marks.billNumber} />
              <Input {...field("billNumber")} value={form.billNumber} maxLength={50} onChange={(e) => set({ billNumber: e.target.value })} />
              {problem("billNumber")}
            </div>
            <div>
              <Label htmlFor={fieldId("title")}>{t("billTitle")} *</Label><BillFieldMarkPill mark={marks.title} />
              <Input {...field("title")} value={form.title} maxLength={300} placeholder={t("billTitlePlaceholder")} onChange={(e) => set({ title: e.target.value })} />
              {problem("title")}
            </div>
            <div>
              <Label htmlFor={fieldId("totalAmount")}>{t("amount")} *</Label><BillFieldMarkPill mark={marks.totalAmount ?? marks.currency} />
              <div className="flex gap-2">
                <div className="min-w-0 flex-1">
                  <Input {...field("totalAmount")} inputMode="decimal" value={form.totalAmount} onChange={(e) => set({ totalAmount: e.target.value })} />
                </div>
                <Select
                  id={fieldId("currency")}
                  aria-label={t("currency")}
                  className={`w-28 ${problems.currency ? PROBLEM_FIELD : ""}`}
                  value={currency}
                  disabled={paid > 0}
                  onChange={(e) => { setCurrency(e.target.value); setRefused(null) }}
                >
                  {Object.entries(CURRENCY_SYMBOLS).map(([code, sign]) => <option key={code} value={code}>{code} {sign}</option>)}
                </Select>
              </div>
              {problem("totalAmount")}
              {problem("currency")}
              {vat && marks.totalAmount === "file" && <p className="mt-1 text-xs text-muted-foreground" data-testid="bill-read-vat">{t("readVat", { sum: vat })}</p>}
              {paid > 0 && !readOnly && <p className="mt-1 text-xs text-muted-foreground">{t("currencyLocked", { currency })}</p>}
            </div>
            <div>
              <Label htmlFor="bill-category">{t("category")}</Label>
              <Input id="bill-category" list="bill-categories" value={form.category} maxLength={100} placeholder={t("categoryPlaceholder")} onChange={(e) => set({ category: e.target.value })} />
              <datalist id="bill-categories">{categories.map((category) => <option key={category} value={category} />)}</datalist>
            </div>
            <div>
              <Label htmlFor={fieldId("issueDate")}>{t("issueDate")} *</Label><BillFieldMarkPill mark={marks.issueDate} />
              <Input {...field("issueDate")} type="date" value={form.issueDate} onChange={(e) => set({ issueDate: e.target.value })} />
              {problem("issueDate")}
            </div>
            <div>
              <Label htmlFor={fieldId("dueDate")}>{t("dueDate")}</Label><BillFieldMarkPill mark={marks.dueDate} />
              <Input {...field("dueDate")} type="date" value={form.dueDate} onChange={(e) => set({ dueDate: e.target.value })} />
              {problem("dueDate")}
            </div>
          </div>
          <div>
            <Label htmlFor="bill-notes">{t("notes")}</Label>
            <Textarea id="bill-notes" className="min-h-[56px]" value={form.notes} maxLength={2000} onChange={(e) => set({ notes: e.target.value })} />
          </div>
        </fieldset>

        <section className="mt-4" aria-label={t("files")}>
          <p className="text-sm font-medium">{t("files")}</p>
          <ul className="mt-2 space-y-1.5" data-testid="bill-files">
            {files.map((file) => (
              <li key={file.id} className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm">
                <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                <a href={billFileUrl(billId ?? "", file.id)} target="_blank" rel="noreferrer" className="inline-flex min-w-0 flex-1 items-center gap-1.5 hover:underline">
                  <span className="truncate">{file.fileName}</span>
                  <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                </a>
                <span className="shrink-0 text-xs text-muted-foreground">{formatFileSize(file.fileSize, locale)}</span>
                {mayRemoveFiles && (
                  <Button
                    type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs text-red-600" disabled={removeFile.isPending}
                    onClick={() => {
                      if (!billId || !confirm(t("confirmRemoveFile", { name: file.fileName }))) return
                      removeFile.mutate({ billId, fileId: file.id }, {
                        onSuccess: () => setFiles((list) => list.filter((one) => one.id !== file.id)),
                        onError: () => toast.error(t("fileFailed")),
                      })
                    }}
                  >
                    <Trash2 className="mr-1 h-3.5 w-3.5" /> {t("removeFile")}
                  </Button>
                )}
              </li>
            ))}
            {queue.map((item, index) => (
              <li key={`${item.file.name}-${index}`} className={`rounded-md border px-3 py-2 text-sm ${item.problem ? "border-destructive" : "border-dashed border-border"}`}>
                <div className="flex items-center gap-2">
                  <Paperclip className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{item.file.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{formatFileSize(item.file.size, locale)}</span>
                  <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={saving} onClick={() => setQueue((now) => now.filter((_, i) => i !== index))}>{t("removeFile")}</Button>
                </div>
                {item.problem && <FieldProblem text={item.problem} testId="bill-file-problem" />}
              </li>
            ))}
          </ul>
          {readOnly ? files.length === 0 && <p className="mt-1 text-sm text-muted-foreground">{t("noFiles")}</p> : (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => picker.current?.click()}>
                <Paperclip className="mr-1.5 h-3.5 w-3.5" /> {t("addFile")}
              </Button>
              <span className="text-xs text-muted-foreground">{t("fileHint")}</span>
              <input
                ref={picker} type="file" multiple hidden accept={BILL_FILE_ACCEPT} data-testid="bill-file-input"
                onChange={(e) => { choose(e.target.files); e.target.value = "" }}
              />
            </div>
          )}
        </section>

        {payments.length > 0 && (
          <section className="mt-4" aria-label={t("payments")}>
            <p className="text-sm font-medium">{t("payments")}</p>
            <ul className="mt-2 divide-y divide-border text-sm" data-testid="bill-payments">
              {payments.map((payment) => (
                <li key={payment.id} className="flex items-center gap-3 py-1.5">
                  <span className="w-24 shrink-0 text-muted-foreground">{formatDate(payment.paymentDate, locale, { timeZone: "UTC" })}</span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">{payment.reference}</span>
                  <span className="shrink-0 font-medium tabular-nums">{money(payment.amount, payment.currency)}</span>
                  {mayRemoveFiles && !readOnly && (
                    <Button
                      type="button" size="sm" variant="ghost" className="h-7 shrink-0 text-xs text-destructive" disabled={removePayment.isPending} data-testid="bill-payment-off"
                      onClick={() => {
                        if (!bill || !confirm(t("confirmPaymentOff", { sum: money(payment.amount, payment.currency) }))) return
                        removePayment.mutate({ billId: bill.id, paymentId: payment.id }, { onSuccess: () => { toast.success(t("paymentOff")) }, onError: (error) => { toast.error(payRefusal(error)) } })
                      }}
                    >{t("paymentOffBtn")}</Button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
        {refused && !refused.field && <div className="mt-4"><FieldProblem text={refused.text} testId="bill-refused" /></div>}
        </div>
       </div>
      </DialogContent>
      <DialogFooter>
        <Button variant="outline" onClick={close} disabled={saving}>{readOnly ? t("close") : t("cancel")}</Button>
        {!readOnly && <Button onClick={() => void save()} disabled={saving || read.step === "reading"} data-testid="bill-save">{saving ? t("saving") : billId ? t("save") : asDraft ? t("saveDraft") : t("createBill")}</Button>}
      </DialogFooter>
    </Dialog>
  )
}

/** One payment on a bill: what is left of it and today, until the person says otherwise. */
export function BillPaymentDialog({ bill, onClose }: { bill: Bill; onClose: () => void }) {
  const t = useTranslations("finance.ap")
  const pay = useCreateBillPayment()
  const [amount, setAmount] = useState(String(bill.balanceDue))
  const [day, setDay] = useState(localDay)
  const [reference, setReference] = useState("")
  const [tried, setTried] = useState(false)
  const value = typedNumber(amount)
  const wrong = value === null || Number.isNaN(value) || value <= 0
  // More than is left is refused by the server too: a second payment of a paid bill used to be recorded.
  const over = !wrong && value > bill.balanceDue
  const refusal = usePayRefusal()

  const submit = () => {
    setTried(true)
    if (wrong || over) { jumpToProblem("bill-payment-amount"); return }
    if (!day) { jumpToProblem("bill-payment-day"); return }
    pay.mutate({ billId: bill.id, amount: value, paymentDate: day, reference: reference.trim() || undefined }, {
      onSuccess: () => { toast.success(t("paymentSaved")); onClose() },
    })
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogHeader><DialogTitle>{t("addPayment")}</DialogTitle></DialogHeader>
      <DialogContent>
        <p className="mb-4 text-sm text-muted-foreground">{t("paymentOf", { number: bill.billNumber, vendor: bill.vendorName, left: money(bill.balanceDue, bill.currency) })}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="bill-payment-amount">{t("paymentAmount", { currency: bill.currency })} *</Label>
            <Input id="bill-payment-amount" inputMode="decimal" value={amount} className={over || (tried && wrong) ? PROBLEM_FIELD : undefined} onChange={(e) => setAmount(e.target.value)} />
            {over ? <FieldProblem text={t("paymentOver")} testId="payment-over" /> : tried && wrong && <FieldProblem text={t("needAmount")} />}
          </div>
          <div>
            <Label htmlFor="bill-payment-day">{t("paymentDay")} *</Label>
            <Input id="bill-payment-day" type="date" value={day} className={tried && !day ? PROBLEM_FIELD : undefined} onChange={(e) => setDay(e.target.value)} />
            {tried && !day && <FieldProblem text={t("needPaymentDay")} />}
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="bill-payment-reference">{t("paymentReference")}</Label>
            <Input id="bill-payment-reference" value={reference} maxLength={200} placeholder={t("paymentRefPlaceholder")} onChange={(e) => setReference(e.target.value)} />
          </div>
        </div>
        {pay.isError && <div className="mt-3"><FieldProblem text={refusal(pay.error)} testId="payment-refused" /></div>}
      </DialogContent>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{t("cancel")}</Button>
        <Button onClick={submit} disabled={pay.isPending}>{pay.isPending ? t("paying") : t("recordPayment")}</Button>
      </DialogFooter>
    </Dialog>
  )
}
