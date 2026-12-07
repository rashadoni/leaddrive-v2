"use client"

/**
 * «Письмо клиенту» (owner 2026-12-02, mock «Договор после подписи», screen «Письмо контрагенту», «Давай»):
 * the kind, the days the letter names worked out from the contract, the text as it will go, and how it goes —
 * an e-mail with the PDF attached, or a record that it went on paper. The words are src/lib/clm/contract-letters.ts,
 * the same the server freezes and prints (src/app/api/v1/contracts/[id]/letters).
 *
 * A letter by e-mail carries the signer's signature and the company stamp from «Настройки счетов»; the dialog
 * says which of them it will carry, and whom to ask when one is missing. One for paper carries neither.
 */
import { useEffect, useMemo, useState, type FormEvent } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Download, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import {
  DEFAULT_FIX_DAYS,
  DEFAULT_NOTICE_WORKING_DAYS,
  LETTER_KINDS,
  LETTER_LANGS,
  MAX_CLAIM_CHARS,
  claimFromDeadline,
  claimFromInvoice,
  letterDates,
  letterDay,
  letterProblem,
  letterText,
  type LetterContract,
  type LetterInput,
  type LetterKind,
  type LetterLang,
  type LetterParties,
} from "@/lib/clm/contract-letters"

type Translate = (key: string, values?: Record<string, string | number>) => string

interface Suggestion {
  inForce: boolean
  status: string
  contract: {
    contractNumber: string
    title: string
    contractDate: string
    endDate: string | null
    autoRenew: boolean
    autoRenewNoticeDays: number | null
    noticeDeadline: string | null
    /** A termination already on record (absent from a server before 2026-12-07). */
    terminationDate?: string | null
  }
  parties: LetterParties
  lang: LetterLang
  recipient: string | null
  nextNumber: number
  /** What a letter by e-mail carries; `canChange` — the person may upload them in the settings. */
  marks?: { signature: boolean; stamp: boolean; canChange: boolean }
}

/** What opens the dialog: a kind chosen already, or a claim about a deadline the other side missed. */
export interface LetterSeed {
  kind: LetterKind
  deadline?: { label: string; dueAt: string } | null
  /** An unpaid invoice of this contract, from a row «из договора» of the deadlines page. */
  invoice?: { number: string; dueAt: string } | null
}

const todayIso = () => new Date().toISOString().slice(0, 10)
const iso = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : "")
const asDay = (value: string) => new Date(`${value}T00:00:00.000Z`)

export function ContractLetterDialog({
  open,
  onOpenChange,
  contractId,
  seed,
  onSent,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  contractId: string
  seed?: LetterSeed | null
  onSent: () => void
}) {
  const t = useTranslations("contractLetters") as unknown as Translate
  const tc = useTranslations("common") as unknown as Translate
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [kind, setKind] = useState<LetterKind>("non_renewal")
  const [letterDate, setLetterDate] = useState(todayIso())
  const [effectiveDate, setEffectiveDate] = useState("")
  const [days, setDays] = useState<string>("")
  const [claimText, setClaimText] = useState("")
  const [lang, setLang] = useState<LetterLang>("az")
  const [via, setVia] = useState<"email" | "paper">("email")
  const [to, setTo] = useState("")
  const [busy, setBusy] = useState<"send" | "pdf" | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    let gone = false
    setSuggestion(null)
    setLoadFailed(false)
    setError(null)
    setLetterDate(todayIso())
    setEffectiveDate("")
    setDays("")
    setClaimText("")
    fetch(`/api/v1/contracts/${encodeURIComponent(contractId)}/letters`)
      .then((res) => res.json().then((json) => ({ ok: res.ok, json })))
      .then(({ ok, json }) => {
        if (gone) return
        if (!ok || !json?.success) return setLoadFailed(true)
        const next = json.data.suggestion as Suggestion
        setSuggestion(next)
        setLang(next.lang)
        setTo(next.recipient ?? "")
        setVia(next.recipient ? "email" : "paper")
        const first: LetterKind = seed?.kind ?? (next.contract.endDate ? "non_renewal" : "claim")
        setKind(first)
        if (seed?.deadline) setClaimText(claimFromDeadline(seed.deadline.label, new Date(seed.deadline.dueAt), next.lang))
        else if (seed?.invoice) setClaimText(claimFromInvoice(seed.invoice.number, new Date(seed.invoice.dueAt), next.lang))
      })
      .catch(() => { if (!gone) setLoadFailed(true) })
    return () => { gone = true }
  }, [open, contractId, seed])

  const contract: LetterContract | null = useMemo(() => suggestion && ({
    contractNumber: suggestion.contract.contractNumber,
    title: suggestion.contract.title,
    contractDate: new Date(suggestion.contract.contractDate),
    endDate: suggestion.contract.endDate ? new Date(suggestion.contract.endDate) : null,
    autoRenew: suggestion.contract.autoRenew,
    autoRenewNoticeDays: suggestion.contract.autoRenewNoticeDays,
  }), [suggestion])

  const daysNumber = days.trim() === "" ? null : Number(days)
  const input: LetterInput = {
    kind,
    letterDate: asDay(letterDate || todayIso()),
    days: kind === "termination_notice" || kind === "claim" ? daysNumber : null,
    effectiveDate: kind === "termination_agreement" && effectiveDate ? asDay(effectiveDate) : null,
    claimText: kind === "claim" ? claimText : null,
  }
  const dates = contract ? letterDates(contract, input) : null
  const problem = contract ? letterProblem(contract, input) : null
  const text = contract && suggestion ? letterText(contract, suggestion.parties, input, suggestion.nextNumber, lang) : null

  // The claim seeded from a deadline follows the letter's language until the person edits it.
  const changeLang = (next: LetterLang) => {
    if (seed?.deadline && suggestion && claimText === claimFromDeadline(seed.deadline.label, new Date(seed.deadline.dueAt), lang)) {
      setClaimText(claimFromDeadline(seed.deadline.label, new Date(seed.deadline.dueAt), next))
    } else if (seed?.invoice && suggestion && claimText === claimFromInvoice(seed.invoice.number, new Date(seed.invoice.dueAt), lang)) {
      setClaimText(claimFromInvoice(seed.invoice.number, new Date(seed.invoice.dueAt), next))
    }
    setLang(next)
  }

  const kindHint = (k: LetterKind): string => {
    if (!contract || !suggestion) return ""
    const d = letterDates(contract, { kind: k, letterDate: input.letterDate })
    switch (k) {
      case "non_renewal":
        if (!contract.endDate) return t("hintNoEnd")
        if (d.deadline) return d.late ? t("hintNonRenewalLate", { deadline: letterDay(d.deadline), end: letterDay(contract.endDate) }) : t("hintNonRenewalAuto", { deadline: letterDay(d.deadline), end: letterDay(contract.endDate) })
        return t("hintNonRenewal", { end: letterDay(contract.endDate) })
      case "termination_agreement":
        return t("hintAgreement")
      case "termination_notice":
        return t("hintNotice", { days: DEFAULT_NOTICE_WORKING_DAYS })
      case "claim":
        return t("hintClaim", { days: DEFAULT_FIX_DAYS })
    }
  }

  const body = () => ({
    kind,
    letterDate,
    days: input.days,
    effectiveDate: kind === "termination_agreement" && effectiveDate ? effectiveDate : null,
    claimText: kind === "claim" ? claimText : null,
    lang,
  })
  const refusal = (json: { code?: string } | null) => {
    const code = json?.code
    return code && ["CONTRACT_NOT_IN_FORCE", "NO_END_DATE", "DAYS_INVALID", "CLAIM_REQUIRED", "CLAIM_TOO_LONG", "EFFECTIVE_BEFORE_LETTER", "EFFECTIVE_AFTER_END", "LETTER_DATE_INVALID", "RECIPIENT_REQUIRED", "RECIPIENT_INVALID", "CONFLICT"].includes(code)
      ? t(`err_${code}`)
      : t("err_FAILED")
  }

  const downloadPdf = async () => {
    setBusy("pdf")
    setError(null)
    try {
      const res = await fetch(`/api/v1/contracts/${encodeURIComponent(contractId)}/letters/preview`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        // the PDF as the letter will go: by e-mail with the signature and the stamp, for paper with their place
        body: JSON.stringify({ ...body(), via }),
      })
      if (!res.ok) return setError(refusal(await res.json().catch(() => null)))
      const blob = await res.blob()
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "letter.pdf"
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch {
      setError(t("err_FAILED"))
    } finally {
      setBusy(null)
    }
  }

  const send = async (e: FormEvent) => {
    e.preventDefault()
    if (problem) return setError(t(`err_${problem}`))
    if (via === "email" && !to.trim()) return setError(t("err_RECIPIENT_REQUIRED"))
    setBusy("send")
    setError(null)
    try {
      const res = await fetch(`/api/v1/contracts/${encodeURIComponent(contractId)}/letters`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...body(), via, to: via === "email" ? to.trim() : null }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) return setError(refusal(json))
      const data = json.data as { email: "sent" | "failed" | null; autoRenewalStopped: boolean; termination?: { date: string; immediate: boolean } | null }
      if (data.email === "failed") toast.error(t("emailFailedToast"))
      else toast.success(data.email === "sent" ? t("sentToast", { to: to.trim() }) : t("paperToast"))
      // the notice ended the contract on its day: say so, with how to take it back
      if (data.termination) {
        toast.success(data.termination.immediate
          ? t("terminatedToast")
          : t("terminationScheduledToast", { date: letterDay(asDay(data.termination.date)) }))
      }
      onOpenChange(false)
      onSent()
    } catch {
      setError(t("err_FAILED"))
    } finally {
      setBusy(null)
    }
  }

  const close = (next: boolean) => { if (busy) return; onOpenChange(next) }
  const choice = (on: boolean) => (on ? "selected" : "outline") as "selected" | "outline"
  const stopsAutoRenewal = kind === "non_renewal" && Boolean(contract?.autoRenew)
  // A notice of termination schedules it on its day — unless one is on record, or the contract runs out first.
  const endsOn = kind === "termination_notice" && !suggestion?.contract.terminationDate && dates?.effectiveDate &&
    (!contract?.endDate || dates.effectiveDate.getTime() <= contract.endDate.getTime() + 86_400_000)
    ? dates.effectiveDate
    : null

  return (
    <Dialog open={open} onOpenChange={close} widthClassName="max-w-5xl" maxHeightClassName="max-h-[92vh]">
      <form onSubmit={send} data-testid="letter-form">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          {suggestion && <p className="text-sm text-muted-foreground">{t("subtitle", { number: suggestion.contract.contractNumber })}</p>}
        </DialogHeader>
        <DialogContent>
          {loadFailed && <p role="alert" className="text-sm text-destructive">{t("err_FAILED")}</p>}
          {!suggestion && !loadFailed && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label={tc("loading")} />}
          {suggestion && !suggestion.inForce && <p className="rounded-md bg-muted px-3 py-2.5 text-sm" data-testid="letter-not-in-force">{t("err_CONTRACT_NOT_IN_FORCE")}</p>}
          {suggestion && suggestion.inForce && contract && text && dates && (
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
              <div className="min-w-0 space-y-4">
                <fieldset className="space-y-1.5">
                  <legend className="mb-1.5 text-sm font-medium">{t("kindLabel")}</legend>
                  {LETTER_KINDS.map((k) => {
                    const disabled = k === "non_renewal" && !contract.endDate
                    return (
                      <button
                        key={k}
                        type="button"
                        disabled={disabled}
                        aria-pressed={kind === k}
                        onClick={() => { setKind(k); setError(null) }}
                        className={cn(
                          "block w-full rounded-lg border px-3 py-2 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                          kind === k ? "border-primary bg-primary/10" : "bg-card hover:bg-accent/40",
                        )}
                        data-testid={`letter-kind-${k}`}
                      >
                        <span className="block font-semibold">{t(`kind_${k}`)}</span>
                        <span className="block text-xs text-muted-foreground">{kindHint(k)}</span>
                      </button>
                    )
                  })}
                </fieldset>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="letter-date">{t("letterDate")}</Label>
                    <Input id="letter-date" type="date" value={letterDate} onChange={(e) => { setError(null); setLetterDate(e.target.value) }} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="letter-lang">{t("lang")}</Label>
                    <select id="letter-lang" value={lang} onChange={(e) => changeLang(e.target.value as LetterLang)} className="h-9 w-full rounded-md border bg-background px-3 text-sm">
                      {LETTER_LANGS.map((l) => <option key={l} value={l}>{t(`lang_${l}`)}</option>)}
                    </select>
                  </div>
                  {kind === "termination_agreement" && (
                    <div className="space-y-1.5">
                      <Label htmlFor="letter-effective">{t("effectiveDate")}</Label>
                      <Input id="letter-effective" type="date" value={effectiveDate || iso(dates.effectiveDate)} onChange={(e) => { setError(null); setEffectiveDate(e.target.value) }} />
                    </div>
                  )}
                  {(kind === "termination_notice" || kind === "claim") && (
                    <div className="space-y-1.5">
                      <Label htmlFor="letter-days">{t(kind === "claim" ? "fixDays" : "noticeDays")}</Label>
                      <Input id="letter-days" type="number" min={1} max={365} className="w-28" placeholder={String(kind === "claim" ? DEFAULT_FIX_DAYS : DEFAULT_NOTICE_WORKING_DAYS)} value={days} onChange={(e) => { setError(null); setDays(e.target.value) }} />
                    </div>
                  )}
                </div>
                {kind === "claim" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="letter-claim">{t("claimText")}</Label>
                    <Textarea id="letter-claim" rows={3} maxLength={MAX_CLAIM_CHARS} value={claimText} placeholder={t("claimPlaceholder")} onChange={(e) => { setError(null); setClaimText(e.target.value) }} />
                  </div>
                )}

                <div className="space-y-2 rounded-lg border p-3">
                  <div className="text-sm font-medium">{t("viaLabel")}</div>
                  <div className="flex flex-wrap gap-1.5">
                    <Button type="button" size="sm" variant={choice(via === "email")} onClick={() => setVia("email")} data-testid="letter-via-email">{t("viaEmail")}</Button>
                    <Button type="button" size="sm" variant={choice(via === "paper")} onClick={() => setVia("paper")} data-testid="letter-via-paper">{t("viaPaper")}</Button>
                  </div>
                  {via === "email" ? (
                    <>
                      <div className="space-y-1.5">
                        <Label htmlFor="letter-to">{t("to")}</Label>
                        <Input id="letter-to" type="email" value={to} placeholder={t("toPlaceholder")} onChange={(e) => { setError(null); setTo(e.target.value) }} />
                      </div>
                      <p className="text-xs text-muted-foreground">{t("emailNote")}</p>
                      {suggestion.marks && <MarksNote marks={suggestion.marks} t={t} />}
                    </>
                  ) : (
                    <p className="text-xs text-muted-foreground">{t("paperNote")}</p>
                  )}
                </div>
                <p className="rounded-md bg-muted px-3 py-2.5 text-sm leading-relaxed" data-testid="letter-after">
                  <span className="font-semibold">{t("afterTitle")}</span>{" "}
                  {stopsAutoRenewal ? t("afterStops") : ""}
                  {endsOn ? t("afterTerminates", { date: letterDay(endsOn) }) : ""}
                  {kind === "termination_agreement" ? t("afterAgreement") : ""}
                  {t("afterHistory")}
                </p>
                {kind === "non_renewal" && dates.late && <p className="text-sm text-amber-700 dark:text-amber-300" data-testid="letter-late">{t("lateWarning", { deadline: letterDay(dates.deadline!) })}</p>}
              </div>

              <div className="min-w-0">
                <div className="mb-1.5 flex items-baseline justify-between gap-2">
                  <span className="text-sm font-medium">{t("previewTitle")}</span>
                  <span className="text-xs text-muted-foreground">{t("previewNote")}</span>
                </div>
                <article className="space-y-3 rounded-lg border bg-card p-4 text-sm leading-relaxed shadow-sm" data-testid="letter-preview" lang={lang}>
                  <div className="font-bold">{suggestion.parties.our.name}</div>
                  <div className="text-right">{text.to.map((line) => <div key={line}>{line}</div>)}</div>
                  <div className="text-xs text-muted-foreground">{text.numberLine}</div>
                  <div className="text-center font-bold">{text.subject}</div>
                  {text.paragraphs.map((p, i) => <p key={i} className="whitespace-pre-wrap">{p}</p>)}
                  <div>{[text.regards, ...text.signer].map((line) => <div key={line}>{line}</div>)}</div>
                  {text.agreed && <div className="border-t pt-2">{text.agreed.map((line) => <div key={line}>{line}</div>)}</div>}
                </article>
              </div>
            </div>
          )}
          {error && <p role="alert" className="mt-3 text-sm text-destructive" data-testid="letter-error">{error}</p>}
        </DialogContent>
        <DialogFooter>
          {/* on a phone three buttons do not fit one row: the corner × closes there */}
          <Button type="button" variant="outline" className="max-sm:hidden" onClick={() => close(false)} disabled={busy !== null}>{tc("close")}</Button>
          {suggestion?.inForce && (
            <>
              <Button type="button" variant="outline" onClick={() => void downloadPdf()} disabled={busy !== null || problem !== null} data-testid="letter-pdf">
                {busy === "pdf" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Download className="mr-1.5 h-4 w-4" />}
                {t("downloadPdf")}
              </Button>
              <Button type="submit" disabled={busy !== null} data-testid="letter-send">
                {busy === "send" && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                {t(via === "email" ? "send" : "recordPaper")}
              </Button>
            </>
          )}
        </DialogFooter>
      </form>
    </Dialog>
  )
}

/** Which of the signature and the stamp the e-mailed PDF will carry — and, for a missing one, where it comes from. */
function MarksNote({ marks, t }: { marks: NonNullable<Suggestion["marks"]>; t: Translate }) {
  const both = marks.signature && marks.stamp
  const key = both ? "marksBoth" : marks.stamp ? "marksStampOnly" : marks.signature ? "marksSignatureOnly" : "marksNone"
  return (
    <p
      className={cn("rounded-md border-l-4 px-3 py-2 text-xs leading-relaxed", both ? "border-l-emerald-600 bg-emerald-50 dark:bg-emerald-950/30" : "border-l-amber-500 bg-amber-50 dark:bg-amber-950/30")}
      data-testid="letter-marks"
    >
      {t(key)}
      {!both && (
        <>
          {" "}
          {marks.canChange
            ? <Link href="/contracts/requisites" className="font-semibold text-primary underline-offset-2 hover:underline" data-testid="letter-marks-settings">{t("marksUpload")}</Link>
            : t("marksAskAdmin")}
        </>
      )}
    </p>
  )
}
