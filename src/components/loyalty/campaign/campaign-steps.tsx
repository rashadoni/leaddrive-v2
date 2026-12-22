"use client"

/** The five steps of a campaign's form, each a question or two: name and days, products, prizes, stores, a last look. */
import { useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { CalendarCheck2, CalendarDays, Download, Flag, Gift, HandCoins, Info, Layers, MapPin, Megaphone, Package, Percent, Play, Plus, QrCode, ReceiptText, ShieldCheck, ShoppingBasket, Sparkles, Store, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { ChoiceTile, Chip, Counter, IconTile, Labeled, Question, Wrong, type Tint } from "@/components/loyalty/guided/guided"
import type { CampaignState } from "@/lib/loyalty/campaign/admin"
import { chanceFromPercent, percentText, type RulesProblem } from "@/lib/loyalty/campaign/rules"
import { COLLECT_DAYS, NEW_PRIZE, NEW_PRODUCT, addDays, daysBetween, printedOf, prizeLasts, stepProblem, type Draft, type Problem, type StepKey } from "./campaign-draft"
import { dayText } from "./campaign-parts"
import { PrizeTile } from "./campaign-previews"

export interface StepProps {
  draft: Draft
  change: (part: Partial<Draft>) => void
  problem: Problem | null
  state: CampaignState | null
}

function useSaid(problem: Problem | null) {
  const t = useTranslations("slice2.loyaltyCampaigns")
  return (what: RulesProblem, row?: number): string | null =>
    problem?.what === what && (row === undefined || problem.row === row) ? t(`problems.${what}`, { row: (problem.row ?? 0) + 1 }) : null
}

const replaced = <T,>(rows: T[], index: number, part: Partial<T>) => rows.map((row, at) => (at === index ? { ...row, ...part } : row))
const without = <T,>(rows: T[], index: number) => rows.filter((_, at) => at !== index)
const digits = (value: string) => value.replace(/\D/g, "")

/** A number field with its unit inside, so «20» is never read without «%». */
function Unit({ unit, children }: { unit: string; children: React.ReactNode }) {
  return <span className="relative block">{children}<span className="pointer-events-none absolute inset-y-0 right-3.5 grid place-items-center text-sm text-muted-foreground" aria-hidden>{unit}</span></span>
}

const LENGTHS = [14, 30, 60] as const

export function DaysStep({ draft, change, problem }: StepProps) {
  const t = useTranslations("slice2.loyaltyCampaigns.guide")
  const said = useSaid(problem)
  const length = daysBetween(draft.startsOn, draft.endsOn)
  const wait = daysBetween(draft.endsOn, draft.collectUntil)
  // The three days move together, as a person means it: a later start is a later end and a later last day of prizes.
  const start = (startsOn: string) => {
    if (!startsOn || length === null) return change({ startsOn })
    const endsOn = addDays(startsOn, length - 1)
    change({ startsOn, endsOn, collectUntil: wait === null ? draft.collectUntil : addDays(endsOn, wait - 1) })
  }
  const end = (endsOn: string) => change({ endsOn, ...(endsOn && wait !== null ? { collectUntil: addDays(endsOn, wait - 1) } : {}) })
  const stations = [
    { key: "startsOn", icon: Play, tint: "green", testId: "campaign-starts", set: start, wrong: null },
    { key: "endsOn", icon: Flag, tint: "amber", testId: "campaign-ends", set: end, wrong: said("days") },
    { key: "collectUntil", icon: Gift, tint: "orange", testId: "campaign-collect", set: (collectUntil: string) => change({ collectUntil }), wrong: said("collect") },
  ] as const
  return (
    <>
      <Question icon={Megaphone} tint="orange" title={t("name.title")} hint={t("name.hint")}>
        <Labeled label={t("name.label")} problem={said("name")}>
          {(props) => <Input {...props} value={draft.name} maxLength={120} placeholder={t("name.example")} className="h-12 text-lg font-semibold md:text-lg" onChange={(event) => change({ name: event.target.value })} data-testid="campaign-name" />}
        </Labeled>
        {!draft.name.trim() && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-sm text-muted-foreground">{t("name.ideas")}</span>
            {[1, 2, 3].map((index) => <Chip key={index} onClick={() => change({ name: t(`name.idea${index}`) })}><Sparkles aria-hidden /> {t(`name.idea${index}`)}</Chip>)}
          </div>
        )}
      </Question>

      <Question icon={CalendarDays} tint="amber" title={t("days.title")} hint={t("days.hint")}>
        <div className="mb-5 flex flex-wrap gap-2" role="group" aria-label={t("days.title")}>
          {LENGTHS.map((days) => (
            <Chip key={days} selected={length === days} testId={`length-${days}`} onClick={() => {
              const endsOn = addDays(draft.startsOn, days - 1)
              change({ endsOn, collectUntil: addDays(endsOn, wait === null ? COLLECT_DAYS : wait - 1) })
            }}>{t(`days.length${days}`)}</Chip>
          ))}
        </div>
        <ol className="grid gap-5 sm:grid-cols-3 sm:gap-0">
          {stations.map((station, index) => (
            <li key={station.key} className="relative sm:pr-4">
              {index < 2 && <span className="absolute left-[21px] top-11 h-[calc(100%-24px)] w-0.5 bg-border sm:left-11 sm:top-[21px] sm:h-0.5 sm:w-[calc(100%-44px)]" aria-hidden />}
              <div className="flex gap-3.5 sm:block">
                <IconTile icon={station.icon} tint={station.tint} className="relative" />
                <Labeled label={t(`days.${station.key}`)} problem={station.wrong} className="min-w-0 flex-1 sm:mt-3">
                  {(props) => <Input {...props} type="date" value={draft[station.key]} className="h-11" onChange={(event) => station.set(event.target.value)} data-testid={station.testId} />}
                </Labeled>
              </div>
            </li>
          ))}
        </ol>
        {length !== null && wait !== null && (
          <p className="mt-5 flex items-start gap-2.5 rounded-xl bg-muted/60 px-4 py-3 text-sm leading-6" data-testid="days-said"><CalendarCheck2 className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />{t("days.said", { days: length, more: wait - 1 })}</p>
        )}
      </Question>
    </>
  )
}

/** The names a store prints: each a chip; Enter, «;» or leaving the field makes one. */
function PrintedNames({ row, onChange, disabled }: { row: Draft["products"][number]; onChange: (part: Partial<Draft["products"][number]>) => void; disabled: boolean }) {
  const t = useTranslations("slice2.loyaltyCampaigns.guide.products")
  const take = () => { if (row.typing.trim()) onChange({ printed: printedOf(row), typing: "" }) }
  return (
    <Labeled label={t("printed")} icon={ReceiptText} hint={t("printedHint")}>
      {(props) => (
        <div className="flex min-h-11 flex-wrap items-center gap-1.5 rounded-xl border border-input bg-card px-2 py-1.5 focus-within:ring-2 focus-within:ring-ring/40">
          {row.printed.map((name) => (
            <span key={name} className="inline-flex max-w-full items-center gap-1 rounded-lg bg-emerald-100 py-1 pl-2.5 pr-1 font-mono text-[13px] font-medium text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-100">
              <span className="min-w-0 break-all">{name}</span>
              {!disabled && <button type="button" className="grid h-6 w-6 shrink-0 place-items-center rounded-md hover:bg-emerald-200 dark:hover:bg-emerald-900" onClick={() => onChange({ printed: row.printed.filter((other) => other !== name) })} aria-label={t("printedRemove", { name })}><X className="h-3.5 w-3.5" aria-hidden /></button>}
            </span>
          ))}
          <input
            {...props}
            value={row.typing}
            maxLength={400}
            placeholder={row.printed.length === 0 ? t("printedExample") : t("printedMore")}
            onChange={(event) => (/[;\n]/.test(event.target.value) ? onChange({ printed: printedOf({ ...row, typing: event.target.value }), typing: "" }) : onChange({ typing: event.target.value }))}
            onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); take() } }}
            onBlur={take}
            className="h-8 min-w-40 flex-1 bg-transparent px-1.5 font-mono text-sm placeholder:font-sans placeholder:text-muted-foreground focus:outline-none"
            data-testid="product-printed"
          />
        </div>
      )}
    </Labeled>
  )
}

export function ProductsStep({ draft, change, problem, readOnly }: StepProps & { readOnly: boolean }) {
  const t = useTranslations("slice2.loyaltyCampaigns.guide.products")
  const said = useSaid(problem)
  const needed = Number(draft.minItems) || 0
  return (
    <>
      <Question icon={Layers} tint="green" title={t("countTitle")} hint={t("countHint")}>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <Counter value={draft.minItems} min={1} max={100} onChange={(minItems) => change({ minItems })} label={t("countTitle")} less={t("less")} more={t("more")} testId="min-items" wrong={Boolean(said("minItems"))} />
          <span className="flex flex-wrap gap-1.5" aria-hidden>{Array.from({ length: Math.min(needed, 10) }, (_, index) => <span key={index} className="grid h-9 w-9 place-items-center rounded-lg bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"><Package className="h-5 w-5" /></span>)}{needed > 10 && <span className="self-center text-sm font-medium text-muted-foreground">+{needed - 10}</span>}</span>
        </div>
        {said("minItems") && <Wrong text={said("minItems")!} />}
      </Question>

      <Question icon={ShoppingBasket} tint="green" title={t("title")} hint={t("hint")}>
        <ul className="space-y-3">
          {draft.products.map((row, index) => (
            <li key={row.id ?? `n${index}`} className="rounded-xl bg-muted/50 p-4">
              <Labeled
                label={t("name", { count: index + 1 })} icon={Package} problem={said("product_name", index)}
                aside={draft.products.length > 1 && <Button type="button" variant="ghost" size="sm" className="-my-1 -mr-2 px-3" onClick={() => change({ products: without(draft.products, index) })} aria-label={t("remove", { name: row.name })}><Trash2 /> {t("removeWord")}</Button>}
              >
                  {(props) => <Input {...props} value={row.name} maxLength={120} placeholder={t("nameExample")} className="h-11 bg-card font-medium" onChange={(event) => change({ products: replaced(draft.products, index, { name: event.target.value }) })} data-testid="product-name" />}
              </Labeled>
              <div className="mt-4"><PrintedNames row={row} disabled={readOnly} onChange={(part) => change({ products: replaced(draft.products, index, part) })} /></div>
            </li>
          ))}
        </ul>
        <Button type="button" variant="outline" className="mt-3" onClick={() => change({ products: [...draft.products, NEW_PRODUCT] })} data-testid="product-add"><Plus /> {t("add")}</Button>
        {said("products") && <Wrong text={said("products")!} />}
      </Question>

      <Question icon={ShieldCheck} tint="stone" title={t("dailyTitle")} hint={t("dailyHint")}>
        <Counter value={draft.dailyReceipts} min={1} max={50} onChange={(dailyReceipts) => change({ dailyReceipts })} label={t("dailyTitle")} less={t("less")} more={t("more")} testId="daily-receipts" wrong={Boolean(said("dailyReceipts"))} />
        {said("dailyReceipts") && <Wrong text={said("dailyReceipts")!} />}
      </Question>
    </>
  )
}

const CHANCES = ["1", "5", "10", "25"]

export function PrizesStep({ draft, change, problem }: StepProps) {
  const t = useTranslations("slice2.loyaltyCampaigns.guide.prizes")
  const locale = useLocale()
  const said = useSaid(problem)
  const length = daysBetween(draft.startsOn, draft.endsOn)
  const set = (index: number, part: Partial<Draft["prizes"][number]>) => change({ prizes: replaced(draft.prizes, index, part) })
  return (
    <div>
      <ul className="space-y-3">
        {draft.prizes.map((row, index) => {
          const lasts = prizeLasts(row)
          const even = length !== null && Number(row.total) > 0 ? String(Math.ceil(Number(row.total) / length)) : null
          return (
            <li key={row.id ?? `n${index}`} className="rounded-xl bg-muted/50 p-4" data-testid="prize-card">
              <Labeled
                label={t("name", { count: index + 1 })} problem={said("prize_name", index)} mark={<PrizeTile index={index} />}
                aside={draft.prizes.length > 1 && <Button type="button" variant="ghost" size="sm" className="-mr-2 px-3" onClick={() => change({ prizes: without(draft.prizes, index) })} aria-label={t("remove", { name: row.name })}><Trash2 /> {t("removeWord")}</Button>}
              >
                  {(props) => <Input {...props} value={row.name} maxLength={120} placeholder={t("nameExample")} className="h-11 bg-card text-base font-semibold" onChange={(event) => set(index, { name: event.target.value })} data-testid="prize-name" />}
              </Labeled>
              <div className="mt-4 grid gap-x-4 gap-y-5 sm:grid-cols-3">
                <Labeled label={t("total")} icon={Package} problem={said("prize_total", index)}>
                  {(props) => <Unit unit={t("pieces")}><Input {...props} inputMode="numeric" value={row.total} maxLength={7} className="h-11 bg-card pr-14 text-base font-semibold tabular-nums" onChange={(event) => set(index, { total: digits(event.target.value) })} data-testid="prize-total" /></Unit>}
                </Labeled>
                <div>
                  <Labeled label={t("chance")} icon={Percent} problem={said("prize_chance", index)}>
                    {(props) => <Unit unit="%"><Input {...props} inputMode="decimal" value={row.chance} maxLength={6} className="h-11 bg-card pr-10 text-base font-semibold tabular-nums" onChange={(event) => set(index, { chance: event.target.value.replace(/[^\d.,]/g, "") })} data-testid="prize-chance" /></Unit>}
                  </Labeled>
                  <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label={t("chance")}>
                    {CHANCES.map((chance) => <button key={chance} type="button" aria-pressed={row.chance === chance} onClick={() => set(index, { chance })} className={`h-7 rounded-full border px-2.5 text-xs font-medium tabular-nums transition-colors ${row.chance === chance ? "border-primary bg-orange-50 text-orange-900 dark:bg-orange-950/40 dark:text-orange-100" : "border-input bg-card hover:border-primary/60"}`}>{chance}%</button>)}
                  </div>
                </div>
                <div>
                  <Labeled label={t("daily")} icon={CalendarDays} problem={said("prize_daily", index)}>
                    {(props) => <Unit unit={t("pieces")}><Input {...props} inputMode="numeric" value={row.daily} maxLength={7} className="h-11 bg-card pr-14 text-base font-semibold tabular-nums" onChange={(event) => set(index, { daily: digits(event.target.value) })} data-testid="prize-daily" /></Unit>}
                  </Labeled>
                  {even && row.daily !== even && <button type="button" onClick={() => set(index, { daily: even })} className="mt-2 h-7 rounded-full border border-input bg-card px-2.5 text-xs font-medium hover:border-primary/60" data-testid="prize-even">{t("even", { count: Number(even) })}</button>}
                </div>
              </div>
              {(lasts.receipts !== null || lasts.days !== null) && (
                <p className="mt-4 flex items-start gap-2 text-sm leading-5 text-muted-foreground" data-testid="prize-lasts"><Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /><span>{lasts.receipts !== null && t("lastsReceipts", { count: lasts.receipts.toLocaleString(locale === "en" ? "en-US" : "ru-RU") })} {lasts.days !== null && t("lastsDays", { count: lasts.days })}</span></p>
              )}
            </li>
          )
        })}
      </ul>
      <Button type="button" variant="outline" className="mt-3" onClick={() => change({ prizes: [...draft.prizes, NEW_PRIZE] })} data-testid="prize-add"><Plus /> {t("add")}</Button>
      {(said("prizes") ?? said("chance_sum")) && <Wrong text={(said("prizes") ?? said("chance_sum"))!} />}
      <p className="mt-6 flex items-start gap-2.5 rounded-xl bg-muted/60 px-4 py-3 text-sm leading-6"><CalendarDays className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />{t("hint")}</p>
    </div>
  )
}

export function StoresStep({ draft, change, problem, state, readOnly }: StepProps & { readOnly: boolean }) {
  const t = useTranslations("slice2.loyaltyCampaigns.guide.stores")
  const said = useSaid(problem)
  const [own, setOwn] = useState(draft.stores.length > 0)
  const [bulk, setBulk] = useState("")
  // «One QR» puts the list away, not out: a second press on «each its own» brings it back.
  const aside = useRef<Draft["stores"]>([])
  const each = own || draft.stores.length > 0
  const add = () => {
    const known = new Set(draft.stores.map((row) => row.name.trim()))
    const names = [...new Set(bulk.split("\n").map((name) => name.trim()).filter((name) => name && !known.has(name)))]
    if (names.length) change({ stores: [...draft.stores, ...names.map((name) => ({ name }))] })
    setBulk("")
  }
  return (
    <>
      <Question icon={QrCode} tint="teal" title={t("title")} hint={t("hint")}>
        <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label={t("title")}>
          <ChoiceTile selected={!each} icon={QrCode} tint="teal" title={t("one")} text={t("oneText")} testId="stores-one" onClick={() => { aside.current = draft.stores.length ? draft.stores : aside.current; setOwn(false); if (draft.stores.length) change({ stores: [] }) }} />
          <ChoiceTile selected={each} icon={Store} tint="teal" title={t("each")} text={t("eachText")} testId="stores-each" onClick={() => { setOwn(true); if (!draft.stores.length && aside.current.length) change({ stores: aside.current }) }} />
        </div>
        {each && (
          <div className="mt-5">
            {draft.stores.length > 0 && (
              <ul className="mb-4 grid gap-2 lg:grid-cols-2" data-testid="stores-list">
                {draft.stores.map((row, index) => (
                  <li key={row.id ?? `n${index}`} className="flex flex-wrap items-center justify-end gap-x-1 gap-y-1.5 rounded-xl bg-muted/50 p-2 pl-3">
                    <span className="flex min-w-48 flex-1 items-center gap-2"><Store className="h-5 w-5 shrink-0 text-teal-700 dark:text-teal-300" aria-hidden />
                    <Input value={row.name} maxLength={120} aria-label={t("name")} className="h-10 bg-card" onChange={(event) => change({ stores: replaced(draft.stores, index, { name: event.target.value }) })} /></span>
                    {state && row.id && <Button type="button" size="sm" variant="outline" className="px-3" asChild><a href={`/api/v1/loyalty-campaigns/${encodeURIComponent(state.id)}/qr?store=${encodeURIComponent(row.id)}`} download><Download /> QR</a></Button>}
                    {!readOnly && <Button type="button" variant="ghost" size="sm" className="px-3" onClick={() => change({ stores: without(draft.stores, index) })} aria-label={t("remove", { name: row.name })}><Trash2 /> {t("removeWord")}</Button>}
                  </li>
                ))}
              </ul>
            )}
            {!readOnly && (
              <>
                <Labeled label={t("add")} icon={Store} hint={t("addHint")}>
                  {(props) => <Textarea {...props} rows={2} value={bulk} placeholder={t("addExample")} onChange={(event) => setBulk(event.target.value)} data-testid="stores-bulk" />}
                </Labeled>
                <Button type="button" variant="outline" className="mt-3" onClick={add} data-testid="stores-add"><Plus /> {t("addGo")}</Button>
              </>
            )}
            {said("stores") && <Wrong text={said("stores")!} />}
          </div>
        )}
      </Question>

      <Question icon={HandCoins} tint="orange" title={t("collectTitle")} hint={t("collectHint")}>
        <div className="mb-3 flex flex-wrap gap-2">
          {[1, 2].map((index) => <Chip key={index} selected={draft.collectNote === t(`collect${index}`)} onClick={() => change({ collectNote: t(`collect${index}`) })}><MapPin aria-hidden /> {t(`collect${index}`)}</Chip>)}
        </div>
        <Labeled label={t("collectLabel")}>
          {(props) => <Input {...props} value={draft.collectNote} maxLength={400} className="h-11" placeholder={t("collectExample")} onChange={(event) => change({ collectNote: event.target.value })} data-testid="collect-note" />}
        </Labeled>
      </Question>
    </>
  )
}

/** The whole campaign in four sentences, each with its way back. */
export function GoStep({ draft, onPick }: { draft: Draft; onPick: (step: StepKey) => void }) {
  const t = useTranslations("slice2.loyaltyCampaigns.guide.go")
  const locale = useLocale()
  const products = draft.products.map((row) => row.name.trim()).filter(Boolean)
  const prizes = draft.prizes.filter((row) => row.name.trim())
  const stores = draft.stores.filter((row) => row.name.trim())
  const rows: Array<{ step: StepKey; icon: typeof Gift; tint: Tint; title: string; text: React.ReactNode }> = [
    { step: "days", icon: CalendarDays, tint: "amber", title: draft.name.trim() || t("noName"), text: t("days", { from: dayText(draft.startsOn), to: dayText(draft.endsOn), days: daysBetween(draft.startsOn, draft.endsOn) ?? 0 }) },
    { step: "products", icon: ShoppingBasket, tint: "green", title: t("products", { count: Number(draft.minItems) || 0 }), text: products.join(", ") || t("missing") },
    { step: "prizes", icon: Gift, tint: "orange", title: t("prizes", { count: prizes.length }), text: prizes.length ? <span className="block space-y-0.5">{prizes.map((row, index) => <span key={index} className="block">{t("prize", { name: row.name.trim(), total: row.total || "0", percent: percentText(chanceFromPercent(row.chance) ?? 0, locale) })}</span>)}</span> : t("missing") },
    { step: "stores", icon: Store, tint: "teal", title: stores.length ? t("stores", { count: stores.length }) : t("oneQr"), text: draft.collectNote.trim() ? t("collect", { place: draft.collectNote.trim() }) : t("noCollect") },
  ]
  return (
    <ul className="-mt-4 divide-y divide-border">
      {rows.map((row) => {
        const wrong = stepProblem(row.step, draft) !== null
        return (
          <li key={row.step} className="flex flex-wrap items-start gap-x-4 gap-y-2.5 py-4 last:pb-0">
            <div className="flex min-w-52 flex-1 items-start gap-4">
            <IconTile icon={row.icon} tint={wrong ? "rose" : row.tint} />
            <div className="min-w-0 flex-1 self-center">
              <p className="break-words font-semibold leading-snug">{row.title}</p>
              <div className="mt-0.5 break-words text-sm leading-6 text-muted-foreground">{row.text}</div>
              {wrong && <p className="mt-1 text-sm font-medium text-red-700 dark:text-red-300">{t("incomplete")}</p>}
            </div>
            </div>
            <Button type="button" size="sm" className="max-sm:ml-15" variant={wrong ? "default" : "outline"} onClick={() => onPick(row.step)} data-testid={`go-${row.step}`}>{wrong ? t("fill") : t("edit")}</Button>
          </li>
        )
      })}
    </ul>
  )
}
