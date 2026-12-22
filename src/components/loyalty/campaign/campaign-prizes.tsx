"use client"

/** Prizes of a campaign: hand one over by the winner's code, and how many of each are won, given and left. */
import { useCallback, useEffect, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Gift } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { CampaignState, StaffEntry } from "@/lib/loyalty/campaign/admin"
import { percentText } from "@/lib/loyalty/campaign/rules"
import { Block, Mark, Notice, ask, momentText } from "./campaign-parts"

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
        <Block title={t("hand.title")} hint={t("hand.hint")} testId="campaign-hand">
          <form className="flex flex-wrap items-start gap-3" onSubmit={(event) => { event.preventDefault(); void check(false) }}>
            <Input value={code} onChange={(event) => { setCode(event.target.value.toUpperCase()); setFound(null); setError(null) }} placeholder="A7KX-93MD" maxLength={12} autoComplete="off" spellCheck={false} aria-label={t("hand.label")} className="h-12 max-w-64 font-mono text-lg tracking-wide md:text-lg" data-testid="prize-code" />
            <Button type="submit" size="lg" className="h-12" aria-disabled={busy} data-testid="prize-check">{t("hand.check")}</Button>
          </form>
          {error && <div className="mt-4"><Notice tone="bad" testId="prize-error">{error}</Notice></div>}
          {found && (
            <div className="mt-4 flex flex-wrap items-center gap-4 rounded-xl border border-border bg-muted/30 p-4" data-testid={`prize-${found.state}`}>
              <Gift className="h-7 w-7 shrink-0 text-primary" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-lg font-semibold">{found.entry.prize}</p>
                <p className="text-sm text-muted-foreground">{found.entry.phone}{found.entry.store ? ` · ${found.entry.store}` : ""}</p>
                {found.state !== "waiting" && <p className="mt-1 text-sm">{found.state === "handed" ? t("hand.done") : t("hand.used", { name: found.entry.handedBy ?? "", at: found.entry.handedAt ? momentText(found.entry.handedAt) : "" })}</p>}
              </div>
              {found.state === "waiting" ? <Button size="lg" onClick={() => void check(true)} aria-disabled={busy} data-testid="prize-give">{t("hand.give")}</Button> : <Mark tone={found.state === "handed" ? "good" : "bad"}>{found.state === "handed" ? t("hand.given") : t("hand.already")}</Mark>}
            </div>
          )}
        </Block>
      )}

      <Block title={t("table.title")}>
        <ul className="divide-y divide-border">
          {state.rules.prizes.map((prize) => {
            const own = state.figures.prizes.find((row) => row.id === prize.id)
            const won = own?.won ?? 0
            return (
              <li key={prize.id} className="grid gap-x-6 gap-y-2 py-3 sm:grid-cols-[minmax(0,1.4fr)_repeat(4,minmax(0,1fr))] sm:items-center">
                <div><p className="font-semibold">{prize.name}</p><p className="text-sm text-muted-foreground">{t("table.chance", { percent: percentText(prize.chance, locale) })}</p></div>
                {([["left", prize.total - won, prize.total], ["won", won, null], ["handed", own?.handed ?? 0, null], ["today", own?.today ?? 0, prize.daily]] as const).map(([key, value, of]) => (
                  <p key={key} className="flex justify-between gap-2 text-sm sm:block"><span className="text-muted-foreground sm:block">{t(`table.${key}`)}</span><b className="font-semibold tabular-nums">{value}{of !== null && <span className="font-normal text-muted-foreground"> / {of}</span>}</b></p>
                ))}
              </li>
            )
          })}
        </ul>
      </Block>

      <Block title={t("winners.title")}>
        {winners?.entries.length === 0 && <p className="text-sm text-muted-foreground">{t("winners.none")}</p>}
        <ul className="divide-y divide-border text-sm">
          {winners?.entries.map((entry) => (
            <li key={entry.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
              <span className="w-32 tabular-nums text-muted-foreground">{momentText(entry.at)}</span>
              <b className="font-semibold tabular-nums">{entry.phone}</b>
              <span className="min-w-0 flex-1">{entry.prize}</span>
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
