"use client"

/**
 * What points are given for: the list of rules and the form that makes one in three steps — for what, how many, on what
 * terms — with the points each tier would get beside it, counted by the rule engine itself (`earnPreview`).
 * What a rule is for stays as it was once the rule exists. A rule gives points one way: by the amount, or a fixed number.
 */
import { useEffect, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Cake, CalendarDays, ChevronDown, ClipboardCheck, Coins, Crown, Gift, Handshake, MessageSquareHeart, NotebookPen, Plus, ReceiptText, Save, Settings2, ShoppingBag, Sparkles, UserPlus, Users, type LucideIcon } from "lucide-react"
import { CatalogHead, CatalogRow, DaysChoice, FirstLook, FormHead, Loading, OnOff, Refused, dayOf, momentOf, shownDay, useCatalog } from "@/components/loyalty/guided/catalog"
import { ChoiceTile, Chip, GuidedLayout, IconTile, Labeled, PreviewFrame, Question, StepCard, StepNav, StepRail, SwitchLine, Unit, type Tint } from "@/components/loyalty/guided/guided"
import { LoyaltyConfirmDialog } from "@/components/loyalty/loyalty-confirm-dialog"
import { loyaltyNumber } from "@/components/loyalty/loyalty-number"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { getCurrencySymbol, defaultCurrencyCode } from "@/lib/currency"
import { MAX_POINTS_FLAT, MAX_POINTS_RATE, type EarnRuleTrigger } from "@/lib/loyalty/limits"
import { earnPreview, type PreviewTier } from "@/lib/loyalty/preview"
import { seedLanguage, shownRuleName, shownTier } from "@/lib/loyalty/seed-texts"
import { tierColor } from "@/lib/loyalty/tier-colors"

interface RuleRow {
  id: string
  name: string
  trigger: EarnRuleTrigger
  pointsRate: number | null
  pointsFlat: number | null
  minOrderAmount: number | null
  productCategory: string | null
  priority: number
  applyTierMultiplier: boolean
  isActive: boolean
  validFrom: string | null
  validUntil: string | null
}

interface Draft {
  name: string
  trigger: EarnRuleTrigger
  way: "rate" | "flat"
  points: string
  minOrder: string
  category: string
  priority: string
  tiers: boolean
  from: string
  until: string
  isActive: boolean
}

/** What a rule may be for, each with the picture it has everywhere in the module. */
const WHY: Array<{ key: EarnRuleTrigger; icon: LucideIcon; tint: Tint; flat: string }> = [
  { key: "purchase", icon: ShoppingBag, tint: "green", flat: "100" },
  { key: "signup", icon: UserPlus, tint: "teal", flat: "100" },
  { key: "birthday", icon: Cake, tint: "rose", flat: "100" },
  { key: "referral", icon: Users, tint: "orange", flat: "250" },
  { key: "review", icon: MessageSquareHeart, tint: "amber", flat: "50" },
  { key: "survey", icon: ClipboardCheck, tint: "teal", flat: "50" },
  { key: "deal_won", icon: Handshake, tint: "green", flat: "100" },
  { key: "custom", icon: Settings2, tint: "stone", flat: "100" },
]
const lookOf = (trigger: string) => WHY.find((row) => row.key === trigger) ?? WHY[WHY.length - 1]
/** Only these know an amount to count from. */
const byAmount = (trigger: EarnRuleTrigger) => trigger === "purchase" || trigger === "deal_won"

const STEPS = ["why", "points", "terms"] as const
type Step = (typeof STEPS)[number]
type Gap = "points" | "whole" | "much" | "name" | "days"

const number = (value: string) => Number(value.replace(",", ".").trim())
const amountOnly = (value: string) => value.replace(/[^\d.,]/g, "")
const optional = (value: string) => (value.trim() === "" ? null : number(value))
const written = (value: number | null) => (value === null ? "" : String(value))

function gapOf(step: Step, draft: Draft): Gap | null {
  if (step === "points") {
    const points = number(draft.points)
    if (!(points > 0)) return "points"
    if (draft.way === "flat" && !Number.isInteger(points)) return "whole"
    if (points > (draft.way === "flat" ? MAX_POINTS_FLAT : MAX_POINTS_RATE)) return "much"
  }
  if (step === "terms") {
    if (!draft.name.trim()) return "name"
    if (draft.from && draft.until && draft.from > draft.until) return "days"
  }
  return null
}

export function EarnRulesSection({ embedded = false }: { embedded?: boolean } = {}) {
  const t = useTranslations("slice2.loyaltyEarnRules")
  const g = useTranslations("slice2.loyaltyGuide.earn")
  const tc = useTranslations("slice2.common")
  const locale = useLocale()
  const { rows, failed, busy, load, send } = useCatalog<RuleRow>("/api/v1/loyalty-earn-rules", "rules")
  const [open, setOpen] = useState<RuleRow | "new" | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const [going, setGoing] = useState<RuleRow | null>(null)
  const nameOf = (row: RuleRow) => shownRuleName(row.name, seedLanguage(locale))
  const symbol = getCurrencySymbol()

  if (open) return <RuleForm row={open === "new" ? null : open} busy={busy} send={send} onDone={() => setOpen(null)} />

  async function change(row: RuleRow, isActive: boolean) {
    const answer = await send("PATCH", `/${row.id}`, { isActive })
    setRefused(answer.ok ? null : tc("errorGeneric"))
  }
  async function remove(row: RuleRow) {
    const answer = await send("DELETE", `/${row.id}`)
    setGoing(null)
    setRefused(answer.ok ? null : tc("errorDeleteFailed"))
  }
  const make = <Button size="lg" className="px-6" onClick={() => { setRefused(null); setOpen("new") }} data-testid="catalog-new"><Plus /> {t("newRule")}</Button>

  return (
    <div className="mx-auto max-w-6xl">
      <CatalogHead icon={Coins} tint="amber" title={t("title")} text={t("subtitle")} help="loyalty-earn-rules" embedded={embedded}>{rows && rows.length > 0 && make}</CatalogHead>
      {refused && <Refused text={refused} />}
      {failed && !rows && <Refused text={tc("errorFetchFailed")} onRetry={() => void load()} />}
      {!rows && !failed && <Loading />}
      {rows?.length === 0 && <FirstLook icon={Coins} tint="amber" title={t("emptyTitle")} text={t("emptyDesc")}>{make}</FirstLook>}
      {rows && rows.length > 0 && (
        <OnOff rows={rows}>
          {(shown) => shown.map((row) => {
            const look = lookOf(row.trigger)
            return (
              <CatalogRow
                key={row.id} active={row.isActive} busy={busy} onActive={(next) => void change(row, next)} onEdit={() => { setRefused(null); setOpen(row) }} onDelete={() => setGoing(row)}
                picture={<IconTile icon={look.icon} tint={look.tint} />}
                title={nameOf(row)}
                text={[
                  t(`triggers.${row.trigger}`),
                  row.minOrderAmount ? g("line.min", { amount: `${loyaltyNumber(row.minOrderAmount, locale)} ${symbol}` }) : null,
                  row.applyTierMultiplier ? g("line.tiers") : null,
                  row.validUntil ? g("line.until", { day: shownDay(dayOf(row.validUntil)) }) : null,
                ].filter(Boolean).join(" · ")}
              >
                <p className="text-base font-semibold tabular-nums @[720px]:w-44 @[720px]:text-right">{row.pointsRate !== null ? g("line.rate", { points: loyaltyNumber(row.pointsRate, locale), symbol }) : g("line.flat", { points: loyaltyNumber(row.pointsFlat ?? 0, locale) })}</p>
              </CatalogRow>
            )
          })}
        </OnOff>
      )}
      <LoyaltyConfirmDialog
        open={Boolean(going)} busy={busy} confirmLabel={tc("delete")} cancelLabel={tc("cancel")}
        title={going ? t("deleteDialogTitle", { name: nameOf(going) }) : ""} description={g("deleteText")}
        onOpenChange={(next) => { if (!next) setGoing(null) }} onConfirm={() => { if (going) void remove(going) }}
      />
    </div>
  )
}

const LOOK = { why: { icon: Gift, tint: "orange" }, points: { icon: Coins, tint: "amber" }, terms: { icon: NotebookPen, tint: "teal" } } as const

function RuleForm({ row, busy, send, onDone }: { row: RuleRow | null; busy: boolean; send: ReturnType<typeof useCatalog<RuleRow>>["send"]; onDone: () => void }) {
  const t = useTranslations("slice2.loyaltyEarnRules")
  const g = useTranslations("slice2.loyaltyGuide.earn")
  const c = useTranslations("slice2.loyaltyGuide.common")
  const tc = useTranslations("slice2.common")
  const locale = useLocale()
  const symbol = getCurrencySymbol()
  const first = row ? shownRuleName(row.name, seedLanguage(locale)) : t("defaultRuleNames.purchase")
  const [draft, setDraft] = useState<Draft>(() => row
    ? { name: first, trigger: row.trigger, way: row.pointsRate !== null ? "rate" : "flat", points: written(row.pointsRate ?? row.pointsFlat), minOrder: written(row.minOrderAmount), category: row.productCategory ?? "", priority: String(row.priority), tiers: row.applyTierMultiplier, from: dayOf(row.validFrom), until: dayOf(row.validUntil), isActive: row.isActive }
    : { name: first, trigger: "purchase", way: "rate", points: "1", minOrder: "", category: "", priority: "0", tiers: true, from: "", until: "", isActive: true })
  const [step, setStep] = useState<Step>(row ? "points" : "why")
  const [gap, setGap] = useState<Gap | null>(null)
  const [tried, setTried] = useState<ReadonlySet<Step>>(new Set())
  const [refused, setRefused] = useState<string | null>(null)
  const [finer, setFiner] = useState(Boolean(row && (row.productCategory || row.priority !== 0)))
  const top = useRef<HTMLDivElement>(null)
  const change = (part: Partial<Draft>) => { setDraft((now) => ({ ...now, ...part })); setGap(null); setRefused(null) }
  const said = (...gaps: Gap[]) => (gap && gaps.includes(gap) ? g(`gaps.${gap}`) : null)
  const at = STEPS.indexOf(step)
  const amount = byAmount(draft.trigger)

  useEffect(() => {
    if (gap) top.current?.querySelector<HTMLElement>("[data-problem] input")?.focus()
  }, [gap])

  /** Another reason brings its own usual points and its own name, unless the name was written by hand. */
  function choose(trigger: EarnRuleTrigger) {
    const own = draft.name.trim() && !WHY.some((one) => draft.name === t(`defaultRuleNames.${one.key}`))
    const rate = byAmount(trigger)
    change({ trigger, name: own ? draft.name : t(`defaultRuleNames.${trigger}`), way: rate ? "rate" : "flat", points: rate ? "1" : lookOf(trigger).flat, minOrder: rate ? draft.minOrder : "", tiers: rate })
  }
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
    const answer = await send(row ? "PATCH" : "POST", row ? `/${row.id}` : "", {
      // A default name is shown in the screen's language: it goes only when it was changed.
      ...(row && draft.name.trim() === first ? {} : { name: draft.name.trim() }),
      ...(row ? {} : { trigger: draft.trigger }),
      pointsRate: draft.way === "rate" ? number(draft.points) : null,
      pointsFlat: draft.way === "flat" ? number(draft.points) : null,
      minOrderAmount: amount ? optional(draft.minOrder) : row ? row.minOrderAmount : null,
      productCategory: draft.category.trim() || null,
      priority: Math.trunc(Number(draft.priority)) || 0,
      applyTierMultiplier: draft.tiers,
      isActive: draft.isActive,
      // A day the person did not touch keeps the hour it was stored with.
      ...(row && draft.from === dayOf(row.validFrom) ? {} : { validFrom: momentOf(draft.from, false) }),
      ...(row && draft.until === dayOf(row.validUntil) ? {} : { validUntil: momentOf(draft.until, true) }),
    })
    if (answer.ok) return onDone()
    setRefused(tc("errorGeneric"))
  }

  const points = number(draft.points)
  const value: Record<Step, string | null> = {
    why: t(`triggers.${draft.trigger}`),
    points: points > 0 ? (draft.way === "rate" ? g("line.rate", { points: loyaltyNumber(points, locale), symbol }) : g("line.flat", { points: loyaltyNumber(points, locale) })) : null,
    terms: draft.until ? c("days.untilShort", { day: shownDay(draft.until) }) : c("days.always"),
  }
  const rail = STEPS.map((key) => {
    const good = gapOf(key, draft) === null
    return { key, title: g(`steps.${key}`), ...LOOK[key], value: value[key], done: good && (row !== null || STEPS.indexOf(key) < at), wrong: tried.has(key) && !good }
  })

  return (
    <div ref={top} className="mx-auto max-w-6xl" data-testid="rule-form">
      <FormHead title={row ? first : t("newRule")} back={g("back")} onBack={onDone} />
      <div className="space-y-4">
        <StepRail steps={rail} current={step} onPick={(key) => { setStep(key); setGap(null) }} label={g("rail")} />
        {refused && <Refused text={refused} />}
        <GuidedLayout preview={<PointsPreview draft={draft} name={draft.name} />}>
          <StepCard
            key={step} title={g(`${step}Title`)} text={row && step === "why" ? g("whyFixed") : g(`${step}Text`)} testId={`step-card-${step}`}
            footer={
              <StepNav back={at > 0 ? () => { setStep(STEPS[at - 1]); setGap(null) } : undefined} backLabel={c("back")} next={at < STEPS.length - 1 ? goOn : undefined} nextLabel={at < STEPS.length - 1 ? c("next", { step: g(`steps.${STEPS[at + 1]}`) }) : undefined} quiet={row !== null}>
                {(row !== null || at === STEPS.length - 1) && <Button type="button" size="lg" className="max-sm:order-first max-sm:w-full" aria-disabled={busy} onClick={() => void save()} data-testid="form-save"><Save /> {row ? tc("save") : g("save")}</Button>}
              </StepNav>
            }
          >
            {step === "why" && (
              <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label={g("whyTitle")}>
                {WHY.map((one) => <ChoiceTile key={one.key} selected={draft.trigger === one.key} disabled={row !== null} icon={one.icon} tint={one.tint} title={t(`triggers.${one.key}`)} text={g(`why.${one.key}`)} onClick={() => choose(one.key)} testId={`why-${one.key}`} />)}
              </div>
            )}
            {step === "points" && (
              <>
                {amount && (
                  <Question icon={Coins} tint="amber" title={g("points.wayTitle")}>
                    <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label={g("points.wayTitle")}>
                      <ChoiceTile selected={draft.way === "rate"} icon={ReceiptText} tint="amber" title={g("points.rate")} text={g("points.rateText")} onClick={() => change({ way: "rate", points: draft.way === "rate" ? draft.points : "1" })} testId="way-rate" />
                      <ChoiceTile selected={draft.way === "flat"} icon={Gift} tint="amber" title={g("points.flat")} text={g("points.flatText")} onClick={() => change({ way: "flat", points: draft.way === "flat" ? draft.points : lookOf(draft.trigger).flat })} testId="way-flat" />
                    </div>
                  </Question>
                )}
                <Question icon={Sparkles} tint="orange" title={draft.way === "rate" ? g("points.rateTitle", { symbol }) : g("points.flatTitle")}>
                  <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
                    <Labeled label={g("points.label")} problem={said("points", "whole", "much")} className="w-44">
                      {(props) => <Unit unit={g("points.unit")}><Input {...props} inputMode="decimal" maxLength={8} value={draft.points} className="h-12 pr-14 text-xl font-bold tabular-nums md:text-xl" onChange={(event) => change({ points: amountOnly(event.target.value) })} data-testid="rule-points" /></Unit>}
                    </Labeled>
                    <div className="flex flex-wrap gap-2 pb-1.5">{(draft.way === "rate" ? ["1", "2", "5", "10"] : ["50", "100", "250", "500"]).map((ready) => <Chip key={ready} selected={draft.points === ready} onClick={() => change({ points: ready })}>{ready}</Chip>)}</div>
                  </div>
                </Question>
                {amount && (
                  <Question icon={ShoppingBag} tint="green" title={g("points.minTitle")}>
                    <div className="flex flex-wrap items-center gap-2">
                      <Chip selected={draft.minOrder === ""} onClick={() => change({ minOrder: "" })}>{g("points.any")}</Chip>
                      {["10", "20", "50"].map((ready) => <Chip key={ready} selected={draft.minOrder === ready} onClick={() => change({ minOrder: ready })}>{g("points.from", { amount: `${ready} ${symbol}` })}</Chip>)}
                      <span className="w-32"><Unit unit={symbol}><Input inputMode="decimal" aria-label={g("points.minLabel")} value={draft.minOrder} maxLength={9} placeholder="…" className="h-9 pr-9 font-semibold tabular-nums" onChange={(event) => change({ minOrder: amountOnly(event.target.value) })} data-testid="rule-min" /></Unit></span>
                    </div>
                  </Question>
                )}
              </>
            )}
            {step === "terms" && (
              <>
                <Question icon={NotebookPen} tint="stone" title={g("terms.nameTitle")} hint={g("terms.nameHint")}>
                  <Labeled label={t("fieldName")} problem={said("name")}>{(props) => <Input {...props} value={draft.name} maxLength={100} className="h-11 font-medium" onChange={(event) => change({ name: event.target.value })} data-testid="rule-name" />}</Labeled>
                </Question>
                <Question icon={CalendarDays} tint="amber" title={g("terms.daysTitle")}>
                  <DaysChoice from={draft.from} until={draft.until} onChange={change} problem={said("days")} />
                </Question>
                <div className="space-y-3">
                  <SwitchLine checked={draft.tiers} onChange={(tiers) => change({ tiers })} icon={Crown} title={g("terms.tiers")} text={g("terms.tiersText")} testId="rule-tiers" />
                  <SwitchLine checked={draft.isActive} onChange={(isActive) => change({ isActive })} icon={Coins} title={draft.isActive ? g("active.on") : g("active.off")} text={draft.isActive ? g("active.onText") : g("active.offText")} testId="form-active" />
                </div>
                <div>
                  <button type="button" aria-expanded={finer} onClick={() => setFiner(!finer)} className="inline-flex items-center gap-1.5 rounded-lg py-1 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" data-testid="rule-finer">{g("terms.finer")} <ChevronDown className={`h-4 w-4 transition-transform ${finer ? "rotate-180" : ""}`} aria-hidden /></button>
                  {finer && (
                    <div className="mt-3 grid gap-4 sm:grid-cols-2">
                      <Labeled label={t("fieldProductCategory")}>{(props) => <Input {...props} value={draft.category} maxLength={100} className="h-11" onChange={(event) => change({ category: event.target.value })} />}</Labeled>
                      <Labeled label={g("terms.priority")} hint={g("terms.priorityHint")}>{(props) => <Input {...props} inputMode="numeric" value={draft.priority} maxLength={6} className="h-11 tabular-nums" onChange={(event) => change({ priority: event.target.value.replace(/[^\d-]/g, "") })} />}</Labeled>
                    </div>
                  )}
                </div>
              </>
            )}
          </StepCard>
        </GuidedLayout>
      </div>
    </div>
  )
}

/** What a customer gets by this rule alone, tier by tier, for an amount that can be tried. */
function PointsPreview({ draft, name }: { draft: Draft; name: string }) {
  const t = useTranslations("slice2.loyaltyEarnRules")
  const g = useTranslations("slice2.loyaltyGuide.earn.preview")
  const locale = useLocale()
  const symbol = getCurrencySymbol()
  const [sample, setSample] = useState("100")
  const [tiers, setTiers] = useState<PreviewTier[]>([])
  useEffect(() => {
    let gone = false
    fetch("/api/v1/loyalty-tiers").then((response) => (response.ok ? response.json() : null)).then((json: { tiers?: PreviewTier[] } | null) => { if (!gone) setTiers(json?.tiers ?? []) }).catch(() => {})
    return () => { gone = true }
  }, [])
  const points = number(draft.points)
  const amount = byAmount(draft.trigger)
  const min = optional(draft.minOrder) ?? 0
  const rows = points > 0
    ? earnPreview(
        [{ id: "draft", name, trigger: draft.trigger, pointsRate: draft.way === "rate" ? points : null, pointsFlat: draft.way === "flat" ? points : null, minOrderAmount: amount ? optional(draft.minOrder) : null, productCategory: null, priority: 0, applyTierMultiplier: draft.tiers, isActive: true, validFrom: null, validUntil: null, createdAt: new Date(0) }],
        tiers, { trigger: draft.trigger, orderAmount: number(sample) || 0, currency: defaultCurrencyCode() },
      )
    : []
  const look = lookOf(draft.trigger)
  const tierName = (code: string | null) => {
    const tier = tiers.find((one) => one.code === code)
    return tier ? shownTier({ ...tier, name: tier.name ?? tier.code }, seedLanguage(locale)).name : g("customer")
  }
  const nothing = rows.length > 0 && rows.every((row) => row.award === 0)
  return (
    <PreviewFrame title={g("title")} text={g("text")} testId="preview-points">
      <div className="flex items-center gap-3 rounded-xl bg-card p-3.5"><IconTile icon={look.icon} tint={look.tint} /><p className="min-w-0 break-words font-semibold leading-snug">{t(`triggers.${draft.trigger}`)}</p></div>
      {amount && <Labeled label={g("sample")} className="mt-4">{(props) => <Unit unit={symbol}><Input {...props} inputMode="decimal" value={sample} maxLength={9} className="bg-card pr-10 font-semibold tabular-nums" onChange={(event) => setSample(amountOnly(event.target.value))} data-testid="sample-amount" /></Unit>}</Labeled>}
      {nothing ? <p className="mt-4 text-sm font-medium text-amber-900 dark:text-amber-200" role="status" data-testid="sample-why">{g("less", { amount: `${loyaltyNumber(min, locale)} ${symbol}` })}</p> : (
        <ul className="mt-4 space-y-2 text-sm" data-testid="sample-result">
          {rows.map((row) => (
            <li key={row.tierCode ?? "none"} className="flex items-center gap-3">
              <span className={`h-5 w-2 shrink-0 rounded-full ${tierColor(row.tierCode)}`} aria-hidden />
              <span className="min-w-0 flex-1 break-words">{tierName(row.tierCode)}</span>
              <b className="text-base font-bold tabular-nums">+{loyaltyNumber(row.award, locale)}</b><span className="text-muted-foreground">{g("points")}</span>
            </li>
          ))}
        </ul>
      )}
    </PreviewFrame>
  )
}
