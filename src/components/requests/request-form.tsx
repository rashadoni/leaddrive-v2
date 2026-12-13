"use client"

/**
 * «Yeni sorğu»: the kind, only the fields this kind asks for, and — before «Göndər» —
 * the people who will decide it, found by the server as if it were sent now.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { Loader2, Paperclip, Plus, Send, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Hint } from "@/components/hint"
import { PageHeader } from "@/components/page-header"
import { TypeIcon } from "@/components/requests/shared"
import { Avatar, Problem } from "@/components/signatures/shared"
import { OPTION, useLinkSearch } from "@/components/signatures/person-search"
import { typedNumber } from "@/lib/clm/contract-documents"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { announceRequestsChanged } from "@/lib/requests/requests-changed"
import { amountLabel, typeLabel, workingDaysLabel } from "@/lib/requests/text"
import { inputProblems, isDay, isReadyKey, MAX_ITEMS, needsTitle, REQUEST_FILE_MAX_BYTES, REQUEST_FILES_MAX, type FieldName, type InputProblem, type RequestInput, type RequestType } from "@/lib/requests/types"
import { cn } from "@/lib/utils"

interface Decider { who: string; above: number | null; people: Array<{ id: string; name: string | null }> }
interface Customer { kind: "company" | "contact"; id: string; name: string }
interface Setup { types: RequestType[]; outcomes?: { payment: boolean; purchase: boolean }; currency: string; leaveElsewhere: boolean }
const newKey = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, "")

function CustomerField({ id, value, onChange, invalid }: { id: string; value: Customer | null; onChange: (next: Customer | null) => void; invalid: boolean }) {
  const t = useTranslations("requests")
  const [query, setQuery] = useState("")
  const [open, setOpen] = useState(false)
  const found = useLinkSearch(query, open)
  const options: Customer[] = [
    ...(found?.companies ?? []).map((c) => ({ kind: "company" as const, id: c.id, name: c.name })),
    ...(found?.contacts ?? []).map((c) => ({ kind: "contact" as const, id: c.id, name: c.fullName })),
  ]
  if (value) {
    return (
      <p className="flex h-10 items-center justify-between gap-2 rounded-lg border px-3 text-sm">
        <span className="truncate">{value.name}</span>
        <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label={t("customerClear")} onClick={() => onChange(null)}><X className="h-4 w-4" /></Button>
      </p>
    )
  }
  return (
    <>
      <Input id={id} value={query} placeholder={t("customerPlaceholder")} autoComplete={NO_AUTOFILL} aria-invalid={invalid} onFocus={() => setOpen(true)} onChange={(e) => { setOpen(true); setQuery(e.target.value) }} onKeyDown={(e) => { if (e.key === "Escape") setOpen(false) }} />
      {open && options.length > 0 && (
        <ul className="mt-1 rounded-lg border bg-card p-1" data-testid="customer-options">
          {options.slice(0, 8).map((option) => (
            <li key={`${option.kind}-${option.id}`}>
              <button type="button" className={OPTION} onClick={() => { onChange(option); setOpen(false); setQuery("") }}>
                <span className="min-w-0 truncate font-medium">{option.name}</span>
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">{t(`customer_${option.kind}`)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

export function RequestForm({ initialType }: { initialType?: string }) {
  const t = useTranslations("requests")
  const locale = useLocale()
  const router = useRouter()
  const [setup, setSetup] = useState<Setup | null>(null)
  const [failed, setFailed] = useState(false)
  const [typeKey, setTypeKey] = useState<string | null>(null)
  const [title, setTitle] = useState("")
  const [amount, setAmount] = useState("")
  const [date, setDate] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [hours, setHours] = useState(false)
  const [startTime, setStartTime] = useState("")
  const [endTime, setEndTime] = useState("")
  const [items, setItems] = useState([{ name: "", quantity: "1" }])
  const [customer, setCustomer] = useState<Customer | null>(null)
  const [note, setNote] = useState("")
  const [files, setFiles] = useState<File[]>([])
  const [fileProblem, setFileProblem] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [deciders, setDeciders] = useState<Decider[] | null>(null)
  const requestKey = useRef(newKey())
  const picker = useRef<HTMLInputElement>(null)
  const box = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    setFailed(false)
    try {
      const res = await fetch("/api/v1/requests/types")
      const body = await res.json()
      if (!res.ok || !body?.data) return setFailed(true)
      const data = body.data as Setup
      const offered = data.types.filter((type) => type.isActive)
      setSetup({ ...data, types: offered })
      setTypeKey((now) => now ?? (offered.find((type) => type.key === initialType) ?? offered.find((type) => !(type.key === "leave" && data.leaveElsewhere)) ?? offered[0])?.key ?? null)
    } catch {
      setFailed(true)
    }
  }, [initialType])
  useEffect(() => { void load() }, [load])

  const type = setup?.types.find((one) => one.key === typeKey) ?? null
  const elsewhere = type?.key === "leave" && Boolean(setup?.leaveElsewhere)
  const sum = typedNumber(amount)
  const asksAmount = type ? type.fields.amount !== "off" : false
  const decidersFor = type && !elsewhere ? `type=${encodeURIComponent(type.key)}${asksAmount && sum ? `&amount=${sum}` : ""}` : null
  useEffect(() => {
    if (!decidersFor) return
    let stale = false
    const timer = setTimeout(() => {
      fetch(`/api/v1/requests/deciders?${decidersFor}`)
        .then(async (res) => (res.ok ? ((await res.json()).data.steps as Decider[]) : null))
        .then((steps) => { if (!stale) setDeciders(steps) })
        .catch(() => { if (!stale) setDeciders(null) })
    }, 250)
    return () => { stale = true; clearTimeout(timer) }
  }, [decidersFor])

  if (!setup || !type) {
    return (
      <div className="flex-1 p-6">
        {failed || (setup && !type) ? (
          <div className="mx-auto mt-16 max-w-md space-y-3 text-center">
            <p className="font-semibold">{t(failed ? "loadFailed" : "noTypes")}</p>
            {failed ? <Button type="button" variant="outline" onClick={() => void load()}>{t("retry")}</Button> : <Button asChild variant="outline"><Link href="/requests">{t("title")}</Link></Button>}
          </div>
        ) : <Loader2 className="mx-auto mt-16 h-6 w-6 animate-spin text-muted-foreground" />}
      </div>
    )
  }

  const { fields } = type
  const on = (name: FieldName) => fields[name] !== "off"
  const filled = items.filter((item) => item.name.trim())
  const input: RequestInput = {
    ...(needsTitle(fields) ? { title: title.trim() } : {}),
    ...(on("note") && note.trim() ? { note: note.trim() } : {}),
    ...(on("amount") ? { amount: sum } : {}),
    ...(on("date") && date ? { date } : {}),
    ...(on("period") && from ? { periodStart: from, periodEnd: hours ? from : to, ...(hours ? { startTime, endTime } : {}) } : {}),
    ...(on("items") ? { items: filled.map((item) => ({ name: item.name.trim(), quantity: typedNumber(item.quantity) ?? Number.NaN })) } : {}),
    ...(on("customer") && customer ? { [customer.kind === "company" ? "companyId" : "contactId"]: customer.id } : {}),
  }
  const problems = inputProblems(fields, input, files.length)
  // A few hours are not chosen until both are written.
  if (on("period") && hours && from && (!startTime || !endTime) && !problems.some((p) => p.field === "period")) problems.push({ field: "period", code: "bad_time" })
  const problemOf = (field: InputProblem["field"]) => {
    const found = problems.find((p) => p.field === field)
    // A number that does not read is said at once; what is missing — after the first press.
    return found && (tried || (found.code === "bad_amount" && amount.trim() !== "")) ? t(`problem_${found.code}`) : null
  }

  const addFiles = (list: FileList | null) => {
    const next = [...files, ...Array.from(list ?? [])]
    if (next.some((file) => file.size > REQUEST_FILE_MAX_BYTES)) return setFileProblem("FILE_TOO_LARGE")
    if (next.length > REQUEST_FILES_MAX) return setFileProblem("TOO_MANY_FILES")
    if (next.some((file) => !/\.(pdf|jpe?g|png|webp)$/i.test(file.name))) return setFileProblem("FILE_KIND")
    setFileProblem(null)
    setFiles(next)
  }

  const send = async () => {
    if (busy || elsewhere) return
    setRefused(null)
    if (problems.length > 0) {
      setTried(true)
      setTimeout(() => {
        const first = box.current?.querySelector<HTMLElement>("[data-problem='true'] :is(input, textarea, button)")
        first?.scrollIntoView?.({ block: "center" })
        first?.focus()
      }, 0)
      return
    }
    setBusy(true)
    try {
      const form = new FormData()
      form.set("data", JSON.stringify({ typeKey: type.key, requestKey: requestKey.current, ...input }))
      if (on("file")) files.forEach((file) => form.append("files", file))
      const res = await fetch("/api/v1/requests", { method: "POST", body: form })
      const body = await res.json().catch(() => null)
      if (res.ok && body?.data?.id) {
        announceRequestsChanged()
        router.push(`/requests/${body.data.id}`)
        return // the button stays busy until the page opens
      }
      const code = res.status === 413 ? "FILE_TOO_LARGE" : body?.code
      if (["FILE_KIND", "FILE_TOO_LARGE", "TOO_MANY_FILES"].includes(code)) setFileProblem(code)
      else if (code === "FIELDS") setTried(true)
      setRefused(["LEAVE_IN_PERSONNEL", "TYPE_NOT_FOUND", "CUSTOMER_NOT_FOUND", "NOBODY_DECIDES", "FIELDS", "FILE_KIND", "FILE_TOO_LARGE", "TOO_MANY_FILES"].includes(code) ? `send_${code}` : "sendFailed")
    } catch {
      setRefused("sendFailed")
    }
    setBusy(false)
  }

  const field = (name: InputProblem["field"], label: string, control: ReactNode, htmlFor?: string) => {
    const problem = problemOf(name)
    const optional = name !== "title" && fields[name] === "optional"
    return (
      <div className="min-w-0 space-y-1.5" data-problem={Boolean(problem)} data-testid={`request-field-${name}`}>
        <Label htmlFor={htmlFor}>{label}{optional && <span className="font-normal text-muted-foreground"> · {t("optional")}</span>}</Label>
        {control}
        {problem && <Problem text={problem} />}
      </div>
    )
  }

  return (
    <div className="flex-1 space-y-5 p-4 md:p-6">
      <PageHeader
        title={t("newTitle")}
        description={<p className="text-sm text-muted-foreground"><Link href="/requests" className="text-primary hover:underline">{t("title")}</Link> / {t("newTitle")}</p>}
        actions={
          <>
            <Button asChild variant="outline"><Link href="/requests">{t("cancel")}</Link></Button>
            {/* on a phone the button stands where the form ends */}
            {!elsewhere && <Hint text={t("sendHint")}><Button type="button" className="max-sm:hidden" disabled={busy} onClick={() => void send()} data-testid="request-send">{busy ? <Loader2 className="animate-spin" /> : <Send />} {t("send")}</Button></Hint>}
          </>
        }
      />
      {refused && <div className="rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3"><Problem text={t(refused)} testId="request-refused" /></div>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" role="radiogroup" aria-label={t("typeLabel")}>
        {setup.types.map((one) => (
          <button
            key={one.key} type="button" role="radio" aria-checked={one.key === type.key} data-testid={`request-type-${one.key}`}
            onClick={() => { setTypeKey(one.key); setTried(false); setRefused(null); setDeciders(null) }}
            className={cn("flex items-center gap-3 rounded-xl border bg-card px-3 py-3 text-left sm:px-4 sm:py-3.5 transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", one.key === type.key && "border-orange-500 ring-1 ring-orange-500")}
          >
            <TypeIcon typeKey={one.key} />
            <span className="min-w-0">
              <span className="block break-words text-sm font-semibold">{typeLabel(locale, { typeKey: one.key, typeName: one.name })}</span>
              <span className="block truncate text-xs text-muted-foreground">{isReadyKey(one.key) ? t(`about_${one.key}`) : t("about_own")}</span>
            </span>
          </button>
        ))}
      </div>

      {elsewhere ? (
        <div className="rounded-xl border bg-card p-6" data-testid="request-leave-elsewhere">
          <p className="font-semibold">{t("leaveElsewhere")}</p>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{t("leaveElsewhereText")}</p>
        </div>
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <section ref={box} className="space-y-4 rounded-xl border bg-card p-5">
            <h2 className="font-semibold">{typeLabel(locale, { typeKey: type.key, typeName: type.name })}</h2>
            {needsTitle(fields) && field("title", t("titleLabel"), <Input id="request-title" value={title} maxLength={200} placeholder={isReadyKey(type.key) ? t(`titlePlaceholder_${type.key}`) : ""} aria-invalid={Boolean(problemOf("title"))} onChange={(e) => setTitle(e.target.value)} />, "request-title")}
            {on("period") && field("period", t("field_period"), (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1">
                  <Button type="button" size="sm" variant={hours ? "outline" : "selected"} aria-pressed={!hours} onClick={() => setHours(false)}>{t("wholeDays")}</Button>
                  <Button type="button" size="sm" variant={hours ? "selected" : "outline"} aria-pressed={hours} onClick={() => setHours(true)} data-testid="request-hours">{t("fewHours")}</Button>
                </div>
                <div className={cn("grid gap-3", hours ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
                  <label className="space-y-1 text-xs text-muted-foreground">{hours ? t("field_date") : t("from")}<Input id="request-from" type="date" value={from} onChange={(e) => { setFrom(e.target.value); if (!to || to < e.target.value) setTo(e.target.value) }} /></label>
                  {hours ? (
                    <>
                      <label className="space-y-1 text-xs text-muted-foreground">{t("from")}<Input id="request-start" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} /></label>
                      <label className="space-y-1 text-xs text-muted-foreground">{t("to")}<Input id="request-end" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} /></label>
                    </>
                  ) : (
                    <label className="space-y-1 text-xs text-muted-foreground">{t("to")}<Input id="request-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></label>
                  )}
                </div>
                {!hours && isDay(from) && isDay(to) && from <= to && <p className="text-sm text-muted-foreground" data-testid="request-days">{workingDaysLabel(locale, from, to)}</p>}
              </div>
            ))}
            {on("items") && field("items", t("field_items"), (
              <div className="space-y-2">
                {items.map((item, index) => (
                  <div key={index} className="flex gap-2">
                    <Input value={item.name} maxLength={200} aria-label={t("itemName")} placeholder={t("itemName")} onChange={(e) => setItems((all) => all.map((one, i) => (i === index ? { ...one, name: e.target.value } : one)))} data-testid={`request-item-${index}`} />
                    <Input value={item.quantity} inputMode="decimal" aria-label={t("itemQuantity")} className="w-24 shrink-0 text-right tabular-nums" onChange={(e) => setItems((all) => all.map((one, i) => (i === index ? { ...one, quantity: e.target.value } : one)))} data-testid={`request-quantity-${index}`} />
                    {items.length > 1 && <Button type="button" size="icon" variant="ghost" className="shrink-0" aria-label={t("itemRemove")} onClick={() => setItems((all) => all.filter((_, i) => i !== index))}><Trash2 className="h-4 w-4" /></Button>}
                  </div>
                ))}
                {items.length < MAX_ITEMS && <Button type="button" size="sm" variant="outline" onClick={() => setItems((all) => [...all, { name: "", quantity: "1" }])} data-testid="request-item-add"><Plus /> {t("itemAdd")}</Button>}
              </div>
            ))}
            {(on("amount") || on("date")) && (
              <div className="grid gap-4 sm:grid-cols-2">
                {on("amount") && field("amount", `${t("field_amount")}, ${setup.currency}`, <Input id="request-amount" inputMode="decimal" value={amount} aria-invalid={Boolean(problemOf("amount"))} onChange={(e) => setAmount(e.target.value)} />, "request-amount")}
                {on("date") && field("date", t("field_date"), <Input id="request-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />, "request-date")}
              </div>
            )}
            {on("customer") && field("customer", t("field_customer"), <CustomerField id="request-customer" value={customer} onChange={setCustomer} invalid={Boolean(problemOf("customer"))} />, "request-customer")}
            {on("note") && field("note", t("field_note"), <Textarea id="request-note" rows={4} maxLength={2000} value={note} aria-invalid={Boolean(problemOf("note"))} onChange={(e) => setNote(e.target.value)} />, "request-note")}
            {on("file") && field("file", t("field_file"), (
              <div className="space-y-2 rounded-lg border border-dashed p-3" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer.files) }}>
                {files.map((file, index) => (
                  <p key={`${file.name}-${index}`} className="flex items-center gap-2 text-sm">
                    <Paperclip className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /><span className="min-w-0 truncate font-medium">{file.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{Math.max(1, Math.round(file.size / 1024))} KB</span>
                    <Button type="button" size="icon" variant="ghost" className="ml-auto h-7 w-7 shrink-0" aria-label={t("fileRemove")} onClick={() => setFiles((all) => all.filter((_, i) => i !== index))}><X className="h-4 w-4" /></Button>
                  </p>
                ))}
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => picker.current?.click()}><Paperclip /> {t(files.length > 0 ? "fileMore" : "fileAdd")}</Button>
                  <span className="text-xs text-muted-foreground">{t("fileHint")}</span>
                </div>
                <input ref={picker} type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" className="hidden" aria-label={t("field_file")} onChange={(e) => { addFiles(e.target.files); e.target.value = "" }} data-testid="request-files" />
                {fileProblem && <Problem text={t(`send_${fileProblem}`)} />}
              </div>
            ))}
          </section>

          <section className="rounded-xl border bg-card p-5" data-testid="request-deciders">
            <h2 className="font-semibold">{t("whoDecides")}</h2>
            <p className="mt-1 text-xs text-muted-foreground">{t("whoDecidesText")}</p>
            {!deciders ? <Loader2 className="mt-5 h-5 w-5 animate-spin text-muted-foreground" /> : (
              <ol className="mt-4 space-y-4">
                {deciders.map((step, index) => (
                  <li key={index} className="flex items-start gap-3">
                    <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold">{index + 1}</span>
                    {step.people.length === 1 && <Avatar name={step.people[0].name ?? "—"} />}
                    <div className="min-w-0 text-sm">
                      <p className="break-words font-medium">{step.people.map((p) => p.name ?? "—").join(` ${t("or")} `)}</p>
                      <p className="text-xs text-muted-foreground">{t(`decider_${step.who}`)}{step.above ? ` · ${t("aboveSum", { sum: amountLabel(locale, step.above, setup.currency) })}` : ""}</p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
            {type.after !== "none" && setup.outcomes?.[type.after] && (
              <div className="mt-5 rounded-lg border bg-muted/40 p-3 text-sm" data-testid="request-after"><p className="font-semibold">{t("afterTitle")}</p><p className="mt-0.5 text-xs text-muted-foreground">{t(`after_${type.after}`)}</p></div>
            )}
          </section>
          <Button type="button" className="w-full sm:hidden" disabled={busy} onClick={() => void send()} data-testid="request-send-phone">{busy ? <Loader2 className="animate-spin" /> : <Send />} {t("send")}</Button>
        </div>
      )}
    </div>
  )
}
