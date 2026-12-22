"use client"

/**
 * Promo codes: the list and the form that makes one in three steps — how much and what the code is, when it works, whom it
 * serves — with the coupon and the till's own arithmetic beside it (`promoPreview` is what the till counts with).
 * The code and the kind of discount stay as they were once the code exists; a code that has been used is switched off,
 * not deleted (the server refuses with 409).
 */
import { useEffect, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Banknote, CalendarDays, Hash, NotebookPen, Percent, Plus, ReceiptText, Save, Sparkles, Tag, TicketPercent, UserRound, Users } from "lucide-react"
import { CatalogHead, CatalogRow, DaysChoice, FirstLook, FormHead, Loading, OnOff, Refused, dayOf, momentOf, shownDay, useCatalog } from "@/components/loyalty/guided/catalog"
import { ChoiceTile, Chip, GuidedLayout, IconTile, Labeled, PreviewFrame, Question, StepCard, StepNav, StepRail, SwitchLine, Unit } from "@/components/loyalty/guided/guided"
import { LoyaltyConfirmDialog } from "@/components/loyalty/loyalty-confirm-dialog"
import { loyaltyNumber } from "@/components/loyalty/loyalty-number"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { defaultCurrencyCode, getCurrencySymbol } from "@/lib/currency"
import { promoPreview } from "@/lib/loyalty/preview"

interface PromoRow {
  id: string
  code: string
  description: string | null
  discountType: "percentage" | "fixed"
  discountValue: number
  currency: string | null
  minOrderAmount: number | null
  usageLimit: number | null
  perCustomerLimit: number | null
  validFrom: string | null
  validUntil: string | null
  isActive: boolean
  redemptionCount: number
}

interface Draft {
  code: string
  kind: "percentage" | "fixed"
  value: string
  currency: string
  note: string
  minOrder: string
  limit: string
  perCustomer: string
  from: string
  until: string
  isActive: boolean
}

const STEPS = ["discount", "days", "limits"] as const
type Step = (typeof STEPS)[number]
type Gap = "value" | "percent" | "code" | "codeLetters" | "days"

const text = (value: number | null) => (value === null ? "" : String(value))
const number = (value: string) => Number(value.replace(",", ".").trim())
const amountOnly = (value: string) => value.replace(/[^\d.,]/g, "")
const digits = (value: string) => value.replace(/\D/g, "")

function draftOf(row: PromoRow | null): Draft {
  if (!row) return { code: "", kind: "percentage", value: "", currency: defaultCurrencyCode(), note: "", minOrder: "", limit: "", perCustomer: "", from: "", until: "", isActive: true }
  return {
    code: row.code, kind: row.discountType, value: text(row.discountValue), currency: row.currency ?? defaultCurrencyCode(), note: row.description ?? "",
    minOrder: text(row.minOrderAmount), limit: text(row.usageLimit), perCustomer: text(row.perCustomerLimit), from: dayOf(row.validFrom), until: dayOf(row.validUntil), isActive: row.isActive,
  }
}

function gapOf(step: Step, draft: Draft): Gap | null {
  if (step === "discount") {
    if (!(number(draft.value) > 0)) return "value"
    if (draft.kind === "percentage" && number(draft.value) > 100) return "percent"
    if (!draft.code.trim()) return "code"
    if (!/^[A-Z0-9_-]{1,32}$/.test(draft.code.trim())) return "codeLetters"
  }
  if (step === "days" && draft.from && draft.until && draft.from > draft.until) return "days"
  return null
}

const optional = (value: string) => (value.trim() === "" ? null : number(value))

function bodyOf(draft: Draft, row: PromoRow | null) {
  return {
    description: draft.note.trim() || null,
    discountValue: number(draft.value),
    ...(draft.kind === "fixed" ? { currency: draft.currency } : row ? {} : { currency: null }),
    minOrderAmount: optional(draft.minOrder),
    usageLimit: optional(draft.limit),
    perCustomerLimit: optional(draft.perCustomer),
    // A day the person did not touch keeps the hour it was stored with.
    ...(row && draft.from === dayOf(row.validFrom) ? {} : { validFrom: momentOf(draft.from, false) }),
    ...(row && draft.until === dayOf(row.validUntil) ? {} : { validUntil: momentOf(draft.until, true) }),
    isActive: draft.isActive,
    ...(row ? {} : { code: draft.code.trim(), discountType: draft.kind }),
  }
}

export function PromosSection({ embedded = false }: { embedded?: boolean } = {}) {
  const t = useTranslations("slice2.promoCodes")
  const g = useTranslations("slice2.loyaltyGuide.promo")
  const tc = useTranslations("slice2.common")
  const locale = useLocale()
  const { rows, failed, busy, load, send } = useCatalog<PromoRow>("/api/v1/promo-codes", "codes")
  const [open, setOpen] = useState<PromoRow | "new" | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const [going, setGoing] = useState<PromoRow | null>(null)
  const money = (value: number, currency?: string | null) => `${loyaltyNumber(value, locale)} ${getCurrencySymbol(currency ?? undefined)}`

  if (open) return <PromoForm row={open === "new" ? null : open} busy={busy} send={send} onDone={() => setOpen(null)} />

  async function change(row: PromoRow, isActive: boolean) {
    const answer = await send("PATCH", `/${row.id}`, { isActive })
    setRefused(answer.ok ? null : tc("errorGeneric"))
  }
  async function remove(row: PromoRow) {
    const answer = await send("DELETE", `/${row.id}`)
    setGoing(null)
    setRefused(answer.ok ? null : answer.status === 409 ? g("used", { code: row.code }) : tc("errorDeleteFailed"))
  }
  const make = <Button size="lg" className="px-6" onClick={() => { setRefused(null); setOpen("new") }} data-testid="catalog-new"><Plus /> {t("newCode")}</Button>

  return (
    <div className="mx-auto max-w-6xl">
      <CatalogHead icon={TicketPercent} tint="rose" title={t("title")} text={t("subtitle")} help="loyalty-promo-codes" embedded={embedded}>{rows && rows.length > 0 && make}</CatalogHead>
      {refused && <Refused text={refused} />}
      {failed && !rows && <Refused text={tc("errorFetchFailed")} onRetry={() => void load()} />}
      {!rows && !failed && <Loading />}
      {rows?.length === 0 && <FirstLook icon={TicketPercent} tint="rose" title={t("emptyTitle")} text={t("emptyDesc")}>{make}</FirstLook>}
      {rows && rows.length > 0 && (
        <OnOff rows={rows}>
          {(shown) => shown.map((row) => (
            <CatalogRow
              key={row.id} active={row.isActive} busy={busy} onActive={(next) => void change(row, next)} onEdit={() => { setRefused(null); setOpen(row) }} onDelete={() => setGoing(row)}
              picture={<IconTile icon={row.discountType === "percentage" ? Percent : Banknote} tint="rose" />}
              title={<><span className="font-mono">{row.code}</span> · {row.discountType === "percentage" ? `${loyaltyNumber(row.discountValue, locale)}%` : money(row.discountValue, row.currency)}</>}
              text={[
                row.minOrderAmount ? g("line.min", { amount: money(row.minOrderAmount, row.currency) }) : g("line.any"),
                row.validUntil ? g("line.until", { day: shownDay(dayOf(row.validUntil)) }) : null,
                row.perCustomerLimit ? g("line.perCustomer", { count: row.perCustomerLimit }) : null,
              ].filter(Boolean).join(" · ")}
            >
              <div className="w-44 text-sm">
                <p className="flex justify-between gap-2"><span className="text-muted-foreground">{t("colUsed")}</span><span className="tabular-nums"><b className="font-semibold">{loyaltyNumber(row.redemptionCount, locale)}</b>{row.usageLimit ? <span className="text-muted-foreground"> / {loyaltyNumber(row.usageLimit, locale)}</span> : null}</span></p>
                {row.usageLimit ? <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (row.redemptionCount / row.usageLimit) * 100)}%` }} /></div> : null}
              </div>
            </CatalogRow>
          ))}
        </OnOff>
      )}
      <LoyaltyConfirmDialog
        open={Boolean(going)} busy={busy} confirmLabel={tc("delete")} cancelLabel={tc("cancel")}
        title={going ? t("deleteDialogTitle", { code: going.code }) : ""} description={g("deleteText")}
        onOpenChange={(next) => { if (!next) setGoing(null) }} onConfirm={() => { if (going) void remove(going) }}
      />
    </div>
  )
}

const LOOK = { discount: { icon: TicketPercent, tint: "rose" }, days: { icon: CalendarDays, tint: "amber" }, limits: { icon: Users, tint: "teal" } } as const

function PromoForm({ row, busy, send, onDone }: { row: PromoRow | null; busy: boolean; send: ReturnType<typeof useCatalog<PromoRow>>["send"]; onDone: () => void }) {
  const t = useTranslations("slice2.promoCodes")
  const g = useTranslations("slice2.loyaltyGuide.promo")
  const c = useTranslations("slice2.loyaltyGuide.common")
  const tc = useTranslations("slice2.common")
  const locale = useLocale()
  const [draft, setDraft] = useState(() => draftOf(row))
  const [step, setStep] = useState<Step>("discount")
  const [gap, setGap] = useState<Gap | null>(null)
  const [tried, setTried] = useState<ReadonlySet<Step>>(new Set())
  const [refused, setRefused] = useState<string | null>(null)
  const top = useRef<HTMLDivElement>(null)
  const change = (part: Partial<Draft>) => { setDraft((now) => ({ ...now, ...part })); setGap(null); setRefused(null) }
  const said = (...gaps: Gap[]) => (gap && gaps.includes(gap) ? g(`gaps.${gap}`) : null)
  const symbol = getCurrencySymbol(draft.currency)
  const discount = number(draft.value) > 0 ? (draft.kind === "percentage" ? `${loyaltyNumber(number(draft.value), locale)}%` : `${loyaltyNumber(number(draft.value), locale)} ${symbol}`) : null
  const at = STEPS.indexOf(step)

  useEffect(() => {
    if (gap) top.current?.querySelector<HTMLElement>("[data-problem] input")?.focus()
  }, [gap])

  const stop = (where: Step, found: Gap) => { setStep(where); setGap(found); setTried((now) => new Set(now).add(where)) }
  function goOn() {
    const found = gapOf(step, draft)
    if (found) return stop(step, found)
    setStep(STEPS[at + 1])
  }
  async function save() {
    for (const each of STEPS) {
      const found = gapOf(each, draft)
      if (found) return stop(each, found)
    }
    const answer = await send(row ? "PATCH" : "POST", row ? `/${row.id}` : "", bodyOf(draft, row))
    if (answer.ok) return onDone()
    if (answer.status === 409) setStep("discount")
    setRefused(answer.status === 409 ? g("taken", { code: draft.code }) : tc("errorGeneric"))
  }

  const value: Record<Step, string | null> = {
    discount: discount && draft.code ? `${draft.code} · ${discount}` : discount,
    days: draft.until ? c("days.untilShort", { day: shownDay(draft.until) }) : draft.from ? c("days.fromShort", { day: shownDay(draft.from) }) : c("days.always"),
    limits: draft.limit ? g("limits.times", { count: Number(draft.limit) }) : c("unlimited"),
  }
  const rail = STEPS.map((key) => {
    const good = gapOf(key, draft) === null
    return { key, title: g(`steps.${key}`), ...LOOK[key], value: value[key], done: good && (row !== null || STEPS.indexOf(key) < at || key === "discount"), wrong: tried.has(key) && !good }
  })
  const saving = <Button type="button" size="lg" className="max-sm:order-first max-sm:w-full" aria-disabled={busy} onClick={() => void save()} data-testid="form-save"><Save /> {row ? tc("save") : g("save")}</Button>

  return (
    <div ref={top} className="mx-auto max-w-6xl" data-testid="promo-form">
      <FormHead title={row ? row.code : t("newCode")} back={g("back")} onBack={onDone} />
      <div className="space-y-4">
        <StepRail steps={rail} current={step} onPick={(key) => { setStep(key); setGap(null) }} label={g("rail")} />
        {refused && <Refused text={refused} />}
        <GuidedLayout preview={<CouponPreview draft={draft} discount={discount} />}>
          <StepCard
            key={step} title={g(`${step}Title`)} text={g(`${step}Text`)} testId={`step-card-${step}`}
            footer={
              <StepNav back={at > 0 ? () => { setStep(STEPS[at - 1]); setGap(null) } : undefined} backLabel={c("back")} next={at < STEPS.length - 1 ? goOn : undefined} nextLabel={at < STEPS.length - 1 ? c("next", { step: g(`steps.${STEPS[at + 1]}`) }) : undefined} quiet={row !== null}>
                {(row !== null || at === STEPS.length - 1) && saving}
              </StepNav>
            }
          >
            {step === "discount" && (
              <>
                {!row && !draft.value && !draft.code && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm text-muted-foreground">{c("ideas")}</span>
                    {(["ten", "welcome", "money"] as const).map((idea) => (
                      <Chip key={idea} testId={`idea-${idea}`} onClick={() => change({ kind: idea === "money" ? "fixed" : "percentage", value: idea === "welcome" ? "15" : idea === "ten" ? "10" : "5", code: g(`ideas.${idea}Code`), perCustomer: idea === "welcome" ? "1" : "" })}><Sparkles aria-hidden /> {idea === "money" ? g("ideas.money", { amount: `5 ${symbol}` }) : g(`ideas.${idea}`)}</Chip>
                    ))}
                  </div>
                )}
                <Question icon={TicketPercent} tint="rose" title={g("discount.title")} hint={row ? g("discount.fixed") : undefined}>
                  <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label={g("discount.title")}>
                    <ChoiceTile selected={draft.kind === "percentage"} disabled={row !== null} icon={Percent} tint="rose" title={g("discount.percentage")} text={g("discount.percentageText")} onClick={() => change({ kind: "percentage" })} testId="kind-percentage" />
                    <ChoiceTile selected={draft.kind === "fixed"} disabled={row !== null} icon={Banknote} tint="rose" title={g("discount.money")} text={g("discount.moneyText", { amount: `5 ${symbol}` })} onClick={() => change({ kind: "fixed" })} testId="kind-fixed" />
                  </div>
                  <div className="mt-4 flex flex-wrap items-end gap-x-4 gap-y-3">
                    <Labeled label={g("discount.value")} problem={said("value", "percent")} className="w-44">
                      {(props) => <Unit unit={draft.kind === "percentage" ? "%" : symbol}><Input {...props} inputMode="decimal" maxLength={9} value={draft.value} className="h-12 pr-10 text-xl font-bold tabular-nums md:text-xl" onChange={(event) => change({ value: amountOnly(event.target.value) })} data-testid="promo-value" /></Unit>}
                    </Labeled>
                    <div className="flex flex-wrap gap-2 pb-1.5">{["5", "10", "15", "20"].map((ready) => <Chip key={ready} selected={draft.value === ready} onClick={() => change({ value: ready })}>{ready}{draft.kind === "percentage" ? "%" : ` ${symbol}`}</Chip>)}</div>
                  </div>
                </Question>
                <Question icon={Tag} tint="orange" title={g("code.title")} hint={row ? g("code.fixed") : g("code.hint")}>
                  <Labeled label={g("code.label")} problem={said("code", "codeLetters")}>
                    {(props) => <Input {...props} value={draft.code} disabled={row !== null} maxLength={32} autoComplete="off" spellCheck={false} placeholder={g("code.example")} className="h-12 max-w-sm font-mono text-lg font-semibold uppercase tracking-wide placeholder:font-normal md:text-lg" onChange={(event) => change({ code: event.target.value.toLocaleUpperCase("en-US").replace(/\s+/g, "") })} data-testid="promo-code" />}
                  </Labeled>
                  {!row && !draft.code && <div className="mt-3 flex flex-wrap items-center gap-2">{(["sale", "hello", "gift"] as const).map((word) => { const ready = `${g(`code.${word}`)}${number(draft.value) > 0 ? Math.round(number(draft.value)) : 10}`; return <Chip key={word} onClick={() => change({ code: ready })}><Sparkles aria-hidden /> <span className="font-mono">{ready}</span></Chip> })}</div>}
                </Question>
              </>
            )}
            {step === "days" && (
              <Question icon={CalendarDays} tint="amber" title={g("days.title")} hint={g("days.hint")}>
                <DaysChoice from={draft.from} until={draft.until} onChange={change} problem={said("days")} />
              </Question>
            )}
            {step === "limits" && (
              <>
                <Limit icon={ReceiptText} tint="green" title={g("limits.minTitle")} none={g("limits.any")} label={g("limits.minLabel")} unit={symbol} ready={["20", "50", "100"]} value={draft.minOrder} onChange={(minOrder) => change({ minOrder: amountOnly(minOrder) })} testId="promo-min" />
                <Limit icon={Hash} tint="teal" title={g("limits.allTitle")} none={c("unlimited")} label={g("limits.allLabel")} unit={g("limits.unit")} ready={["50", "100", "500"]} value={draft.limit} onChange={(limit) => change({ limit: digits(limit) })} testId="promo-limit" />
                <Limit icon={UserRound} tint="orange" title={g("limits.oneTitle")} none={c("unlimited")} label={g("limits.oneLabel")} unit={g("limits.unit")} ready={["1", "2", "5"]} value={draft.perCustomer} onChange={(perCustomer) => change({ perCustomer: digits(perCustomer) })} testId="promo-per-customer" />
                <Question icon={NotebookPen} tint="stone" title={g("note.title")} hint={g("note.hint")}>
                  <Labeled label={g("note.label")}>{(props) => <Input {...props} value={draft.note} maxLength={500} className="h-11" placeholder={g("note.example")} onChange={(event) => change({ note: event.target.value })} data-testid="promo-note" />}</Labeled>
                </Question>
                <SwitchLine checked={draft.isActive} onChange={(isActive) => change({ isActive })} icon={TicketPercent} title={draft.isActive ? g("active.on") : g("active.off")} text={draft.isActive ? g("active.onText") : g("active.offText")} testId="form-active" />
              </>
            )}
          </StepCard>
        </GuidedLayout>
      </div>
    </div>
  )
}

/** A limit people mostly leave open: «no limit», a few ready numbers, or their own. */
function Limit({ icon, tint, title, none, label, unit, ready, value, onChange, testId }: { icon: typeof Tag; tint: "green" | "teal" | "orange"; title: string; none: string; label: string; unit: string; ready: string[]; value: string; onChange: (value: string) => void; testId: string }) {
  return (
    <Question icon={icon} tint={tint} title={title}>
      <div className="flex flex-wrap items-center gap-2">
        <Chip selected={value === ""} onClick={() => onChange("")} testId={`${testId}-none`}>{none}</Chip>
        {ready.map((one) => <Chip key={one} selected={value === one} onClick={() => onChange(one)}>{one}</Chip>)}
        <span className="w-36"><Unit unit={unit}><Input inputMode="decimal" aria-label={label} value={value} maxLength={9} placeholder="…" className="h-9 pr-14 font-semibold tabular-nums" onChange={(event) => onChange(event.target.value)} data-testid={testId} /></Unit></span>
      </div>
    </Question>
  )
}

/** The coupon as a customer hears of it, and what the till makes of a purchase with it. */
function CouponPreview({ draft, discount }: { draft: Draft; discount: string | null }) {
  const g = useTranslations("slice2.loyaltyGuide.promo.preview")
  const locale = useLocale()
  const [sample, setSample] = useState("100")
  const symbol = getCurrencySymbol(draft.currency)
  const total = number(sample) || 0
  const money = (value: number) => `${loyaltyNumber(value, locale, { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 })} ${symbol}`
  const answer = discount
    ? promoPreview(
        { id: "draft", code: draft.code || "CODE", discountType: draft.kind, discountValue: number(draft.value), currency: draft.kind === "fixed" ? draft.currency : null, minOrderAmount: optional(draft.minOrder), usageLimit: null, perCustomerLimit: null, validFrom: momentOf(draft.from, false), validUntil: momentOf(draft.until, true), isActive: draft.isActive },
        { subtotal: total, currency: draft.currency },
      )
    : null
  const off = answer?.ok ? (answer.amount ?? 0) : 0
  const why = answer && !answer.ok ? (answer.reason === "min_order_not_met" ? g("why.min", { amount: money(optional(draft.minOrder) ?? 0) }) : answer.reason === "not_yet_valid" ? g("why.early", { day: shownDay(draft.from) }) : answer.reason === "expired" ? g("why.late") : answer.reason === "inactive" ? g("why.off") : g("why.other")) : null
  return (
    <PreviewFrame title={g("title")} text={g("text")} testId="preview-coupon">
      <div className="relative overflow-hidden rounded-2xl bg-rose-700 px-5 pb-4 pt-5 text-white" aria-hidden>
        <p className="text-4xl font-extrabold leading-none tracking-tight">{discount ? `−${discount}` : "—"}</p>
        <p className="mt-2 text-sm">{draft.until ? g("until", { day: shownDay(draft.until) }) : g("noEnd")}</p>
        <div className="-mx-5 mt-4 border-t-2 border-dashed border-white/50 px-5 pt-3.5"><p className="break-all font-mono text-xl font-bold tracking-widest">{draft.code || g("noCode")}</p></div>
        <span className="absolute -left-3 bottom-[46px] h-6 w-6 rounded-full bg-stone-100 dark:bg-stone-900" /><span className="absolute -right-3 bottom-[46px] h-6 w-6 rounded-full bg-stone-100 dark:bg-stone-900" />
      </div>
      <div className="mt-5 border-t border-border pt-4 text-sm">
        <Labeled label={g("sample")}>{(props) => <Unit unit={symbol}><Input {...props} inputMode="decimal" value={sample} maxLength={9} className="bg-card pr-10 font-semibold tabular-nums" onChange={(event) => setSample(amountOnly(event.target.value))} data-testid="sample-amount" /></Unit>}</Labeled>
        {why ? <p className="mt-3 font-medium text-amber-900 dark:text-amber-200" role="status" data-testid="sample-why">{why}</p> : (
          <dl className="mt-3 space-y-1.5" data-testid="sample-result">
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{g("discount")}</dt><dd className="font-medium tabular-nums">−{money(off)}</dd></div>
            <div className="flex justify-between gap-3 border-t border-border pt-1.5 text-base"><dt className="font-semibold">{g("pay")}</dt><dd className="font-bold tabular-nums">{money(Math.max(0, total - off))}</dd></div>
          </dl>
        )}
      </div>
    </PreviewFrame>
  )
}
