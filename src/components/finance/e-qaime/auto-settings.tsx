"use client"

/** «Tənzimlə»: how often, in which hours, whom to tell — and beside it how the day will go with what is chosen. */
import { useState } from "react"
import { Check, Minus, Plus, X } from "lucide-react"
import { toast } from "sonner"
import { Choice, Face, PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { EVERY, HOURS, readingsADay, type AutoSettings, type Every } from "@/lib/finance/e-qaime-auto/rules"
import type { AutoView } from "@/lib/finance/e-qaime-auto/store"
import { cn } from "@/lib/utils"
import { Switch } from "../forecast/kit"
import { clockText } from "./auto-band"
import { useEQaimeWords } from "./kit"

function Toggle({ on, label, text, testId, onChange }: { on: boolean; label: string; text: string; testId: string; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-center gap-4">
      <p className="min-w-0 flex-1 text-[15px] leading-snug"><b className="block font-semibold">{label}</b><span className="text-[14px] text-muted-foreground">{text}</span></p>
      <Switch checked={on} label={label} testId={testId} onChange={() => onChange(!on)} />
    </div>
  )
}
const LABEL = "text-[14px] font-medium text-muted-foreground"

export function AutoSettingsPanel({ view, busy, onSave, onClose }: { view: AutoView; busy: boolean; onSave: (next: AutoSettings) => Promise<void>; onClose: () => void }) {
  const { t, refusal } = useEQaimeWords()
  const [chosen, setChosen] = useState<AutoSettings>(view.settings)
  const set = (part: Partial<AutoSettings>) => setChosen((before) => ({ ...before, ...part }))
  // Who left the company since is not sent back.
  const people = chosen.people.filter((id) => view.people.some((one) => one.id === id))
  const names = view.people.filter((one) => people.includes(one.id)).map((one) => one.name)
  const everyText = (every: Every) => (every === 60 ? t("auto.hour") : t("auto.minutes", { count: every }))
  const step = (key: "from" | "to", by: number) => {
    const value = chosen[key] + by
    const off = value < HOURS.first || value > HOURS.last || (key === "from" ? value >= chosen.to : value <= chosen.from)
    return <button type="button" disabled={off} aria-label={t(by > 0 ? "auto.later" : "auto.earlier")} data-testid={`auto-${key}-${by > 0 ? "plus" : "minus"}`} onClick={() => set({ [key]: value })} className="grid h-11 w-11 place-items-center rounded-xl border bg-card hover:border-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40">{by > 0 ? <Plus className="h-4 w-4" aria-hidden /> : <Minus className="h-4 w-4" aria-hidden />}</button>
  }
  const day: [string, string][] = [
    [clockText(chosen.from * 60), t("auto.day.start")],
    [t("auto.every", { every: everyText(chosen.every) }), t("auto.day.read", { count: readingsADay(chosen) })],
    [t("auto.day.fresh"), names.length > 0 ? t("auto.day.tell", { names: names.join(", ") }) : t("auto.day.nobody")],
    [clockText(chosen.to * 60), t("auto.day.end")],
  ]
  const save = async () => {
    try { await onSave({ ...chosen, people }); toast.success(t("auto.saved")); onClose() } catch (error) { toast.error(refusal(error)) }
  }
  return (
    <section className={cn(PANEL, "grid gap-4 p-4 @[760px]:p-5")} data-testid="auto-panel">
      <header className="flex items-center gap-3"><h2 className="mr-auto text-[18px] font-bold tracking-tight">{t("auto.name")}</h2><Button variant="ghost" className="h-11 !rounded-xl" onClick={onClose}><X aria-hidden />{t("close")}</Button></header>
      <div className="grid gap-6 @[900px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="grid content-start gap-5">
          <Toggle on={chosen.on} label={t("auto.switch")} text={t("auto.switchText")} testId="auto-switch" onChange={(on) => set({ on })} />
          <div className="grid gap-1.5"><span className={LABEL}>{t("auto.often")}</span><Choice label={t("auto.often")} value={String(chosen.every)} onChange={(id) => set({ every: Number(id) as Every })} options={EVERY.map((one) => ({ id: String(one), label: everyText(one) }))} /></div>
          <div className="grid gap-1.5"><span className={LABEL}>{t("auto.hours")}</span>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[16px] font-semibold tabular-nums">
              {(["from", "to"] as const).map((key) => <span key={key} className="inline-flex items-center gap-1.5">{key === "to" && <span aria-hidden className="mr-1.5 text-muted-foreground">–</span>}{step(key, -1)}<b className="min-w-[52px] text-center" data-testid={`auto-${key}`}>{clockText(chosen[key] * 60)}</b>{step(key, 1)}</span>)}
            </div>
          </div>
          <div className="grid gap-1.5"><span className={LABEL}>{t("auto.days")}</span><Choice label={t("auto.days")} value={chosen.days} onChange={(days) => set({ days })} options={(["work", "all"] as const).map((id) => ({ id, label: t(`auto.${id}`) }))} /></div>
          <div className="grid gap-1.5"><span className={LABEL}>{t("auto.whom")}</span>
            <div className="grid gap-2 @[560px]:grid-cols-2">
              {view.people.map((one) => {
                const on = people.includes(one.id)
                return <button key={one.id} type="button" aria-pressed={on} data-crm-color-role="toggle" data-testid="auto-person" onClick={() => set({ people: on ? people.filter((id) => id !== one.id) : [...people, one.id] })} className={cn("flex min-h-14 items-center gap-3 rounded-2xl border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", on ? "border-orange-200 bg-orange-50 dark:border-orange-500/40 dark:bg-orange-500/15" : "bg-card hover:border-foreground")}><Face name={one.name} /><b className="min-w-0 flex-1 text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]">{one.name}</b><Check aria-hidden className={cn("h-5 w-5 text-orange-700 dark:text-orange-300", !on && "invisible")} /></button>
              })}
            </div>
          </div>
          <Toggle on={chosen.push} label={t("auto.push")} text={t("auto.pushText")} testId="auto-push" onChange={(push) => set({ push })} />
        </div>
        <aside className="grid content-start gap-3.5 rounded-[18px] bg-muted/60 p-5">
          <h3 className="font-bold">{t("auto.day.name")}</h3>
          <ol className="grid" data-testid="auto-day">
            {day.map(([when, what], index) => <li key={index} className="relative grid pb-4 pl-6 text-[15px] leading-snug"><i aria-hidden className="absolute left-0 top-1.5 h-2.5 w-2.5 rounded-full bg-[#c8450c]" />{index < day.length - 1 && <i aria-hidden className="absolute -bottom-1 left-1 top-[18px] w-0.5 bg-border" />}<b className="font-semibold">{when}</b><span className="text-muted-foreground">{what}</span></li>)}
          </ol>
          <p className="text-[14px] leading-snug text-muted-foreground">{t("auto.safe")}</p>
        </aside>
      </div>
      <Button className="h-11 justify-self-start !rounded-xl px-5 max-[480px]:w-full" disabled={busy} data-testid="auto-save" onClick={() => void save()}>{t("auto.save")}</Button>
    </section>
  )
}
