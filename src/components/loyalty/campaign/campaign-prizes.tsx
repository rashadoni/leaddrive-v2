"use client"

/** Prizes of a campaign: hand one over by the winner's code, and how many of each are won, given and left. */
import { useCallback, useEffect, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { CalendarDays, Gift, HandHelping, PackageCheck, Search, Trophy, Users } from "lucide-react"
import { IconTile } from "@/components/loyalty/guided/guided"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { CampaignState, StaffEntry } from "@/lib/loyalty/campaign/admin"
import { percentText } from "@/lib/loyalty/campaign/rules"
import { Block, Mark, Notice, ask, momentText } from "./campaign-parts"
import { PrizeTile, prizeColor } from "./campaign-previews"

export function CampaignPrizes({ state, onChanged }: { state: CampaignState; onChanged: () => void }) {
  const t = useTranslations("slice2.loyaltyCampaigns")
  const locale = useLocale()
  const [code, setCode] = useState("")
  const [busy, setBusy] = useState(false)
  const [found, setFound] = useState<{ state: "waiting" | "used" | "handed"; entry: StaffEntry } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [winners, setWinners] = useState<{ entries: StaffEntry[]; more: boolean } | null>(null)
  const url = `/${encodeURIComponent(state.id)}`

  const loadWinners = useCallback(async () => {
    const answer = await ask<{ entries: StaffEntry[]; more: boolean }>(`${url}/entries?filter=winners`)
    if (answer.ok) setWinners(answer.data)
  }, [url])
  useEffect(() => {
    void loadWinners()
  }, [loadWinners, state.figures.won, state.figures.handed])

  async function check(give: boolean) {
    if (busy) return
    setError(null)
    if (code.replace(/[^\p{L}\p{N}]/gu, "").length !== 8) return setError(t("hand.short"))
    setBusy(true)
    const answer = await ask<{ state: "waiting" | "used" | "handed"; entry: StaffEntry }>(`${url}/prize`, { code, give })
    setBusy(false)
    if (!answer.ok) {
      setFound(null)
      return setError(t.has(`errors.${answer.code}`) ? t(`errors.${answer.code}`) : t("errors.FAILED"))
    }
    setFound(answer.data)
    if (answer.data.state === "handed") onChanged()
  }

  return (
    <div className="space-y-5">
      {state.mayHand && (
        <Block title={t("hand.title")} hint={t("hand.hint")} icon={HandHelping} tint="green" testId="campaign-hand">
          <form className="flex flex-wrap items-start gap-3" onSubmit={(event) => { event.preventDefault(); void check(false) }}>
            <Input value={code} onChange={(event) => { setCode(event.target.value.toUpperCase()); setFound(null); setError(null) }} placeholder="A7KX-93MD" maxLength={12} autoComplete="off" spellCheck={false} aria-label={t("hand.label")} className="h-14 max-w-72 rounded-xl text-center font-mono text-2xl font-semibold tracking-widest placeholder:font-normal placeholder:text-muted-foreground/70 md:text-2xl" data-testid="prize-code" />
            <Button type="submit" size="lg" className="h-14 px-7 text-base max-sm:w-full" aria-disabled={busy} data-testid="prize-check"><Search /> {t("hand.check")}</Button>
          </form>
          {error && <div className="mt-4"><Notice tone="bad" testId="prize-error">{error}</Notice></div>}
          {found && (
            <div className={`mt-5 flex flex-wrap items-center gap-4 rounded-2xl border p-4 sm:p-5 ${found.state === "used" ? "border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950/40" : "border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/40"}`} data-testid={`prize-${found.state}`}>
              <IconTile icon={Gift} tint={found.state === "used" ? "rose" : "green"} size="lg" />
              <div className="min-w-0 flex-1">
                <p className="text-xl font-bold">{found.entry.prize}</p>
                <p className="text-sm">{found.entry.phone}{found.entry.store ? ` · ${found.entry.store}` : ""}</p>
                {found.state !== "waiting" && <p className="mt-1 text-sm">{found.state === "handed" ? t("hand.done") : t("hand.used", { name: found.entry.handedBy ?? "", at: found.entry.handedAt ? momentText(found.entry.handedAt) : "" })}</p>}
              </div>
              {found.state === "waiting" ? <Button size="lg" className="h-12 px-7 text-base max-sm:w-full max-sm:px-3" onClick={() => void check(true)} aria-disabled={busy} data-testid="prize-give"><PackageCheck /> {t("hand.give")}</Button> : <Mark tone={found.state === "handed" ? "good" : "bad"}>{found.state === "handed" ? t("hand.given") : t("hand.already")}</Mark>}
            </div>
          )}
        </Block>
      )}

      <Block title={t("table.title")} icon={Gift} tint="orange">
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {state.rules.prizes.map((prize, index) => {
            const own = state.figures.prizes.find((row) => row.id === prize.id)
            const won = own?.won ?? 0
            const left = prize.total - won
            const facts = [["won", Trophy, String(won)], ["handed", PackageCheck, String(own?.handed ?? 0)], ["today", CalendarDays, `${own?.today ?? 0} / ${prize.daily}`]] as const
            return (
              <li key={prize.id} className="rounded-xl bg-muted/50 p-4" data-testid="prize-stock">
                <div className="flex items-start gap-3">
                  <PrizeTile index={index} large />
                  <div className="min-w-0 self-center"><p className="break-words font-semibold leading-snug">{prize.name}</p><p className="text-sm text-muted-foreground">{t("table.chance", { percent: percentText(prize.chance, locale) })}</p></div>
                </div>
                <p className="mt-4 flex items-baseline justify-between gap-2 text-sm"><span className="text-muted-foreground">{t("table.left")}</span><span className="tabular-nums"><b className="text-xl font-bold">{left}</b> <span className="text-muted-foreground">/ {prize.total}</span></span></p>
                <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-stone-200 dark:bg-stone-800"><div className="h-full rounded-full" style={{ width: `${Math.max(left > 0 ? 2 : 0, (left / prize.total) * 100)}%`, backgroundColor: prizeColor(index) }} /></div>
                <ul className="mt-4 space-y-1.5 text-sm">
                  {facts.map(([key, Icon, value]) => <li key={key} className="flex items-center gap-2"><Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /><span className="flex-1 text-muted-foreground">{t(`table.${key}`)}</span><b className="font-semibold tabular-nums">{value}</b></li>)}
                </ul>
              </li>
            )
          })}
        </ul>
      </Block>

      <Block title={t("winners.title")} icon={Users} tint="stone">
        {winners?.entries.length === 0 && <p className="text-sm text-muted-foreground">{t("winners.none")}</p>}
        <ul className="divide-y divide-border text-sm">
          {winners?.entries.map((entry) => (
            <li key={entry.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
              <IconTile icon={entry.handedAt ? PackageCheck : Gift} tint={entry.handedAt ? "green" : "amber"} size="sm" />
              <span className="min-w-40 flex-1"><b className="block font-semibold">{entry.prize}</b><span className="tabular-nums text-muted-foreground">{entry.phone} · {momentText(entry.at)}</span></span>
              {entry.handedAt ? <span className="text-muted-foreground">{entry.handedBy} · {momentText(entry.handedAt)}</span> : null}
              <Mark tone={entry.handedAt ? "good" : "wait"}>{entry.handedAt ? t("winners.handed") : t("winners.waiting")}</Mark>
            </li>
          ))}
        </ul>
        {winners?.more && <p className="mt-3 text-sm text-muted-foreground">{t("winners.more")}</p>}
      </Block>
    </div>
  )
}
