"use client"

/**
 * What customers spend their points on: the list and one form of three questions — what the gift is, how many points it
 * costs, how many there are — with the card a customer sees beside it, and what the cost means in purchases when the
 * program has a rule that gives points by the amount.
 */
import { useEffect, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Coffee, Coins, Gift, Infinity as Endless, Package, PackageCheck, Percent, Plus, Save, ShoppingBag, Sparkles, Truck, type LucideIcon } from "lucide-react"
import { CatalogHead, CatalogRow, FirstLook, FormHead, Loading, OnOff, Refused, useCatalog } from "@/components/loyalty/guided/catalog"
import { ChoiceTile, Chip, GuidedLayout, IconTile, Labeled, PreviewFrame, Question, StepCard, StepNav, SwitchLine, Unit } from "@/components/loyalty/guided/guided"
import { LoyaltyConfirmDialog } from "@/components/loyalty/loyalty-confirm-dialog"
import { loyaltyNumber } from "@/components/loyalty/loyalty-number"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { getCurrencySymbol } from "@/lib/currency"

interface RewardRow {
  id: string
  name: string
  description: string | null
  pointsCost: number
  stockLimit: number | null
  isActive: boolean
}
type Gap = "name" | "cost" | "stock"

const IDEAS: Array<{ key: "freeCoffee" | "discount10" | "giftItem" | "freeDelivery"; icon: LucideIcon; cost: string }> = [
  { key: "freeCoffee", icon: Coffee, cost: "100" },
  { key: "discount10", icon: Percent, cost: "250" },
  { key: "giftItem", icon: Gift, cost: "500" },
  { key: "freeDelivery", icon: Truck, cost: "150" },
]
const digits = (value: string) => value.replace(/\D/g, "")

export function RewardsSection({ embedded = false }: { embedded?: boolean } = {}) {
  const t = useTranslations("slice2.loyaltyRewards")
  const g = useTranslations("slice2.loyaltyGuide.reward")
  const tc = useTranslations("slice2.common")
  const locale = useLocale()
  const { rows, failed, busy, load, send } = useCatalog<RewardRow>("/api/v1/loyalty-rewards", "rewards")
  const [open, setOpen] = useState<RewardRow | "new" | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const [going, setGoing] = useState<RewardRow | null>(null)

  if (open) return <RewardForm row={open === "new" ? null : open} busy={busy} send={send} onDone={() => setOpen(null)} />

  async function change(row: RewardRow, isActive: boolean) {
    const answer = await send("PATCH", `/${row.id}`, { isActive })
    setRefused(answer.ok ? null : tc("errorGeneric"))
  }
  async function remove(row: RewardRow) {
    const answer = await send("DELETE", `/${row.id}`)
    setGoing(null)
    setRefused(answer.ok ? null : tc("errorDeleteFailed"))
  }
  const make = <Button size="lg" className="px-6" onClick={() => { setRefused(null); setOpen("new") }} data-testid="catalog-new"><Plus /> {t("newReward")}</Button>

  return (
    <div className="mx-auto max-w-6xl">
      <CatalogHead icon={Gift} tint="orange" title={t("title")} text={t("subtitle")} help="loyalty-builder" embedded={embedded}>{rows && rows.length > 0 && make}</CatalogHead>
      {refused && <Refused text={refused} />}
      {failed && !rows && <Refused text={tc("errorFetchFailed")} onRetry={() => void load()} />}
      {!rows && !failed && <Loading />}
      {rows?.length === 0 && <FirstLook icon={Gift} tint="orange" title={t("emptyTitle")} text={t("emptyDesc")}>{make}</FirstLook>}
      {rows && rows.length > 0 && (
        <OnOff rows={rows}>
          {(shown) => shown.map((row) => (
            <CatalogRow key={row.id} active={row.isActive} busy={busy} onActive={(next) => void change(row, next)} onEdit={() => { setRefused(null); setOpen(row) }} onDelete={() => setGoing(row)} picture={<IconTile icon={Gift} tint="orange" />} title={row.name} text={row.description}>
              <div className="@[720px]:w-36 @[720px]:text-right">
                <p className="text-base font-semibold tabular-nums">{g("points", { count: loyaltyNumber(row.pointsCost, locale) })}</p>
                <p className="text-sm text-muted-foreground">{row.stockLimit === null ? t("unlimited") : t("inStock", { n: loyaltyNumber(row.stockLimit, locale) })}</p>
              </div>
            </CatalogRow>
          ))}
        </OnOff>
      )}
      <LoyaltyConfirmDialog
        open={Boolean(going)} busy={busy} confirmLabel={tc("delete")} cancelLabel={tc("cancel")}
        title={going ? t("deleteDialogTitle", { name: going.name }) : ""} description={g("deleteText")}
        onOpenChange={(next) => { if (!next) setGoing(null) }} onConfirm={() => { if (going) void remove(going) }}
      />
    </div>
  )
}

/** Points per unit of money by the program's own purchase rule; null when it has none that counts by the amount. */
function usePurchaseRate(): number | null {
  const [rate, setRate] = useState<number | null>(null)
  useEffect(() => {
    let gone = false
    fetch("/api/v1/loyalty-earn-rules")
      .then((response) => (response.ok ? response.json() : null))
      .then((json: { rules?: Array<{ trigger: string; pointsRate: number | null; isActive: boolean }> } | null) => {
        const rule = json?.rules?.find((one) => one.trigger === "purchase" && one.isActive && (one.pointsRate ?? 0) > 0)
        if (!gone) setRate(rule?.pointsRate ?? null)
      })
      .catch(() => {})
    return () => { gone = true }
  }, [])
  return rate
}

function RewardForm({ row, busy, send, onDone }: { row: RewardRow | null; busy: boolean; send: ReturnType<typeof useCatalog<RewardRow>>["send"]; onDone: () => void }) {
  const t = useTranslations("slice2.loyaltyRewards")
  const g = useTranslations("slice2.loyaltyGuide.reward")
  const c = useTranslations("slice2.loyaltyGuide.common")
  const tc = useTranslations("slice2.common")
  const locale = useLocale()
  const symbol = getCurrencySymbol()
  const rate = usePurchaseRate()
  const [draft, setDraft] = useState({ name: row?.name ?? "", note: row?.description ?? "", cost: row ? String(row.pointsCost) : "", limited: row?.stockLimit != null, stock: row?.stockLimit != null ? String(row.stockLimit) : "", isActive: row?.isActive ?? true })
  const [gap, setGap] = useState<Gap | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const top = useRef<HTMLDivElement>(null)
  const change = (part: Partial<typeof draft>) => { setDraft((now) => ({ ...now, ...part })); setGap(null); setRefused(null) }
  const said = (one: Gap) => (gap === one ? g(`gaps.${one}`) : null)
  const cost = Number(draft.cost) || 0

  useEffect(() => {
    if (gap) top.current?.querySelector<HTMLElement>("[data-problem] input")?.focus()
  }, [gap])

  async function save() {
    if (!draft.name.trim()) return setGap("name")
    if (cost <= 0) return setGap("cost")
    if (draft.limited && draft.stock === "") return setGap("stock")
    const answer = await send(row ? "PATCH" : "POST", row ? `/${row.id}` : "", { name: draft.name.trim(), description: draft.note.trim() || null, pointsCost: cost, stockLimit: draft.limited ? Number(draft.stock) : null, isActive: draft.isActive })
    if (answer.ok) return onDone()
    setRefused(tc("errorGeneric"))
  }

  const has = Math.round(cost * 0.6)
  return (
    <div ref={top} className="mx-auto max-w-6xl" data-testid="reward-form">
      <FormHead title={row ? row.name : t("newReward")} back={g("back")} onBack={onDone} />
      {refused && <Refused text={refused} />}
      <GuidedLayout preview={
        <PreviewFrame title={g("preview.title")} text={g("preview.text")} testId="preview-reward">
          <div className="rounded-2xl bg-card p-5 text-center" aria-hidden>
            <IconTile icon={IDEAS.find((idea) => t(`examples.${idea.key}`) === draft.name)?.icon ?? Gift} tint="orange" size="lg" className="mx-auto" />
            <p className="mt-3 break-words text-lg font-bold leading-snug">{draft.name.trim() || g("unnamed")}</p>
            {draft.note.trim() && <p className="mt-0.5 break-words text-sm leading-5 text-muted-foreground">{draft.note.trim()}</p>}
            <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-orange-100 px-3.5 py-1.5 text-sm font-bold text-orange-900 dark:bg-orange-950/60 dark:text-orange-100"><Coins className="h-4 w-4" /> {g("points", { count: loyaltyNumber(cost, locale) })}</p>
            {cost > 1 && (
              <div className="mt-5 text-left">
                <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full w-3/5 rounded-full bg-primary" /></div>
                <p className="mt-1.5 text-sm text-muted-foreground">{g("preview.left", { has: loyaltyNumber(has, locale), left: loyaltyNumber(cost - has, locale) })}</p>
              </div>
            )}
          </div>
          {cost > 0 && rate !== null && <p className="mt-4 flex items-start gap-2.5 text-sm leading-6" data-testid="reward-means"><ShoppingBag className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />{g("preview.means", { amount: `${loyaltyNumber(Math.ceil(cost / rate), locale)} ${symbol}` })}</p>}
        </PreviewFrame>
      }>
        <StepCard title={g("title")} text={g("text")} footer={
          <StepNav back={onDone} backLabel={tc("cancel")}><Button type="button" size="lg" className="max-sm:order-first max-sm:w-full" aria-disabled={busy} onClick={() => void save()} data-testid="form-save"><Save /> {tc("save")}</Button></StepNav>
        }>
          <Question icon={Gift} tint="orange" title={g("name.title")} hint={g("name.hint")}>
            {!row && !draft.name && (
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <span className="text-sm text-muted-foreground">{c("ideas")}</span>
                {IDEAS.map((idea) => <Chip key={idea.key} testId={`idea-${idea.key}`} onClick={() => change({ name: t(`examples.${idea.key}`), note: g(`ideas.${idea.key}`), cost: draft.cost || idea.cost })}><idea.icon aria-hidden /> {t(`examples.${idea.key}`)}</Chip>)}
              </div>
            )}
            <div className="grid gap-4">
              <Labeled label={t("fieldName")} problem={said("name")}>{(props) => <Input {...props} value={draft.name} maxLength={100} placeholder={t("phName")} className="h-12 text-lg font-semibold md:text-lg" onChange={(event) => change({ name: event.target.value })} data-testid="reward-name" />}</Labeled>
              <Labeled label={g("name.note")}>{(props) => <Input {...props} value={draft.note} maxLength={500} placeholder={g("name.noteExample")} className="h-11" onChange={(event) => change({ note: event.target.value })} data-testid="reward-note" />}</Labeled>
            </div>
          </Question>
          <Question icon={Coins} tint="amber" title={g("cost.title")} hint={g("cost.hint")}>
            <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
              <Labeled label={g("cost.label")} problem={said("cost")} className="w-44">{(props) => <Unit unit={t("pts")}><Input {...props} inputMode="numeric" value={draft.cost} maxLength={9} className="h-12 pr-14 text-xl font-bold tabular-nums md:text-xl" onChange={(event) => change({ cost: digits(event.target.value) })} data-testid="reward-cost" /></Unit>}</Labeled>
              <div className="flex flex-wrap gap-2 pb-1.5">{["100", "250", "500", "1000"].map((ready) => <Chip key={ready} selected={draft.cost === ready} onClick={() => change({ cost: ready })}>{loyaltyNumber(Number(ready), locale)}</Chip>)}</div>
            </div>
          </Question>
          <Question icon={PackageCheck} tint="teal" title={g("stock.title")}>
            <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label={g("stock.title")}>
              <ChoiceTile selected={!draft.limited} icon={Endless} tint="teal" title={g("stock.endless")} text={g("stock.endlessText")} onClick={() => change({ limited: false })} testId="stock-endless" />
              <ChoiceTile selected={draft.limited} icon={Package} tint="teal" title={g("stock.limited")} text={g("stock.limitedText")} onClick={() => change({ limited: true })} testId="stock-limited" />
            </div>
            {draft.limited && <Labeled label={g("stock.label")} problem={said("stock")} className="mt-4 w-44">{(props) => <Unit unit={g("stock.unit")}><Input {...props} inputMode="numeric" value={draft.stock} maxLength={7} className="h-11 pr-14 font-semibold tabular-nums" onChange={(event) => change({ stock: digits(event.target.value) })} data-testid="reward-stock" /></Unit>}</Labeled>}
          </Question>
          <SwitchLine checked={draft.isActive} onChange={(isActive) => change({ isActive })} icon={Sparkles} title={draft.isActive ? g("active.on") : g("active.off")} text={draft.isActive ? undefined : g("active.offText")} testId="form-active" />
        </StepCard>
      </GuidedLayout>
    </div>
  )
}
