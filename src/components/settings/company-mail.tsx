"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Check, Copy, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { addressProblem, recordShortHost, recordsAsText, type CompanyMailView, type StoredRecord } from "@/lib/company-mail/model"

/**
 * «Почта компании» (owner 2026-12-05: «Только своя почта» → «Да, через домен»; mockup «Почта компании» —
 * «Давай»). Three steps: the address → the domain's DNS records → connected. Every state says what it is
 * and what to press; every refusal of the server is said in words. What the server does — src/lib/company-mail.
 */

type Refusal = { code: string; domain?: string; message?: string }
type Busy = null | "connect" | "check" | "reply" | "test" | "off"
type Live = Extract<CompanyMailView, { state: "records" | "live" }>

async function call(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<{ ok: boolean; json: any }> {
  try {
    const res = await fetch(path, {
      method,
      ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    })
    return { ok: res.ok, json: await res.json().catch(() => null) }
  } catch {
    return { ok: false, json: { code: "NETWORK" } }
  }
}

const API = "/api/v1/settings/company-mail"

function StepChips({ stage }: { stage: 0 | 1 | 2 }) {
  const t = useTranslations("companyMail")
  const labels = [t("stepAddress"), t("stepRecords"), t("stepDone")]
  return (
    <ol aria-label={t("stepsLabel")} className="flex flex-wrap gap-2">
      {labels.map((label, index) => {
        const done = index < stage || stage === 2
        const current = index === stage && stage !== 2
        return (
          <li
            key={label}
            aria-current={current ? "step" : undefined}
            className={cn(
              "flex h-9 items-center gap-2 rounded-full border bg-card pl-1.5 pr-3.5 text-sm font-semibold",
              current && "border-2 border-orange-600",
              done && "border-green-200 bg-green-50 dark:border-green-900 dark:bg-green-950/30",
            )}
          >
            <span
              className={cn(
                "flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold",
                done ? "bg-green-700 text-white" : current ? "bg-orange-700 text-white" : "bg-muted text-muted-foreground",
              )}
            >
              {done ? <Check className="h-3.5 w-3.5" aria-hidden /> : index + 1}
            </span>
            {label}
          </li>
        )
      })}
    </ol>
  )
}

function RecordPill({ seen }: { seen: StoredRecord["seen"] }) {
  const t = useTranslations("companyMail")
  return (
    <span
      className={cn(
        "inline-flex h-7 items-center whitespace-nowrap rounded-full px-2.5 text-xs font-semibold",
        seen === "found" && "bg-green-100 text-green-800 dark:bg-green-950/40 dark:text-green-300",
        seen === "missing" && "bg-amber-100 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200",
        seen === "unchecked" && "bg-muted text-muted-foreground",
      )}
    >
      {seen === "found" ? t("recordFound") : seen === "missing" ? t("recordMissing") : t("recordUnchecked")}
    </span>
  )
}

export function CompanyMailPanel({ organizationName }: { organizationName: string }) {
  const t = useTranslations("companyMail")
  const locale = useLocale()
  const modules = useOrgModules()
  const [view, setView] = useState<CompanyMailView | null>(null)
  const [available, setAvailable] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [editing, setEditing] = useState(false)
  const [email, setEmail] = useState("")
  const [name, setName] = useState(organizationName)
  const [busy, setBusy] = useState<Busy>(null)
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const [checkedNow, setCheckedNow] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  const [replyTo, setReplyTo] = useState("")
  const [replyNote, setReplyNote] = useState<null | "saved" | "invalid" | "failed">(null)
  const [testNote, setTestNote] = useState<null | { ok: true; to: string } | { ok: false; code: string }>(null)
  const [askOff, setAskOff] = useState(false)

  const take = useCallback((json: any) => {
    const mail: CompanyMailView | undefined = json?.data?.mail
    if (!mail) return
    setView(mail)
    setAvailable(json.data.available !== false)
    if (mail.state !== "none") setReplyTo(mail.replyTo)
  }, [])

  useEffect(() => {
    let alive = true
    call("GET", API).then(({ ok, json }) => {
      if (!alive) return
      if (ok) take(json)
      else setLoadFailed(true)
    })
    return () => { alive = false }
  }, [take])

  useEffect(() => {
    if (!name && organizationName) setName(organizationName)
  }, [organizationName, name])

  async function connect() {
    setRefusal(null)
    const problem = addressProblem(email, [])
    if (problem) { setRefusal(problem); return }
    setBusy("connect")
    const { ok, json } = await call("POST", API, { fromEmail: email.trim(), fromName: name.trim() })
    setBusy(null)
    if (!ok) { setRefusal({ code: json?.code ?? "UNKNOWN", domain: json?.domain, message: json?.message }); return }
    take(json)
    setEditing(false)
    setCheckedNow(false)
  }

  async function check() {
    setRefusal(null)
    setBusy("check")
    const { ok, json } = await call("POST", `${API}/check`)
    setBusy(null)
    setCheckedNow(true)
    if (!ok) { setRefusal({ code: json?.code ?? "UNKNOWN", message: json?.message }); return }
    take(json)
  }

  async function saveReply() {
    setReplyNote(null)
    setBusy("reply")
    const { ok, json } = await call("PATCH", API, { replyTo: replyTo.trim() })
    setBusy(null)
    if (!ok) { setReplyNote(json?.code === "REPLY_TO_INVALID" || json?.code === "INVALID_BODY" ? "invalid" : "failed"); return }
    take(json)
    setReplyNote("saved")
  }

  async function sendTest() {
    setTestNote(null)
    setBusy("test")
    const { ok, json } = await call("POST", `${API}/test`)
    setBusy(null)
    setTestNote(ok ? { ok: true, to: json?.data?.to ?? "" } : { ok: false, code: json?.code ?? "UNKNOWN" })
  }

  async function turnOff() {
    setRefusal(null)
    setBusy("off")
    const { ok, json } = await call("DELETE", API)
    setBusy(null)
    setAskOff(false)
    if (!ok) { setRefusal({ code: json?.code ?? "UNKNOWN", message: json?.message }); return }
    take(json)
    setEditing(false)
    setTestNote(null)
  }

  function startEditing(mail: Live) {
    setEmail(mail.fromEmail)
    setName(mail.fromName)
    setRefusal(null)
    setEditing(true)
  }

  async function copy(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(key)
    } catch {
      setCopied(null)
    }
  }

  const refusalBlock = refusal ? (
    <div role="alert" className="space-y-1 rounded-xl border border-red-200 bg-red-50 p-4 text-red-900 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200" data-testid="company-mail-refusal">
      <p className="text-sm font-bold">{refusalTitle(t, refusal)}</p>
      <p className="text-sm">{refusalText(t, refusal)}</p>
    </div>
  ) : null

  if (loadFailed) {
    return <div role="alert" className="rounded-xl border bg-card p-6 text-sm">{t("loadFailed")}</div>
  }
  if (!view) {
    return <div className="h-72 animate-pulse rounded-xl bg-muted" aria-busy="true" />
  }

  const stage: 0 | 1 | 2 = view.state === "none" || editing ? 0 : view.state === "records" ? 1 : 2

  return (
    <div className="space-y-5" data-testid="company-mail">
      <StepChips stage={stage} />

      {stage === 0 && (
        <section className="space-y-5 rounded-xl border bg-card p-6" data-testid="company-mail-address">
          <div>
            <h2 className="text-lg font-bold">{t("addressTitle")}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{t("addressHint")}</p>
          </div>
          {!available && (
            <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">{t("notAvailable")}</div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="company-mail-address" className="text-sm font-semibold">{t("addressLabel")}</label>
              <Input
                id="company-mail-address"
                type="email"
                autoComplete="email"
                placeholder={t("addressPlaceholder")}
                value={email}
                aria-invalid={refusal ? true : undefined}
                onChange={(e) => { setEmail(e.target.value); setRefusal(null) }}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="company-mail-name" className="text-sm font-semibold">{t("nameLabel")}</label>
              <Input id="company-mail-name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
              <p className="text-xs text-muted-foreground">{t("nameHint")}</p>
            </div>
          </div>
          {refusalBlock}
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={connect} disabled={busy !== null || !available || !email.trim()}>
              {busy === "connect" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              {t("next")}
            </Button>
            {editing && (
              <Button variant="ghost" onClick={() => { setEditing(false); setRefusal(null) }} disabled={busy !== null}>{t("cancel")}</Button>
            )}
          </div>
        </section>
      )}

      {stage === 1 && view.state === "records" && (
        <section className="space-y-5 rounded-xl border bg-card p-6" data-testid="company-mail-records">
          <div className="flex flex-wrap items-start gap-3">
            <div className="min-w-0 flex-1 basis-80">
              <h2 className="text-lg font-bold">{t("recordsTitle", { domain: view.domain })}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{t("recordsHint")}</p>
            </div>
            <Button variant="outline" onClick={() => copy("all", recordsAsText(view.records, view.domain))}>
              <Copy className="h-4 w-4" aria-hidden />
              {copied === "all" ? t("copiedAll") : t("copyAll")}
            </Button>
          </div>

          <ul className="space-y-2.5">
            {view.records.map((record) => {
              const key = `${record.type} ${record.name}`
              return (
                <li key={key} className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-xl border p-4" data-testid="company-mail-record">
                  <div className="w-16 shrink-0">
                    <p className="text-xs text-muted-foreground">{t("colType")}</p>
                    <p className="font-bold">{record.type}</p>
                  </div>
                  <div className="min-w-0 basis-40">
                    <p className="text-xs text-muted-foreground">{t("colName")}</p>
                    <p className="break-all font-mono text-sm font-semibold">{recordShortHost(record, view.domain)}</p>
                  </div>
                  <div className="min-w-0 flex-1 basis-72">
                    <p className="text-xs text-muted-foreground">{record.type === "MX" && record.priority != null ? t("colValuePriority", { priority: record.priority }) : t("colValue")}</p>
                    <p className="break-all font-mono text-[13px]">{record.value}</p>
                  </div>
                  <div className="ml-auto flex items-center gap-2.5">
                    <RecordPill seen={record.seen} />
                    <Button variant="outline" size="sm" aria-label={t("copyAria", { type: record.type, name: recordShortHost(record, view.domain) })} onClick={() => copy(key, record.value)}>
                      {copied === key ? t("copied") : t("copy")}
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>

          <RecordsStatus view={view} checkedNow={checkedNow} locale={locale} />
          {refusalBlock}

          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={check} disabled={busy !== null}>
              {busy === "check" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              {checkedNow || view.checkedAt ? t("checkAgain") : t("check")}
            </Button>
            <Button variant="ghost" onClick={() => startEditing(view)} disabled={busy !== null}>{t("changeAddress")}</Button>
            <div className="flex-1" />
            <OffControl ask={askOff} busy={busy} onAsk={() => setAskOff(true)} onCancel={() => setAskOff(false)} onConfirm={turnOff} label={t("cancelConnection")} question={t("cancelConnectionAsk")} />
          </div>
        </section>
      )}

      {stage === 2 && view.state === "live" && (
        <section className="space-y-5 rounded-xl border border-green-300 bg-card p-6 dark:border-green-900" data-testid="company-mail-live">
          <div className="flex items-start gap-3.5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-green-700 text-white"><Check className="h-5 w-5" aria-hidden /></span>
            <div className="min-w-0">
              <h2 className="text-lg font-bold">{t("liveTitle")}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{t("liveText", { email: view.fromEmail, name: view.fromName })}</p>
            </div>
          </div>

          <div className="grid gap-3.5 md:grid-cols-2">
            <div className="flex flex-col gap-1.5 rounded-xl border p-4">
              <p className="text-xs text-muted-foreground">{t("fromLabel")}</p>
              <p className="break-all font-bold">{view.fromEmail}</p>
              <p className="text-sm text-muted-foreground">{t("fromNameLine", { name: view.fromName })}</p>
              <p className="mt-auto pt-1.5 text-sm font-semibold text-green-800 dark:text-green-300">{t("domainProven", { domain: view.domain })}</p>
            </div>
            <div className="flex flex-col gap-1.5 rounded-xl border p-4">
              <label htmlFor="company-mail-reply" className="text-xs text-muted-foreground">{t("replyLabel")}</label>
              <div className="flex gap-2">
                <Input id="company-mail-reply" type="email" value={replyTo} onChange={(e) => { setReplyTo(e.target.value); setReplyNote(null) }} className="min-w-0 flex-1 font-semibold" />
                <Button variant="outline" onClick={saveReply} disabled={busy !== null || !replyTo.trim() || replyTo.trim() === view.replyTo}>
                  {busy === "reply" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                  {t("save")}
                </Button>
              </div>
              <p role="status" className={cn("text-sm", replyNote === "saved" ? "text-green-800 dark:text-green-300" : replyNote ? "text-red-700" : "text-muted-foreground")}>
                {replyNote === "saved" ? t("replySaved", { email: view.replyTo }) : replyNote === "invalid" ? t("replyInvalid") : replyNote === "failed" ? t("replyFailed") : t("replyHint")}
              </p>
            </div>
          </div>

          {testNote && (
            <p role="status" className={cn("rounded-xl border p-3 text-sm", testNote.ok ? "border-green-200 bg-green-50 text-green-900 dark:border-green-900 dark:bg-green-950/30 dark:text-green-200" : "border-red-200 bg-red-50 text-red-900")}>
              {testNote.ok ? t("testSent", { email: testNote.to }) : t("testFailed")}
            </p>
          )}
          {refusalBlock}

          <div className="flex flex-wrap items-center gap-3">
            {modules.has("marketing") ? (
              <Button asChild><Link href="/campaigns/new">{t("createCampaign")}</Link></Button>
            ) : null}
            <Button variant="outline" onClick={sendTest} disabled={busy !== null}>
              {busy === "test" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              {t("sendTest")}
            </Button>
            <div className="flex-1" />
            <OffControl ask={askOff} busy={busy} onAsk={() => setAskOff(true)} onCancel={() => setAskOff(false)} onConfirm={turnOff} label={t("turnOff")} question={t("turnOffAsk")} />
          </div>
        </section>
      )}

      <section aria-label={t("faqLabel")} className="grid gap-3.5 md:grid-cols-3" data-tour-id="company-mail-faq">
        {(["safe", "wait", "why"] as const).map((key) => (
          <div key={key} className="space-y-1.5 rounded-xl border bg-card p-4">
            <h3 className="text-[15px] font-bold">{t(`faq.${key}.q`)}</h3>
            <p className="text-sm text-muted-foreground">{t(`faq.${key}.a`)}</p>
          </div>
        ))}
      </section>
    </div>
  )
}

function OffControl({ ask, busy, onAsk, onCancel, onConfirm, label, question }: {
  ask: boolean; busy: Busy; onAsk: () => void; onCancel: () => void; onConfirm: () => void; label: string; question: string
}) {
  const t = useTranslations("companyMail")
  if (!ask) {
    return <Button variant="ghost" className="text-muted-foreground" onClick={onAsk} disabled={busy !== null}>{label}</Button>
  }
  return (
    <div className="flex flex-wrap items-center gap-2.5" role="group" aria-label={label}>
      <span className="text-sm text-red-800 dark:text-red-300">{question}</span>
      <Button variant="destructive" onClick={onConfirm} disabled={busy !== null}>
        {busy === "off" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
        {t("confirmOff")}
      </Button>
      <Button variant="ghost" onClick={onCancel} disabled={busy !== null}>{t("cancel")}</Button>
    </div>
  )
}

function RecordsStatus({ view, checkedNow, locale }: { view: Live; checkedNow: boolean; locale: string }) {
  const t = useTranslations("companyMail")
  const total = view.records.length
  const found = view.records.filter((r) => r.seen === "found").length
  const looked = view.records.some((r) => r.seen !== "unchecked")
  const when = view.checkedAt
    ? new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", day: "numeric", month: "long" }).format(new Date(view.checkedAt))
    : null
  if (view.status === "failed") {
    return (
      <div role="status" className="space-y-1 rounded-xl border border-red-200 bg-red-50 p-4 text-red-900 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">
        <p className="text-sm font-bold">{t("failedTitle")}</p>
        <p className="text-sm">{t("failedText")}</p>
      </div>
    )
  }
  if (!looked) {
    return checkedNow ? <p role="status" className="text-sm text-muted-foreground">{t("notLookedYet")}</p> : null
  }
  const missing = view.records.filter((r) => r.seen === "missing").map((r) => `${r.type} ${recordShortHost(r, view.domain)}`)
  return (
    <div role="status" className={cn("space-y-1 rounded-xl border p-4", found === total ? "border-green-200 bg-green-50 text-green-900 dark:border-green-900 dark:bg-green-950/30 dark:text-green-200" : "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200")}>
      <p className="text-sm font-bold">{found === total ? t("allFoundTitle") : t("someFoundTitle", { found, total })}</p>
      <p className="text-sm">{found === total ? t("allFoundText") : t("someFoundText", { missing: missing.join(", "), count: missing.length })}</p>
      {when && <p className="text-xs opacity-80">{t("checkedAt", { when })}</p>}
    </div>
  )
}

type T = ReturnType<typeof useTranslations>

function refusalTitle(t: T, refusal: Refusal): string {
  switch (refusal.code) {
    case "ADDRESS_INVALID": return t("refused.invalidTitle")
    case "FREE_MAIL_DOMAIN": return t("refused.freeTitle", { domain: refusal.domain ?? "" })
    case "RESERVED_DOMAIN": return t("refused.reservedTitle")
    case "DOMAIN_TAKEN": return t("refused.takenTitle", { domain: refusal.domain ?? "" })
    case "KEY_NOT_ALLOWED":
    case "NOT_AVAILABLE": return t("refused.keyTitle")
    case "PROVIDER_UNAVAILABLE":
    case "NETWORK": return t("refused.unavailableTitle")
    case "PROVIDER_REFUSED": return t("refused.providerTitle")
    case "BUSY": return t("refused.busyTitle")
    default: return t("refused.otherTitle")
  }
}

function refusalText(t: T, refusal: Refusal): string {
  switch (refusal.code) {
    case "ADDRESS_INVALID": return t("refused.invalidText")
    case "FREE_MAIL_DOMAIN": return t("refused.freeText")
    case "RESERVED_DOMAIN": return t("refused.reservedText")
    case "DOMAIN_TAKEN": return t("refused.takenText")
    case "KEY_NOT_ALLOWED":
    case "NOT_AVAILABLE": return t("refused.keyText")
    case "PROVIDER_UNAVAILABLE":
    case "NETWORK": return t("refused.unavailableText")
    case "PROVIDER_REFUSED": return t("refused.providerText", { message: refusal.message ?? "" })
    case "BUSY": return t("refused.busyText")
    default: return t("refused.otherText", { code: refusal.code })
  }
}
