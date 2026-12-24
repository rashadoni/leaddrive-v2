"use client"

/**
 * The tier ladder: the list and one form of three questions — what the tier is called, when a customer reaches it, how many
 * more points they earn there — with the whole ladder beside it and this tier standing in its place.
 * The code is the tier's identity inside the program: it is made from the name once and never changes.
 */
import { useEffect, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Crown, Flag, NotebookPen, Plus, Save, Sparkles, TrendingUp } from "lucide-react"
import { CatalogHead, CatalogRow, FirstLook, FormHead, Loading, OnOff, Refused, useCatalog } from "@/components/loyalty/guided/catalog"
import { Chip, GuidedLayout, Labeled, PreviewFrame, Question, StepCard, StepNav, SwitchLine, Unit } from "@/components/loyalty/guided/guided"
import { LoyaltyConfirmDialog } from "@/components/loyalty/loyalty-confirm-dialog"
import { loyaltyNumber } from "@/components/loyalty/loyalty-number"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { fieldNameFromLabel } from "@/lib/list-columns"
import { MAX_TIER_CODE_LEN, MAX_TIER_MULTIPLIER } from "@/lib/loyalty/limits"
import { seedLanguage, shownTier } from "@/lib/loyalty/seed-texts"
import { tierColor } from "@/lib/loyalty/tier-colors"

interface TierRow {
  id: string
  code: string
  name: string
  description: string | null
  minLifetimePoints: number
  multiplier: number
  isActive: boolean
}
type Gap = "name" | "points" | "times"

const number = (value: string) => Number(value.replace(",", ".").trim())

/** The tier's code from its name: Latin letters, digits and «_», beginning with a letter, unlike any other of the ladder. */
export function tierCodeOf(name: string, taken: readonly string[]): string {
  const plain = fieldNameFromLabel(name).slice(0, MAX_TIER_CODE_LEN - 8)
  const base = /^[a-z]/.test(plain) ? plain : `tier_${plain}`
  if (!taken.includes(base)) return base
  for (let n = 2; ; n += 1) if (!taken.includes(`${base}_${n}`)) return `${base}_${n}`
}

function Rung({ code, tall = false }: { code: string | null; tall?: boolean }) {
  return <span className={`grid shrink-0 place-items-center rounded-xl ${tall ? "h-11 w-11" : "h-8 w-8"} ${tierColor(code)}`} aria-hidden><Crown className={tall ? "h-[22px] w-[22px]" : "h-4 w-4"} /></span>
}

export function TiersSection({ embedded = false }: { embedded?: boolean } = {}) {
  const t = useTranslations("slice2.loyaltyTiers")
  const g = useTranslations("slice2.loyaltyGuide.tier")
  const tc = useTranslations("slice2.common")
  const locale = useLocale()
  const { rows, failed, busy, load, send } = useCatalog<TierRow>("/api/v1/loyalty-tiers", "tiers")
  const [open, setOpen] = useState<TierRow | "new" | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const [going, setGoing] = useState<TierRow | null>(null)
  const shown = (row: TierRow) => shownTier(row, seedLanguage(locale))

  if (open) return <TierForm row={open === "new" ? null : open} tiers={rows ?? []} busy={busy} send={send} onDone={() => setOpen(null)} />

  async function seed() {
    const answer = await send("POST", "?seedDefaults=true")
    setRefused(answer.ok ? null : tc("errorGeneric"))
  }
  async function change(row: TierRow, isActive: boolean) {
    const answer = await send("PATCH", `/${row.id}`, { isActive })
    setRefused(answer.ok ? null : tc("errorGeneric"))
  }
  async function remove(row: TierRow) {
    const answer = await send("DELETE", `/${row.id}`)
    setGoing(null)
    setRefused(answer.ok ? null : tc("errorDeleteFailed"))
  }
  const start = () => { setRefused(null); setOpen("new") }

  return (
    <div className="mx-auto max-w-6xl">
      <CatalogHead icon={Crown} tint="orange" title={t("title")} text={g("subtitle")} help="loyalty-tiers" embedded={embedded}>
        {rows && rows.length > 0 && <Button size="lg" className="px-6" onClick={start} data-testid="catalog-new"><Plus /> {t("newTier")}</Button>}
      </CatalogHead>
      {refused && <Refused text={refused} />}
      {failed && !rows && <Refused text={tc("errorFetchFailed")} onRetry={() => void load()} />}
      {!rows && !failed && <Loading />}
      {rows?.length === 0 && (
        <FirstLook icon={Crown} tint="orange" title={t("emptyTitle")} text={g("first")}>
          <Button size="lg" className="px-6" onClick={() => void seed()} aria-disabled={busy} data-testid="tiers-seed"><Sparkles /> {t("seedDefaults")}</Button>
          <Button size="lg" variant="outline" className="px-6" onClick={start} data-testid="catalog-new"><Plus /> {t("newTier")}</Button>
        </FirstLook>
      )}
      {rows && rows.length > 0 && (
        <OnOff rows={[...rows].sort((a, b) => a.minLifetimePoints - b.minLifetimePoints)}>
          {(list) => list.map((row) => (
            <CatalogRow
              key={row.id} active={row.isActive} busy={busy} onActive={(next) => void change(row, next)} onEdit={() => { setRefused(null); setOpen(row) }} onDelete={() => setGoing(row)}
              picture={<Rung code={row.code} tall />} title={shown(row).name} text={shown(row).description}
            >
              <dl className="grid grid-cols-[8rem_5rem] gap-x-4 text-sm">
                <div><dt className="text-muted-foreground">{g("from")}</dt><dd className="text-base font-semibold tabular-nums">{g("points", { count: loyaltyNumber(row.minLifetimePoints, locale) })}</dd></div>
                <div><dt className="text-muted-foreground">{g("earns")}</dt><dd className="text-base font-semibold tabular-nums">×{loyaltyNumber(row.multiplier, locale)}</dd></div>
              </dl>
            </CatalogRow>
          ))}
        </OnOff>
      )}
      <LoyaltyConfirmDialog
        open={Boolean(going)} busy={busy} confirmLabel={tc("delete")} cancelLabel={tc("cancel")}
        title={going ? t("deleteDialogTitle", { name: shown(going).name }) : ""} description={g("deleteText")}
        onOpenChange={(next) => { if (!next) setGoing(null) }} onConfirm={() => { if (going) void remove(going) }}
      />
    </div>
  )
}

const TIMES = ["1", "1.1", "1.25", "1.5", "2"]

function TierForm({ row, tiers, busy, send, onDone }: { row: TierRow | null; tiers: TierRow[]; busy: boolean; send: ReturnType<typeof useCatalog<TierRow>>["send"]; onDone: () => void }) {
  const t = useTranslations("slice2.loyaltyTiers")
  const g = useTranslations("slice2.loyaltyGuide.tier")
  const tc = useTranslations("slice2.common")
  const locale = useLocale()
  const language = seedLanguage(locale)
  const before = row ? { name: shownTier(row, language).name, note: shownTier(row, language).description ?? "" } : { name: "", note: "" }
  const [draft, setDraft] = useState({ ...before, from: row ? String(row.minLifetimePoints) : "", times: row ? String(row.multiplier) : "1.1", isActive: row?.isActive ?? true })
  const [gap, setGap] = useState<Gap | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const top = useRef<HTMLDivElement>(null)
  const change = (part: Partial<typeof draft>) => { setDraft((now) => ({ ...now, ...part })); setGap(null); setRefused(null) }
  const said = (one: Gap) => (gap === one ? g(`gaps.${one}`, { max: MAX_TIER_MULTIPLIER }) : null)
  const times = number(draft.times)
  const from = draft.from.trim() === "" ? null : Number(draft.from)

  useEffect(() => {
    if (gap) top.current?.querySelector<HTMLElement>("[data-problem] input")?.focus()
  }, [gap])

  async function save() {
    if (!draft.name.trim()) return setGap("name")
    if (from === null) return setGap("points")
    if (!(times > 0 && times <= MAX_TIER_MULTIPLIER)) return setGap("times")
    // The words go only when they were changed, and then both: a default tier shown in this screen's language stays a
    // default one for readers of the other languages.
    const words = { name: draft.name.trim(), description: draft.note.trim() || null }
    const changed = !row || words.name !== before.name || words.description !== (before.note || null)
    const answer = await send(row ? "PATCH" : "POST", row ? `/${row.id}` : "", {
      ...(changed ? words : {}),
      ...(row ? {} : { code: tierCodeOf(draft.name, tiers.map((tier) => tier.code)) }),
      minLifetimePoints: from, multiplier: times, isActive: draft.isActive,
    })
    if (answer.ok) return onDone()
    setRefused(tc("errorGeneric"))
  }

  const ladder = [
    ...tiers.filter((tier) => tier.id !== row?.id && tier.isActive).map((tier) => ({ key: tier.id, code: tier.code as string | null, name: shownTier(tier, language).name, from: tier.minLifetimePoints, times: tier.multiplier, here: false })),
    { key: "here", code: row?.code ?? null, name: draft.name.trim() || g("unnamed"), from: from ?? 0, times: times > 0 ? times : 1, here: true },
  ].sort((a, b) => b.from - a.from || Number(b.here) - Number(a.here))

  return (
    <div ref={top} className="mx-auto max-w-6xl" data-testid="tier-form">
      <FormHead title={row ? before.name : t("newTier")} back={g("back")} onBack={onDone} />
      {refused && <Refused text={refused} />}
      <GuidedLayout preview={
        <PreviewFrame title={g("preview.title")} text={g("preview.text")} testId="preview-ladder">
          <ol className="space-y-1.5">
            {ladder.map((rung) => (
              <li key={rung.key} className={`flex items-center gap-3 rounded-xl p-2.5 ${rung.here ? "bg-card ring-2 ring-primary" : ""}`} aria-current={rung.here ? "true" : undefined}>
                <Rung code={rung.code} />
                <span className="min-w-0 flex-1"><b className="block break-words text-sm font-semibold leading-snug">{rung.name}</b><span className="text-xs text-muted-foreground">{g("preview.from", { count: loyaltyNumber(rung.from, locale) })}</span></span>
                <span className="text-right text-sm"><b className="font-bold tabular-nums">+{loyaltyNumber(Math.round(100 * rung.times), locale)}</b><span className="block text-xs text-muted-foreground">{g("preview.points")}</span></span>
              </li>
            ))}
          </ol>
          <p className="mt-4 text-sm leading-5 text-muted-foreground">{g("preview.note")}</p>
        </PreviewFrame>
      }>
        <StepCard title={g("title")} text={row ? undefined : g("text")} footer={
          <StepNav back={onDone} backLabel={tc("cancel")}><Button type="button" size="lg" className="max-sm:order-first max-sm:w-full" aria-disabled={busy} onClick={() => void save()} data-testid="form-save"><Save /> {tc("save")}</Button></StepNav>
        }>
          <Question icon={NotebookPen} tint="stone" title={g("name.title")} hint={g("name.hint")}>
            <div className="grid gap-4">
              <Labeled label={t("fieldName")} problem={said("name")}>{(props) => <Input {...props} value={draft.name} maxLength={100} placeholder={g("name.example")} className="h-12 text-lg font-semibold md:text-lg" onChange={(event) => change({ name: event.target.value })} data-testid="tier-name" />}</Labeled>
              <Labeled label={g("name.note")}>{(props) => <Input {...props} value={draft.note} maxLength={500} placeholder={g("name.noteExample")} className="h-11" onChange={(event) => change({ note: event.target.value })} data-testid="tier-note" />}</Labeled>
            </div>
          </Question>
          <Question icon={Flag} tint="amber" title={g("reach.title")} hint={g("reach.hint")}>
            <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
              <Labeled label={t("colThreshold")} problem={said("points")} className="w-44">{(props) => <Unit unit={g("unit")}><Input {...props} inputMode="numeric" value={draft.from} maxLength={9} placeholder="0" className="h-12 pr-14 text-xl font-bold tabular-nums md:text-xl" onChange={(event) => change({ from: event.target.value.replace(/\D/g, "") })} data-testid="tier-from" /></Unit>}</Labeled>
              <div className="flex flex-wrap gap-2 pb-1.5">{["0", "500", "1000", "5000"].map((ready) => <Chip key={ready} selected={draft.from === ready} onClick={() => change({ from: ready })}>{ready === "0" ? g("reach.first") : loyaltyNumber(Number(ready), locale)}</Chip>)}</div>
            </div>
            {row && draft.from !== String(row.minLifetimePoints) && <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100" role="status">{g("reach.moves")}</p>}
          </Question>
          <Question icon={TrendingUp} tint="green" title={g("times.title")} hint={g("times.hint")}>
            <div className="flex flex-wrap items-center gap-2">
              {TIMES.map((ready) => <Chip key={ready} selected={times === Number(ready)} onClick={() => change({ times: ready })}>{ready === "1" ? g("times.same") : `+${Math.round((Number(ready) - 1) * 100)}%`}</Chip>)}
              <span className="w-28" data-problem={said("times") ? "" : undefined}><Unit unit="×" before><Input inputMode="decimal" aria-label={t("fieldMultiplier")} aria-invalid={said("times") ? true : undefined} value={draft.times} maxLength={5} className="h-9 pl-8 font-semibold tabular-nums" onChange={(event) => change({ times: event.target.value.replace(/[^\d.,]/g, "") })} data-testid="tier-times" /></Unit></span>
            </div>
            {said("times") && <p role="alert" className="mt-2 text-sm font-medium text-red-700 dark:text-red-300" data-testid="form-problem">{said("times")}</p>}
          </Question>
          <SwitchLine checked={draft.isActive} onChange={(isActive) => change({ isActive })} icon={Crown} title={draft.isActive ? g("active.on") : g("active.off")} text={draft.isActive ? undefined : g("active.offText")} testId="form-active" />
        </StepCard>
      </GuidedLayout>
    </div>
  )
}
