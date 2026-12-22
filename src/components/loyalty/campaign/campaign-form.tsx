"use client"

/**
 * The rules of a receipt campaign: days, products, prizes, stores. A draft is
 * saved as it is; once the campaign has started, a change of the rules is a
 * proposal a second person approves, and the form says so before the button.
 */
import { useEffect, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Download, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import type { CampaignState } from "@/lib/loyalty/campaign/admin"
import { FULL_CHANCE, chanceFromPercent, percentText, readCampaignRules, type RulesProblem } from "@/lib/loyalty/campaign/rules"
import { useChangeText } from "./campaign-overview"
import { Block, Notice, ask, momentText } from "./campaign-parts"

interface Draft {
  name: string
  startsOn: string
  endsOn: string
  collectUntil: string
  minItems: string
  dailyReceipts: string
  collectNote: string
  products: Array<{ id?: string; name: string; printed: string }>
  prizes: Array<{ id?: string; name: string; total: string; chance: string; daily: string }>
  stores: Array<{ id?: string; name: string }>
}

const percent = (chance: number) => String(chance / 100).replace(".", ",")

function draftOf(state: CampaignState | null): Draft {
  if (!state) {
    return { name: "", startsOn: "", endsOn: "", collectUntil: "", minItems: "3", dailyReceipts: "3", collectNote: "", products: [{ name: "", printed: "" }], prizes: [{ name: "", total: "", chance: "", daily: "" }], stores: [] }
  }
  const { rules } = state
  return {
    name: state.name,
    startsOn: rules.startsOn,
    endsOn: rules.endsOn,
    collectUntil: rules.collectUntil,
    minItems: String(rules.minItems),
    dailyReceipts: String(rules.dailyReceipts),
    collectNote: state.collectNote,
    products: rules.products.map((product) => ({ id: product.id, name: product.name, printed: product.printed.join("; ") })),
    prizes: rules.prizes.map((prize) => ({ id: prize.id, name: prize.name, total: String(prize.total), chance: percent(prize.chance), daily: String(prize.daily) })),
    stores: state.stores.map((store) => ({ id: store.id, name: store.name })),
  }
}

function bodyOf(draft: Draft) {
  return {
    ...draft,
    products: draft.products.filter((row) => row.name.trim() || row.printed.trim()).map((row) => ({ id: row.id, name: row.name, printed: row.printed.split(/[;\n]/) })),
    prizes: draft.prizes.filter((row) => row.name.trim() || row.total.trim() || row.chance.trim() || row.daily.trim()).map((row) => ({ id: row.id, name: row.name, total: row.total, chance: chanceFromPercent(row.chance) ?? -1, daily: row.daily })),
    stores: draft.stores.filter((row) => row.name.trim()),
  }
}

type Problem = { what: RulesProblem; row?: number }
/** Problems of a whole section; every other one is said at its own field. */
const SECTION: Partial<Record<RulesProblem, "products" | "prizes" | "stores">> = { products: "products", prizes: "prizes", chance_sum: "prizes", stores: "stores" }

export function CampaignForm({ state, onSaved }: { state: CampaignState | null; onSaved: (id: string) => void }) {
  const t = useTranslations("slice2.loyaltyCampaigns")
  const locale = useLocale()
  const changeText = useChangeText()
  const [draft, setDraft] = useState<Draft>(() => draftOf(state))
  const [touched, setTouched] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [bulk, setBulk] = useState("")
  const form = useRef<HTMLFormElement>(null)
  const readOnly = state !== null && (!state.mayManage || state.status === "finished")
  const started = state !== null && state.status !== "draft"

  // The campaign is asked for every 20 s: what was typed is not replaced by it.
  useEffect(() => {
    if (!touched) setDraft(draftOf(state))
  }, [state, touched])
  useEffect(() => {
    if (!touched) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [touched])

  function change(part: Partial<Draft>) {
    setDraft((now) => ({ ...now, ...part }))
    setTouched(true)
    setProblem(null)
    setNote(null)
  }
  const setRow = <K extends "products" | "prizes" | "stores">(key: K, index: number, part: Partial<Draft[K][number]>) => change({ [key]: draft[key].map((row, at) => (at === index ? { ...row, ...part } : row)) } as Partial<Draft>)
  const dropRow = (key: "products" | "prizes" | "stores", index: number) => change({ [key]: (draft[key] as unknown[]).filter((_, at) => at !== index) } as Partial<Draft>)

  // The place that stopped the saving is brought to the eye, with the cursor in it.
  useEffect(() => {
    if (!problem) return
    const spot = form.current?.querySelector<HTMLElement>("[data-problem]")
    spot?.scrollIntoView({ behavior: "smooth", block: "center" })
    spot?.querySelector<HTMLElement>("input")?.focus({ preventScroll: true })
  }, [problem])

  async function save() {
    if (busy) return
    const body = bodyOf(draft)
    if (!draft.name.trim()) return setProblem({ what: "name" })
    const checked = readCampaignRules(body)
    if (!checked.ok) return setProblem({ what: checked.problem, row: checked.row })
    setBusy(true)
    setNote(null)
    const answer = await ask<{ id: string; proposed: boolean }>(state ? `/${encodeURIComponent(state.id)}` : "", body, state ? "PUT" : "POST")
    setBusy(false)
    if (!answer.ok) {
      if (answer.code === "RULES") return setProblem({ what: answer.body.problem as RulesProblem, row: answer.body.row as number | undefined })
      return setNote({ ok: false, text: answer.code === "BELOW_WON" ? t("errors.BELOW_WON", { prize: String(answer.body.prize ?? "") }) : t.has(`errors.${answer.code}`) ? t(`errors.${answer.code}`) : t("errors.FAILED") })
    }
    setTouched(false)
    setNote({ ok: true, text: answer.data.proposed ? t("form.proposed") : t("form.saved") })
    onSaved(answer.data.id)
  }

  const chances = draft.prizes.map((row) => chanceFromPercent(row.chance) ?? 0)
  const sum = chances.reduce((total, chance) => total + chance, 0)
  const said = (what: RulesProblem) => <span role="alert" data-testid="form-problem" className="mt-1.5 block text-sm font-medium text-red-700 dark:text-red-300">{t(`problems.${what}`, { row: (problem?.row ?? 0) + 1 })}</span>
  const oops = (section: "products" | "prizes" | "stores") => (problem && SECTION[problem.what] === section ? <div data-problem className="mt-3">{said(problem.what)}</div> : null)
  const field = (label: string, input: React.ReactNode, extra: { hint?: string; what?: RulesProblem; row?: number } = {}) => {
    const wrong = problem !== null && problem.what === extra.what && (extra.row === undefined || extra.row === problem.row)
    return (
      <label className={`block text-sm ${wrong ? "[&_input]:border-red-500" : ""}`} data-problem={wrong ? "" : undefined}>
        <span className="mb-1.5 block font-medium">{label}</span>{input}
        {wrong ? said(problem.what) : extra.hint && <span className="mt-1.5 block text-muted-foreground">{extra.hint}</span>}
      </label>
    )
  }
  const remove = (label: string, onClick: () => void, under = false) => <Button type="button" variant="ghost" size="sm" className={under ? "justify-self-start sm:mt-7.5" : ""} onClick={onClick} aria-label={label}><Trash2 /> {t("form.remove")}</Button>

  return (
    <form ref={form} onSubmit={(event) => { event.preventDefault(); void save() }} className="space-y-5" data-testid="campaign-form">
      {readOnly && <Notice tone="calm">{state?.status === "finished" ? t("form.finished") : t("askManager")}</Notice>}
      {started && !readOnly && <Notice tone="wait">{t("form.locked")}</Notice>}
      <fieldset disabled={readOnly} className="space-y-5">
          <Block title={t("form.about")}>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">{field(t("form.name"), <Input value={draft.name} maxLength={120} onChange={(event) => change({ name: event.target.value })} data-testid="campaign-name" />, { hint: t("form.nameHint"), what: "name" })}</div>
              {field(t("form.startsOn"), <Input type="date" value={draft.startsOn} onChange={(event) => change({ startsOn: event.target.value })} data-testid="campaign-starts" />)}
              {field(t("form.endsOn"), <Input type="date" value={draft.endsOn} onChange={(event) => change({ endsOn: event.target.value })} data-testid="campaign-ends" />, { what: "days" })}
              {field(t("form.minItems"), <Input inputMode="numeric" value={draft.minItems} maxLength={3} onChange={(event) => change({ minItems: event.target.value.replace(/\D/g, "") })} />, { hint: t("form.minItemsHint"), what: "minItems" })}
              {field(t("form.dailyReceipts"), <Input inputMode="numeric" value={draft.dailyReceipts} maxLength={2} onChange={(event) => change({ dailyReceipts: event.target.value.replace(/\D/g, "") })} />, { hint: t("form.dailyReceiptsHint"), what: "dailyReceipts" })}
              {field(t("form.collectUntil"), <Input type="date" value={draft.collectUntil} onChange={(event) => change({ collectUntil: event.target.value })} data-testid="campaign-collect" />, { hint: t("form.collectUntilHint"), what: "collect" })}
              {field(t("form.collectNote"), <Input value={draft.collectNote} maxLength={400} onChange={(event) => change({ collectNote: event.target.value })} />, { hint: t("form.collectNoteHint") })}
            </div>
          </Block>

          <Block title={t("form.products")} hint={t("form.productsHint")}>
            <ul className="space-y-3">
              {draft.products.map((row, index) => (
                <li key={row.id ?? `n${index}`} className="grid items-start gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto]">
                  {field(t("form.productName"), <Input value={row.name} maxLength={120} onChange={(event) => setRow("products", index, { name: event.target.value })} data-testid="product-name" />, { what: "product_name", row: index })}
                  {field(t("form.printed"), <Input value={row.printed} maxLength={800} placeholder={t("form.printedExample")} onChange={(event) => setRow("products", index, { printed: event.target.value })} data-testid="product-printed" />)}
                  {remove(t("form.removeProduct", { name: row.name }), () => dropRow("products", index), true)}
                </li>
              ))}
            </ul>
            <Button type="button" variant="outline" size="sm" className="mt-4" onClick={() => change({ products: [...draft.products, { name: "", printed: "" }] })}><Plus /> {t("form.addProduct")}</Button>
            {oops("products")}
          </Block>

          <Block title={t("form.prizes")} hint={t("form.prizesHint")}>
            <ul className="space-y-4">
              {draft.prizes.map((row, index) => (
                <li key={row.id ?? `n${index}`} className="grid items-start gap-3 sm:grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))_auto]">
                  {field(t("form.prizeName"), <Input value={row.name} maxLength={120} onChange={(event) => setRow("prizes", index, { name: event.target.value })} data-testid="prize-name" />, { what: "prize_name", row: index })}
                  {field(t("form.total"), <Input inputMode="numeric" value={row.total} maxLength={7} onChange={(event) => setRow("prizes", index, { total: event.target.value.replace(/\D/g, "") })} data-testid="prize-total" />, { what: "prize_total", row: index })}
                  {field(t("form.chance"), <Input inputMode="decimal" value={row.chance} maxLength={6} onChange={(event) => setRow("prizes", index, { chance: event.target.value.replace(/[^\d.,]/g, "") })} data-testid="prize-chance" />, { what: "prize_chance", row: index })}
                  {field(t("form.daily"), <Input inputMode="numeric" value={row.daily} maxLength={7} onChange={(event) => setRow("prizes", index, { daily: event.target.value.replace(/\D/g, "") })} data-testid="prize-daily" />, { what: "prize_daily", row: index })}
                  {remove(t("form.removePrize", { name: row.name }), () => dropRow("prizes", index), true)}
                </li>
              ))}
            </ul>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <Button type="button" variant="outline" size="sm" onClick={() => change({ prizes: [...draft.prizes, { name: "", total: "", chance: "", daily: "" }] })}><Plus /> {t("form.addPrize")}</Button>
              <p className={`text-sm ${sum > FULL_CHANCE ? "font-medium text-red-700 dark:text-red-300" : "text-muted-foreground"}`} data-testid="chance-sum">{sum > FULL_CHANCE ? t("problems.chance_sum") : t("form.odds", { wins: Math.round(sum / 10), none: percentText(FULL_CHANCE - sum, locale) })}</p>
            </div>
            {oops("prizes")}
          </Block>

          <Block title={t("form.stores")} hint={t("form.storesHint")}>
            {draft.stores.length > 0 && (
              <ul className="mb-4 grid gap-3 lg:grid-cols-2">
                {draft.stores.map((row, index) => (
                  <li key={row.id ?? `n${index}`} className="flex items-center gap-2">
                    <Input value={row.name} maxLength={120} aria-label={t("form.storeName")} onChange={(event) => setRow("stores", index, { name: event.target.value })} />
                    {state && row.id && <Button type="button" size="sm" variant="outline" asChild><a href={`/api/v1/loyalty-campaigns/${encodeURIComponent(state.id)}/qr?store=${encodeURIComponent(row.id)}`} download><Download /> QR</a></Button>}
                    {remove(t("form.removeStore", { name: row.name }), () => dropRow("stores", index))}
                  </li>
                ))}
              </ul>
            )}
            {field(t("form.addStores"), <Textarea rows={3} value={bulk} placeholder={t("form.addStoresExample")} onChange={(event) => setBulk(event.target.value)} data-testid="stores-bulk" />)}
            <Button type="button" variant="outline" size="sm" className="mt-3" data-testid="stores-add" onClick={() => {
              const known = new Set(draft.stores.map((row) => row.name.trim()))
              const names = [...new Set(bulk.split("\n").map((name) => name.trim()).filter((name) => name && !known.has(name)))]
              if (names.length) change({ stores: [...draft.stores, ...names.map((name) => ({ name }))] })
              setBulk("")
            }}><Plus /> {t("form.addStoresGo")}</Button>
            {oops("stores")}
          </Block>
      </fieldset>

      {note && <Notice tone={note.ok ? "good" : "bad"} testId="form-note">{note.text}</Notice>}
      {!readOnly && (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" size="lg" aria-disabled={busy} data-testid="campaign-save">{state ? t("form.save") : t("form.create")}</Button>
          {touched && state && <Button type="button" variant="outline" size="lg" onClick={() => { setTouched(false); setProblem(null) }}>{t("form.revert")}</Button>}
        </div>
      )}

      {state && state.log.length > 0 && (
        <Block title={t("log.title")} hint={t("log.hint")} testId="campaign-log">
          <ul className="divide-y divide-border text-sm">
            {state.log.map((row, index) => (
              <li key={index} className="grid gap-x-4 gap-y-1 py-2.5 sm:grid-cols-[8rem_10rem_1fr]">
                <span className="tabular-nums text-muted-foreground">{momentText(row.at)}</span>
                <span className="font-medium">{row.who ?? t("log.system")}</span>
                <span>
                  {t.has(`log.${row.action}`) ? t(`log.${row.action}`) : row.action}
                  {typeof row.detail?.prize === "string" ? ` — ${row.detail.prize}` : ""}
                  {typeof row.detail?.reason === "string" ? ` — ${t(`reasons.${row.detail.reason}`)}` : ""}
                  {Array.isArray(row.detail?.changes) && <span className="mt-1 block text-muted-foreground">{(row.detail.changes as Parameters<typeof changeText>[0][]).map(changeText).join("; ")}</span>}
                </span>
              </li>
            ))}
          </ul>
        </Block>
      )}
    </form>
  )
}
