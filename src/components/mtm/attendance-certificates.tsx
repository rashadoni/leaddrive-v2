"use client"

/**
 * Personnel → «Arayışlar» (owner 2026-12-24, step 4 of docs/module-plans/hr-pay-and-orders.md — «Давай, шаг 4»): who asks
 * for a certificate and one press to make it. The certificate stands beside the questions as it will be read; everything it
 * says is taken from the card, so only two things are asked: where to, and whether it goes as a file or on paper.
 *
 * The documents page and the employee's card open the same maker.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { FileText } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { askJson } from "@/components/mtm/attendance-employee-pay"
import { DOCUMENTS_API as BASE, Face, Notice, Picture, firstName, useDay } from "@/components/mtm/attendance-document-parts"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { cn } from "@/lib/utils"
import { CERTIFICATE_ADDRESSEE_MAX, CERTIFICATE_NUMBER_MAX, CERTIFICATE_REASON_MAX, certificateText, type CertificateDelivery, type CertificateDetails, type CertificateKind, type CertificateText } from "@/lib/mtm/certificates"
import type { CertificateRow, CertificatesPage } from "@/lib/mtm/certificates-store"

const API = `${BASE}/certificates`
export type CertificatePerson = { id: string; name: string; position: string | null; own: boolean }
/** What is being made: for somebody who asked, or for a person HR name themselves. */
export type CertificateStart = { kind: CertificateKind; ask?: CertificateRow; person?: { id: string; name: string } }

export function useCertificates(agentId?: string) {
  const [page, setPage] = useState<CertificatesPage | null>(null), [failed, setFailed] = useState(false)
  const load = useCallback(async () => {
    const answer = await askJson(`${API}${agentId ? `?agentId=${encodeURIComponent(agentId)}` : ""}`)
    if (answer.ok) { setPage(answer.data as CertificatesPage); setFailed(false) } else setFailed(true)
  }, [agentId])
  useEffect(() => { void load() }, [load])
  return { page, failed, load }
}

/** What stands in the way, and where it is written. */
const FIXED_AT: Record<string, string> = { MTM_ATTENDANCE_EMPLOYEE_HIRE_REQUIRED: "main", MTM_ATTENDANCE_CERTIFICATE_NO_POSITION: "main", MTM_ATTENDANCE_CERTIFICATE_NO_PAY: "pay" }
function useRefusal() {
  const t = useTranslations("personnelCertificates")
  return useCallback((body: { code?: string; problem?: string } | null) => {
    const code = body?.code ?? "", [field, what] = (body?.problem ?? "").split(":")
    if (code === "MTM_ATTENDANCE_CERTIFICATE_INVALID" && field && what) return { field, code, lacks: [], text: t.has(`problems.${field}.${what}`) ? t(`problems.${field}.${what}`) : t.has(`problems.any.${what}`) ? t(`problems.any.${what}`) : t("errors.failed") }
    // Everything the card lacks comes at once, as codes one after another.
    const lacks = (body?.problem || code).split(",").filter((one) => t.has(`errors.${one}`))
    return { field: null, code, lacks, text: lacks.length ? lacks.map((one) => t(`errors.${one}`)).join(" ") : t("errors.failed") }
  }, [t])
}

function CertificateSheet({ text, marks, caption }: { text: CertificateText; marks: { signature: boolean; stamp: boolean }; caption: string }) {
  const t = useTranslations("personnelCertificates")
  return <figure className="m-0" data-testid="certificate-sheet">
    <div className="flex min-h-[22rem] flex-col rounded-md bg-white p-6 text-[13px] leading-relaxed text-zinc-800 shadow-md ring-1 ring-black/5 sm:p-7" lang="az">
      <p>{text.company}<br />{text.date}</p><p className="my-6 text-center text-[15px] font-bold">{text.title}</p>
      <div className="space-y-2.5">{text.paragraphs.map((line) => <p key={line}>{line}</p>)}</div>
      <div className="mt-auto flex items-end justify-between gap-6 pt-12 text-xs"><span className="min-w-0 flex-1 border-t border-zinc-700 pt-1.5">{text.signer}</span>
        <span className="text-right font-semibold text-orange-800">{marks.signature ? <>{t("sheetSignature")}{marks.stamp ? <><br />{t("sheetStamp")}</> : null}</> : t("sheetByHand")}</span></div>
    </div>
    <figcaption className="mt-3 text-center text-sm text-muted-foreground">{caption}</figcaption>
  </figure>
}

export function CertificateMaker({ start, people = [], page, onDone, onClose }: { start: CertificateStart; people?: CertificatePerson[]; page: CertificatesPage; onDone: (row: CertificateRow) => void; onClose: () => void }) {
  const t = useTranslations("personnelCertificates"), when = useDay(), refusal = useRefusal()
  const asked = start.ask ?? null, [person, setPerson] = useState<{ id: string; name: string } | null>(asked ? asked.employee : start.person ?? null)
  const [kind, setKind] = useState<CertificateKind>(start.kind), [details, setDetails] = useState<CertificateDetails | null>(null), [query, setQuery] = useState("")
  const [addressee, setAddressee] = useState(asked?.addressee ?? ""), [number, setNumber] = useState(page.nextNumber), [issuedOn, setIssuedOn] = useState(page.today)
  // A file needs the company's signature on it; without one the certificate is printed and signed by hand.
  const [delivery, setDelivery] = useState<CertificateDelivery>(page.marks.signature ? "file" : "paper"), [changing, setChanging] = useState(false)
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<{ field: string; text: string } | null>(null), [error, setError] = useState<{ code: string; lacks: string[]; text: string } | null>(null)

  useEffect(() => {
    if (!person) return
    let gone = false
    setDetails(null); setError(null)
    void askJson(`${API}?agentId=${encodeURIComponent(person.id)}&kind=${kind}`).then((answer) => {
      if (gone) return
      if (answer.ok) setDetails((answer.data as { details: CertificateDetails }).details); else setError(refusal(answer.body))
    })
    return () => { gone = true }
  }, [kind, person, refusal])

  const at = (field: string) => (problem?.field === field ? problem.text : null)
  const issue = async () => {
    if (busy || !person) return
    setBusy(true); setProblem(null); setError(null)
    const body = { addressee, number, issuedOn, delivery }
    const answer = await askJson(asked ? `${API}/${encodeURIComponent(asked.id)}` : API, "POST", asked ? { action: "issue", ...body } : { agentId: person.id, kind, ...body })
    setBusy(false)
    if (answer.ok) { onDone(answer.data as CertificateRow); return }
    const said = refusal(answer.body)
    if (said.field) { setProblem({ field: said.field, text: said.text }); if (said.field === "number" || said.field === "issuedOn") setChanging(true) } else setError(said)
  }
  const fold = (value: string) => value.toLocaleLowerCase("az").replaceAll("ı", "i").replaceAll("ə", "e").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  const found = people.filter((one) => !one.own && (!query.trim() || fold(one.name).includes(fold(query.trim())))).slice(0, 60)
  const close = <Button type="button" variant="ghost" className="min-h-12 rounded-full px-4" disabled={busy} data-testid="certificate-cancel" onClick={onClose}>{t("cancel")}</Button>
  const choice = (value: CertificateDelivery, title: string, sub: string, shut = false) => <button type="button" aria-pressed={delivery === value} disabled={busy || shut} data-testid={`certificate-delivery-${value}`} onClick={() => setDelivery(value)}
    className={cn("min-h-20 rounded-2xl border-2 p-3.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60", delivery === value ? "border-orange-600 bg-card" : "border-transparent bg-muted/60 hover:border-border")}><span className="block font-bold leading-snug">{title}</span><span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{sub}</span></button>
  const head = <div className="mb-5 flex flex-wrap items-center gap-3.5"><Picture name="certificate" /><div className="min-w-0 flex-1"><h2 className="break-words text-xl font-bold leading-snug">{t(`kinds.${kind}`)}</h2>{person ? <p className="text-sm text-muted-foreground">{person.name}</p> : null}</div></div>
  if (!person) return <section className="@container rounded-3xl border bg-card p-4 sm:p-6" data-testid="certificate-maker">{head}<h3 className="mb-4 text-xl font-bold">{t("forWhom")}</h3>
    <Input type="search" autoFocus className="mb-3 min-h-12 rounded-xl text-base" placeholder={t("search")} aria-label={t("search")} value={query} data-testid="certificate-search" onChange={(event) => setQuery(event.target.value)} />
    <div className="grid gap-2 @[36rem]:grid-cols-2">{found.map((one) => <button key={one.id} type="button" data-testid="certificate-person" onClick={() => setPerson({ id: one.id, name: one.name })} className="flex min-h-16 items-center gap-3 rounded-2xl border-2 border-transparent bg-muted/60 p-2.5 text-left hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Face name={one.name} /><span className="min-w-0"><span className="block break-words font-semibold leading-snug">{one.name}</span><span className="block break-words text-sm text-muted-foreground">{one.position}</span></span></button>)}</div>
    {found.length ? null : <p className="py-4 text-muted-foreground">{t("nobody")}</p>}<div className="mt-5">{close}</div></section>
  const text = details ? certificateText({ kind, number, issuedOn, addressee: addressee.trim(), details }) : null
  return <section className="@container rounded-3xl border bg-card p-4 sm:p-6" data-testid="certificate-maker">
    <div className="grid gap-7 @[52rem]:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]"><div className="@container min-w-0">{head}
      {asked?.note ? <p className="mb-5 rounded-2xl bg-muted/60 px-4 py-3" data-testid="certificate-note">«{asked.note}»</p> : null}
      {error ? <div className="space-y-4"><Notice tone="error" testId="certificate-error">{error.text}{FIXED_AT[error.code] ? <> <Link href={`/mtm/attendance/people/${encodeURIComponent(person.id)}?tab=${FIXED_AT[error.code]}`} prefetch={false} className="font-semibold underline">{t("openCard")}</Link></> : null}</Notice>
        {error.lacks.length === 1 && error.code === "MTM_ATTENDANCE_CERTIFICATE_NO_PAY" && !asked ? <Button type="button" variant="outline" className="min-h-11 rounded-full" onClick={() => setKind("work")}>{t("withoutPay")}</Button> : null}</div> : null}
      {!details && !error ? <p role="status" className="text-muted-foreground">{t("loading")}</p> : null}
      {details ? <div className="space-y-5">
        <div className="space-y-2"><label htmlFor="certificate-addressee" className="block text-sm font-semibold">{t("addressee")} <span className="font-normal text-muted-foreground">· {t("optional")}</span></label>
          <Input id="certificate-addressee" maxLength={CERTIFICATE_ADDRESSEE_MAX} className={cn("min-h-12 rounded-xl text-base", at("addressee") && PROBLEM_FIELD)} placeholder={t("addresseeExample")} value={addressee} disabled={busy} data-testid="certificate-addressee" onChange={(event) => { setAddressee(event.target.value); setProblem(null) }} />
          {at("addressee") ? <FieldProblem text={at("addressee")!} /> : null}</div>
        <fieldset className="space-y-2"><legend className="mb-2 text-sm font-semibold">{t("how")}</legend><div className="grid gap-2.5 @[32rem]:grid-cols-2">
          {choice("file", t("file"), page.marks.signature ? t("fileHint", { name: firstName(person.name) }) : t("fileShut"), !page.marks.signature)}{choice("paper", t("paper"), t("paperHint"))}</div>
          {!page.marks.signature ? <p className="text-sm text-muted-foreground">{t("marksWhere")}</p> : null}{at("delivery") ? <FieldProblem text={at("delivery")!} /> : null}</fieldset>
        {changing ? <div className="grid gap-4 @[30rem]:grid-cols-2"><div className="space-y-1.5"><label htmlFor="certificate-number" className="block text-sm font-semibold">{t("number")}</label><Input id="certificate-number" maxLength={CERTIFICATE_NUMBER_MAX} className={cn("min-h-12 rounded-xl text-base", at("number") && PROBLEM_FIELD)} value={number} disabled={busy} onChange={(event) => { setNumber(event.target.value); setProblem(null) }} />{at("number") ? <FieldProblem text={at("number")!} /> : null}</div>
            <div className="space-y-1.5"><label htmlFor="certificate-issuedOn" className="block text-sm font-semibold">{t("date")}</label><Input id="certificate-issuedOn" type="date" max={page.today} className={cn("min-h-12 rounded-xl text-base", at("issuedOn") && PROBLEM_FIELD)} value={issuedOn} disabled={busy} onChange={(event) => { setIssuedOn(event.target.value); setProblem(null) }} />{at("issuedOn") ? <FieldProblem text={at("issuedOn")!} /> : null}</div></div>
          : <p className="flex flex-wrap items-center gap-x-3 text-muted-foreground">{t("numberLine", { number, date: issuedOn ? when.full(issuedOn) : "" })}<Button type="button" variant="ghost" size="sm" className="min-h-10 rounded-full text-sm text-orange-700 dark:text-orange-300" data-testid="certificate-change" onClick={() => setChanging(true)}>{t("change")}</Button></p>}
        <div className="flex flex-wrap gap-2 pt-1"><Button type="button" className="min-h-12 rounded-full px-6" disabled={busy} data-testid="certificate-issue" onClick={() => void issue()}>{t(busy ? "making" : delivery === "file" ? (asked ? "issueFile" : "issue") : "issuePaper")}</Button>{close}</div>
      </div> : <div className="mt-5">{close}</div>}
    </div>
    {text ? <CertificateSheet text={text} marks={delivery === "file" ? page.marks : { signature: false, stamp: false }} caption={t("sheetCaption")} /> : null}</div>
  </section>
}

/** «Hazırdır: № 5-A» with the file itself beside it. */
export function CertificateDone({ row, onClose }: { row: CertificateRow; onClose?: ReactNode }) {
  const t = useTranslations("personnelCertificates")
  return <div role="status" className="flex flex-wrap items-center gap-4 rounded-3xl border bg-card p-4" data-testid="certificate-done"><Picture name="certificate" /><p className="min-w-0 flex-[1_1_14rem] font-semibold leading-snug">{t(row.delivery === "file" ? (row.asked ? "doneSent" : "done") : "donePaper", { number: row.number ?? "", name: row.employee.name })}</p>
    <Button asChild className="min-h-11 rounded-full px-5"><a href={`${API}/${encodeURIComponent(row.id)}/file`} target="_blank" rel="noreferrer" data-testid="certificate-open"><FileText className="mr-2 h-4 w-4" aria-hidden="true" />{t(row.delivery === "file" ? "open" : "print")}</a></Button>{onClose}</div>
}

/** Who asks, and what was given before: a list each, the asking one first. */
export function CertificateList({ page, onCard = false, onMake, onChanged }: { page: CertificatesPage; onCard?: boolean; onMake: (row: CertificateRow) => void; onChanged: () => void }) {
  const t = useTranslations("personnelCertificates"), when = useDay(), refusal = useRefusal()
  const [declining, setDeclining] = useState<string | null>(null), [reason, setReason] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState<{ id: string; text: string } | null>(null), [all, setAll] = useState(false)
  const decline = async (row: CertificateRow) => {
    if (busy) return
    setBusy(true); setError(null)
    const answer = await askJson(`${API}/${encodeURIComponent(row.id)}`, "POST", { action: "decline", reason })
    setBusy(false)
    if (!answer.ok) { setError({ id: row.id, text: refusal(answer.body).text }); return }
    setDeclining(null); setReason(""); onChanged()
  }
  const about = (row: CertificateRow) => [t(`kinds.${row.kind}`), row.addressee || null].filter(Boolean).join(" · ")
  const done = all ? page.done : page.done.slice(0, 5)
  return <div className="@container space-y-5" data-testid="certificate-list">
    {page.waiting.length ? <ul className="m-0 list-none divide-y p-0" data-testid="certificates-waiting">{page.waiting.map((row) => <li key={row.id} className="space-y-3 py-4" data-testid="certificate-ask">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">{onCard ? <Picture name="certificate" /> : <Face name={row.employee.name} />}
        <div className="min-w-0 flex-[1_1_16rem]"><p className="break-words font-semibold leading-snug">{onCard ? about(row) : row.employee.name}</p><p className="break-words text-sm text-muted-foreground">{[onCard ? null : about(row), when.day(row.askedAt)].filter(Boolean).join(" · ")}</p>{row.note ? <p className="mt-1 break-words text-sm">«{row.note}»</p> : null}</div>
        {row.own ? <span className="text-sm text-muted-foreground">{t("own")}</span> : row.kind === "pay" && !page.seesPay ? <span className="text-sm text-muted-foreground">{t("payHidden")}</span> : <div className="flex flex-wrap gap-2">
          <Button type="button" className="min-h-11 rounded-full px-5" disabled={busy} data-testid="certificate-make" onClick={() => onMake(row)}>{t("make")}</Button>
          <Button type="button" variant="ghost" className="min-h-11 rounded-full px-4" disabled={busy} aria-expanded={declining === row.id} data-testid="certificate-decline" onClick={() => { setDeclining(declining === row.id ? null : row.id); setReason(""); setError(null) }}>{t("decline")}</Button></div>}</div>
      {declining === row.id ? <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); void decline(row) }}><Input autoFocus aria-label={t("declineWhy")} placeholder={t("declineWhy")} maxLength={CERTIFICATE_REASON_MAX} className="min-h-11 flex-[1_1_16rem] rounded-xl text-base" value={reason} disabled={busy} data-testid="certificate-decline-reason" onChange={(event) => setReason(event.target.value)} />
        <Button type="submit" variant="outline" className="min-h-11 rounded-full" disabled={busy || !reason.trim()} data-testid="certificate-decline-yes">{t("declineSend")}</Button></form> : null}
      {error?.id === row.id ? <Notice tone="error">{error.text}</Notice> : null}</li>)}</ul> : null}
    {page.done.length ? <div data-testid="certificates-done">{onCard ? null : <h3 className="mb-1 text-[15px] font-bold text-muted-foreground">{t("before")}</h3>}
      <ul className="m-0 list-none divide-y p-0">{done.map((row) => <li key={row.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3" data-testid="certificate-row" data-state={row.state}><div className="min-w-0 flex-[1_1_16rem]"><p className="break-words font-semibold leading-snug">{onCard ? about(row) : `${row.employee.name} · ${t(`kinds.${row.kind}`)}`}</p>
        <p className="break-words text-sm text-muted-foreground">{row.state === "ready" ? [t("numbered", { number: row.number ?? "", date: row.issuedOn ? when.full(row.issuedOn) : "" }), onCard ? null : row.addressee || null].filter(Boolean).join(" · ") : row.state === "declined" ? t("declined", { reason: row.declineReason ?? "" }) : t("withdrawn")}</p></div>
        {row.state === "ready" && (row.kind === "work" || page.seesPay) ? <Button asChild variant="outline" className="min-h-11 rounded-full"><a href={`${API}/${encodeURIComponent(row.id)}/file`} target="_blank" rel="noreferrer">{t(row.delivery === "file" ? "open" : "print")}</a></Button> : null}</li>)}</ul>
      {!all && page.done.length > 5 ? <Button type="button" variant="ghost" className="mt-2 min-h-11 rounded-full" onClick={() => setAll(true)}>{t("showAll", { count: page.done.length })}</Button> : null}</div> : null}
  </div>
}
