"use client"

/** Monday's letter: switch it on, say who gets it, and see the very letter that is mailed. Every press saves at once. */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { ArrowLeft, Check, Landmark, Loader2, Send } from "lucide-react"
import { toast } from "sonner"
import { PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { useFinanceAccess } from "@/lib/finance/hooks"
import type { LetterPage as Page } from "@/lib/finance/forecast/letter-run"
import { cn } from "@/lib/utils"
import { FORECAST_API, Switch, useForecastWords } from "./kit"

export function LetterPage() {
  const { t, locale, day } = useForecastWords()
  const { canWrite } = useFinanceAccess()
  const [page, setPage] = useState<Page | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<"save" | "send" | null>(null)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const url = `${FORECAST_API}/letter?lang=${locale}`
  const read = useCallback(async () => {
    try {
      const response = await fetch(url)
      if (!response.ok) throw new Error(String(response.status))
      setPage((await response.json()).data as Page)
      setFailed(false)
    } catch { setFailed(true) }
  }, [url])
  useEffect(() => { void read() }, [read])

  const save = async (change: { enabled?: boolean; people?: string[] }) => {
    setBusy("save")
    const response = await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) }).catch(() => null)
    if (response?.ok) { toast.success(t("letter.saved")); await read() } else toast.error(t("letter.notSaved"))
    setBusy(null)
  }
  const send = async () => {
    setBusy("send")
    const response = await fetch(url, { method: "POST" }).catch(() => null)
    const answer = await response?.json().catch(() => null) as { data?: { sentTo: string } } | null
    if (response?.ok && answer?.data) { setSentTo(answer.data.sentTo); toast.success(t("letter.sent", { email: answer.data.sentTo })) } else toast.error(t("letter.notSent"))
    setBusy(null)
  }
  const toggle = (id: string) => {
    if (!page) return
    const chosen = page.recipients.includes(id) ? page.recipients.filter((one) => one !== id) : [...page.recipients, id]
    // Nobody at all is what the switch above is for.
    if (chosen.length === 0) return toast.info(t("letter.someone"))
    void save({ people: chosen })
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @container" data-testid="money-letter">
      <div><Button asChild variant="ghost" className="h-11 !rounded-xl px-2 text-[15px]"><Link href="/finance/forecast"><ArrowLeft aria-hidden />{t("title")}</Link></Button></div>
      {failed && <p role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">{t("failed")}<Button variant="outline" size="sm" onClick={() => void read()}>{t("again")}</Button></p>}
      {!page && !failed && <div role="status" aria-label={t("loading")} className="h-96 animate-pulse rounded-[22px] bg-muted" />}
      {page && (
        <div className="grid items-start gap-4 @[900px]:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
          <section className={cn(PANEL, "grid gap-4 p-4 @[760px]:p-5")}>
            <h1 className="text-xl font-bold tracking-tight">{t("letter.when")}</h1>
            <div className="flex items-center gap-3">
              <p className="flex-1"><b className="block font-semibold">{t("letter.switch")}</b><span className="text-[14px] text-muted-foreground" data-testid="letter-state">{page.settings.enabled ? t("letter.on", { day: day(page.nextDay) }) : t("letter.off")}</span></p>
              {canWrite && <Switch checked={page.settings.enabled} label={t("letter.switch")} testId="letter-switch" onChange={() => { if (!busy) void save({ enabled: !page.settings.enabled }) }} />}
            </div>
            <fieldset className="grid gap-1" disabled={!canWrite || busy === "save"}>
              <legend className="mb-1 text-sm font-medium text-muted-foreground">{t("letter.to")}</legend>
              {page.people.map((person) => (
                <label key={person.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl py-1.5">
                  <input type="checkbox" className="h-5 w-5 shrink-0 accent-[#c8450c]" data-testid="letter-person" checked={page.recipients.includes(person.id)} onChange={() => toggle(person.id)} />
                  <span className="min-w-0"><b className="block truncate font-semibold">{person.name}</b><span className="block truncate text-[13.5px] text-muted-foreground">{person.email}</span></span>
                </label>
              ))}
            </fieldset>
            {canWrite && page.preview && <Button variant="outline" className="h-11 !rounded-xl" data-testid="letter-send" disabled={busy !== null} onClick={() => void send()}>{busy === "send" ? <Loader2 className="animate-spin" aria-hidden /> : sentTo ? <Check aria-hidden /> : <Send aria-hidden />}{sentTo ? t("letter.sentShort") : t("letter.sendMe")}</Button>}
            <p className="text-sm text-muted-foreground">{t("letter.same")}</p>
          </section>
          {page.preview
            ? <iframe title={t("letter.title")} srcDoc={page.preview} sandbox="" className="h-[760px] w-full rounded-[22px] border-0 bg-[#f1f0ee]" data-testid="letter-preview" />
            : <section className={cn(PANEL, "grid justify-items-start gap-3 p-6")} data-testid="letter-no-bank"><h2 className="text-xl font-bold tracking-tight">{t("noBank.title")}</h2><p className="text-muted-foreground">{t("noBank.why")}</p><Button asChild variant="outline" className="h-11 !rounded-xl"><Link href="/finance?tab=bank"><Landmark aria-hidden />{t("noBank.go")}</Link></Button></section>}
        </div>
      )}
    </div>
  )
}
