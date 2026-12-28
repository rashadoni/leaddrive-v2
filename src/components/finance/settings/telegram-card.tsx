"use client"

/**
 * The company's group in Telegram: the bot is added to it, the CRM finds the group by itself, the person presses its name.
 * While the bot is being added the card asks the server every few seconds, and only while it is looked at.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react"
import { Loader2, Send } from "lucide-react"
import { toast } from "sonner"
import { fieldClass, Labelled } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { startVisibleInterval } from "@/lib/client/visible-interval"
import type { FinanceTelegram } from "@/lib/finance/settings-screen"
import { cn } from "@/lib/utils"
import { askSettings, NOTICES_API, SETTINGS_API, TEXT_LINK, useSettingsWords, Widget } from "./kit"

const ASK_EVERY_MS = 4000
const BUTTON = "h-11 !rounded-xl px-4 text-[15px]"

export function TelegramCard({ telegram, may, mayBot, open, onOpen, onChanged }: { telegram: FinanceTelegram; may: boolean; /** The bot itself is connected by an administrator. */ mayBot: boolean; open: boolean; onOpen: (open: boolean) => void; onChanged: () => Promise<void> }) {
  const { t, refusal } = useSettingsWords()
  const [now, setNow] = useState(telegram)
  const [token, setToken] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(() => { setNow(telegram) }, [telegram])
  const adding = open && now.bot !== null
  useEffect(() => {
    if (!adding) return
    return startVisibleInterval(() => { askSettings<FinanceTelegram>(`${SETTINGS_API}/telegram`).then(setNow, () => {}) }, ASK_EVERY_MS)
  }, [adding])
  const run = useCallback(async (name: string, work: () => Promise<void>) => {
    setBusy(name); setProblem(null)
    try { await work() } catch (error) { setProblem(refusal(error)) } finally { setBusy(null) }
  }, [refusal])

  const connectBot = () => (!token.trim() ? (setProblem(t("telegram.tokenNeed")), document.getElementById("telegram-token")?.focus()) : void run("bot", async () => { await askSettings("/api/v1/settings/telegram-bot", "PUT", { token: token.trim() }); setToken(""); setNow(await askSettings<FinanceTelegram>(`${SETTINGS_API}/telegram`)) }))
  const take = (group: string) => run(group, async () => { await askSettings(`${SETTINGS_API}/telegram`, "POST", { group }); await onChanged(); onOpen(false); toast.success(t("telegram.taken")) })
  const test = () => run("test", async () => { await askSettings(`${NOTICES_API}/test`, "POST"); toast.success(t("telegram.tested")) })
  const disconnect = () => run("off", async () => { await askSettings(`${SETTINGS_API}/telegram`, "POST", { group: null }); await onChanged(); toast(t("telegram.disconnected")) })

  const spin = <Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" />
  const strong = (chunk: ReactNode) => <b className="font-semibold text-foreground">{chunk}</b>
  const alert = problem && <p role="alert" data-testid="telegram-problem" className="text-[14.5px] font-medium text-red-700 dark:text-red-400">{problem}</p>
  const title = t(now.state === "connected" ? "telegram.on" : now.state === "lost" ? "telegram.lost" : "telegram.off")
  const others = now.groups.filter((group) => group.title !== now.group || now.state !== "connected")

  let body: ReactNode
  if (open && may && now.bot === null) body = mayBot ? <>
    <Step number={1} title={t("telegram.tokenTitle")}>{t.rich("telegram.tokenText", { bot: (chunk) => <a href="https://t.me/BotFather" target="_blank" rel="noreferrer" className="font-semibold text-orange-800 underline underline-offset-4 dark:text-orange-300">{chunk}</a> })}</Step>
    <Labelled label={t("telegram.token")} htmlFor="telegram-token"><input id="telegram-token" data-testid="telegram-token" className={fieldClass(false, !!problem)} value={token} autoComplete="off" spellCheck={false} onChange={(event) => { setProblem(null); setToken(event.target.value) }} /></Labelled>
    {alert}
    <div className="flex flex-wrap gap-2"><Button data-crm-accent="" className={BUTTON} disabled={busy !== null} data-testid="telegram-bot-connect" onClick={connectBot}>{busy === "bot" && spin}{t("telegram.tokenSave")}</Button><Button variant="ghost" className={BUTTON} onClick={() => onOpen(false)}>{t("telegram.later")}</Button></div>
  </> : <><p>{t("telegram.tokenAdmin")}</p><Button variant="ghost" className={`${BUTTON} justify-self-start`} onClick={() => onOpen(false)}>{t("close")}</Button></>
  else if (open && may) body = <>
    <Step number={1} title={t("telegram.addTitle")}>{t.rich("telegram.addText", { bot: now.bot!, b: strong })}</Step>
    <Step number={2} title={t(others.length > 0 ? "telegram.which" : "telegram.findTitle")}>{others.length === 0 && <span className="inline-flex items-center gap-2" role="status" data-testid="telegram-waiting"><Loader2 aria-hidden className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none" />{t("telegram.waiting")}</span>}</Step>
    {others.map((group) => (
      <div key={group.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[14px] border px-3.5 py-2.5" data-testid="telegram-group">
        <span className="min-w-0 flex-[1_1_140px]"><b className="block font-semibold leading-snug [overflow-wrap:anywhere]">{group.title}</b>{group.addedBy && <span className="block text-[13.5px] text-muted-foreground [overflow-wrap:anywhere]">{t("telegram.addedBy", { name: group.addedBy })}</span>}</span>
        <Button data-crm-accent="" className={BUTTON} disabled={busy !== null} data-testid="telegram-take" onClick={() => void take(group.id)}>{busy === group.id && spin}{t("telegram.take")}</Button>
      </div>
    ))}
    {alert}
    <Button variant="ghost" className={`${BUTTON} justify-self-start`} onClick={() => onOpen(false)}>{t(others.length > 0 ? "close" : "telegram.later")}</Button>
  </>
  else body = <>
    <p className="text-[15px] leading-snug text-muted-foreground">{now.state === "connected" ? (now.group ? t("telegram.goes", { group: now.group }) : t("telegram.goesOld")) : t(now.state === "lost" ? "telegram.lostText" : "telegram.offText")}</p>
    {alert}
    {may && <div className="flex flex-wrap items-center gap-2">
      {now.state === "connected" ? <>
        <Button variant="outline" className={BUTTON} disabled={busy !== null} data-testid="telegram-test" onClick={() => void test()}>{busy === "test" ? spin : <Send aria-hidden />}{t("telegram.test")}</Button>
        <button type="button" className={TEXT_LINK} data-testid="telegram-other" onClick={() => onOpen(true)}>{t("telegram.other")}</button>
        <button type="button" className={cn(TEXT_LINK, "text-muted-foreground dark:text-muted-foreground")} disabled={busy !== null} data-testid="telegram-off" onClick={() => void disconnect()}>{t("telegram.disconnect")}</button>
      </> : <Button variant="outline" className={BUTTON} data-testid="telegram-connect" onClick={() => onOpen(true)}>{t("telegram.connect")}</Button>}
    </div>}
  </>
  return <Widget icon="/icons/documents/telegram.svg" title={title} testId="telegram-card">{body}</Widget>
}

function Step({ number, title, children }: { number: number; title: string; children?: ReactNode }) {
  return (
    <div className="grid grid-cols-[30px_minmax(0,1fr)] gap-3">
      <span aria-hidden className="grid h-[30px] w-[30px] place-items-center rounded-full bg-orange-100 text-[14.5px] font-bold text-orange-900 dark:bg-orange-500/20 dark:text-orange-200">{number}</span>
      <div className="min-w-0 self-center"><b className="block font-semibold leading-snug">{title}</b>{children && <div className="text-[14.5px] leading-snug text-muted-foreground">{children}</div>}</div>
    </div>
  )
}
