"use client"

/** The papers of a supplier as tiles: ask for them with one press, look at what came, take it or send it back. */
import { useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Check, Copy, FileText, Loader2, MessageCircle, Plus, Send, Trash2, Upload, X } from "lucide-react"
import { toast } from "sonner"
import { Picture, Pill, Tag } from "@/components/erp/work-parts"
import { waDigits } from "@/components/procurement/request-card/invite-tile"
import { Block, useCardDays } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { FILE_MAX_BYTES } from "@/lib/procurement/inquiry/rules"
import { PAPER_KINDS, USUAL_PAPERS, type PaperKind, type PaperState } from "@/lib/procurement/supplier-card/rules"
import type { SupplierAct, SupplierCard, SupplierPaper } from "@/lib/procurement/supplier-card/store"
import { supplierRequest, useSupplierRefusal } from "./parts"
import { PAPER_PICTURE } from "./pictures"

const TONE: Record<PaperState, "plain" | "good" | "hot" | "bad"> = { wanted: "plain", fresh: "hot", refused: "bad", ok: "good", expiring: "hot", expired: "bad" }
const ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx"

export function SupplierPapers({ card, busy, run, reload }: { card: SupplierCard; busy: boolean; run: (act: SupplierAct, done?: string) => Promise<{ emailed?: boolean } | null>; reload: () => void }) {
  const t = useTranslations("procurement.supplierCard"), locale = useLocale(), { day, moment } = useCardDays(), refusal = useSupplierRefusal()
  const [mode, setMode] = useState<"ask" | "add" | null>(null), [kinds, setKinds] = useState<PaperKind[]>([]), [other, setOther] = useState(""), [email, setEmail] = useState(card.email ?? ""), [lang, setLang] = useState(["ru", "en"].includes(locale) ? locale : "az")
  const [until, setUntil] = useState(""), [endless, setEndless] = useState(true), [sending, setSending] = useState(false), [problem, setProblem] = useState(""), [back, setBack] = useState<{ id: string; why: string } | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const have = (kind: PaperKind) => card.papers.find((one) => one.kind === kind && kind !== "other")
  const nameOf = (paper: Pick<SupplierPaper, "kind" | "name">) => paper.name || t(`paper.${paper.kind}`)
  const start = (next: "ask" | "add") => {
    setMode(mode === next ? null : next); setProblem(""); setOther(""); setEndless(true); setUntil("")
    // What everybody is asked for and this supplier has not sent, and what has run out.
    setKinds(next === "ask" ? PAPER_KINDS.filter((kind) => { const own = have(kind); return own ? own.asked || own.state === "expiring" : USUAL_PAPERS.includes(kind) }) : [])
  }
  const toggle = (kind: PaperKind) => setKinds(mode === "add" ? [kind] : kinds.includes(kind) ? kinds.filter((one) => one !== kind) : [...kinds, kind])
  const ask = async () => {
    if (!kinds.length) { setProblem(t("pickPaper")); return }
    if (kinds.includes("other") && !other.trim()) { setProblem(t("refused.PAPER_NAME")); return }
    const out = await run({ act: "ask_papers", papers: kinds.map((kind) => (kind === "other" ? { kind, name: other.trim() } : { kind })), email: email.trim() || null, lang })
    if (out) { setMode(null); if (out.emailed) toast.success(t("done.asked")); else toast.message(t("done.askedByHand")) }
  }
  const put = async (file: File | undefined) => {
    if (!file || !kinds[0]) return
    if (file.size > FILE_MAX_BYTES) { setProblem(t("refused.FILE_SIZE")); return }
    const body = new FormData()
    body.append("file", file); body.append("kind", kinds[0]); body.append("name", other.trim()); body.append("validUntil", endless ? "" : until)
    setSending(true); setProblem("")
    try { await supplierRequest(`/${card.id}/papers`, "POST", body); toast.success(t("done.added")); setMode(null); reload() } catch (error) { setProblem(refusal(error)) } finally { setSending(false) }
  }
  const ready = kinds.length === 1 && (kinds[0] !== "other" || other.trim() !== "") && (endless || until !== "")
  const copy = async () => { try { await navigator.clipboard.writeText(card.papersLink!); toast.success(t("copied")) } catch { window.prompt(t("copyByHand"), card.papersLink!) } }
  const asked = card.papers.filter((one) => one.asked)
  return (
    <Block title={t("papers")} testId="supplier-papers" side={<span className="flex flex-wrap justify-end gap-2"><Button variant="outline" className="h-11 rounded-xl px-3" aria-expanded={mode === "add"} onClick={() => start("add")} data-testid="papers-add"><Plus className="mr-1.5 size-4" />{t("add")}</Button><Button className="h-11 rounded-xl px-4" aria-expanded={mode === "ask"} onClick={() => start("ask")} data-testid="papers-ask"><Send className="mr-2 size-4" />{t("ask")}</Button></span>}>
      {mode && (
        <div className="mb-4 grid grid-cols-[minmax(0,1fr)] gap-4 rounded-2xl bg-muted/50 p-4" data-testid={`papers-form-${mode}`}>
          <div><b className="text-lg">{t(mode === "ask" ? "askTitle" : "addTitle")}</b>{mode === "ask" && <p className="text-sm text-muted-foreground">{t("askText")}</p>}</div>
          <div className="grid gap-2.5 @[520px]:grid-cols-2 @[900px]:grid-cols-4">{PAPER_KINDS.map((kind) => { const on = kinds.includes(kind); return <button key={kind} type="button" aria-pressed={on} onClick={() => toggle(kind)} data-testid={`papers-kind-${kind}`} className={cn("flex min-h-16 items-center gap-3 rounded-2xl border-2 bg-card p-2.5 text-left text-sm font-semibold leading-snug transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", on ? "border-primary bg-primary/5" : "border-transparent hover:border-primary/40")}><Picture name={PAPER_PICTURE[kind]} size="sm" /><span className="min-w-0 flex-1">{t(`paper.${kind}`)}</span>{on && <Check className="size-4 shrink-0 text-primary" aria-hidden />}</button> })}</div>
          {kinds.includes("other") && <Input autoFocus className="h-12 rounded-xl text-base" maxLength={120} placeholder={t("otherName")} aria-label={t("otherName")} value={other} onChange={(event) => setOther(event.target.value)} data-testid="papers-other" />}
          {mode === "ask" ? <div className="grid gap-4 @[640px]:grid-cols-2"><label className="grid gap-1.5 text-sm font-semibold">{t("mailTo")}<Input inputMode="email" className="h-12 rounded-xl text-base" placeholder="info@…" value={email} onChange={(event) => setEmail(event.target.value)} data-testid="papers-email" /></label><div className="grid gap-1.5 text-sm font-semibold">{t("letterLang")}<span className="flex flex-wrap gap-2">{(["az", "ru", "en"] as const).map((one) => <Pill key={one} on={lang === one} onPress={() => setLang(one)}>{t(`lang.${one}`)}</Pill>)}</span></div></div>
            : <div className="grid gap-1.5 text-sm font-semibold">{t("untilWhen")}<span className="flex flex-wrap items-center gap-2"><Pill on={endless} onPress={() => setEndless(true)}>{t("endless")}</Pill><Pill on={!endless} onPress={() => setEndless(false)} testId="papers-until">{t("hasEnd")}</Pill>{!endless && <Input type="date" className="h-11 w-44 rounded-xl" aria-label={t("untilWhen")} value={until} onChange={(event) => setUntil(event.target.value)} data-testid="papers-until-day" />}</span></div>}
          {problem && <p role="alert" className="font-semibold text-red-700 dark:text-red-400" data-testid="papers-problem">{problem}</p>}
          <div className="flex flex-wrap gap-2">{mode === "ask" ? <Button className="h-12 rounded-xl px-5 text-base" disabled={busy} onClick={() => void ask()} data-testid="papers-send">{busy ? <Loader2 className="mr-2 size-5 animate-spin" /> : <Send className="mr-2 size-5" />}{t(email.trim() ? "sendLetter" : "makeLink")}</Button> : <><Button className="h-12 rounded-xl px-5 text-base" disabled={!ready || sending} onClick={() => picker.current?.click()} data-testid="papers-pick">{sending ? <Loader2 className="mr-2 size-5 animate-spin" /> : <Upload className="mr-2 size-5" />}{t("pickFile")}</Button><input ref={picker} type="file" hidden accept={ACCEPT} data-testid="papers-file" onChange={(event) => { void put(event.target.files?.[0]); event.target.value = "" }} /></>}<Button variant="ghost" className="h-12 rounded-xl" onClick={() => setMode(null)}>{t("no")}</Button></div>
        </div>
      )}
      {!card.papers.length ? !mode && <p className="text-muted-foreground" data-testid="papers-none">{t("noPapers")}</p> : (
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-3 @[620px]:grid-cols-2 @[980px]:grid-cols-3">{card.papers.map((paper) => { const refusing = back?.id === paper.id; return (
          <li key={paper.id} className={cn("grid content-start gap-2.5 rounded-2xl border p-3.5", paper.state === "fresh" && "border-2 border-primary/60")} data-testid={`paper-${paper.kind}`} data-state={paper.state}>
            <div className="flex items-start gap-3"><Picture name={PAPER_PICTURE[paper.kind]} /><div className="min-w-0 flex-1"><b className="block leading-snug [overflow-wrap:anywhere]">{nameOf(paper)}</b><span className="mt-1 inline-flex"><Tag tone={TONE[paper.state]}>{t(`state.${paper.state}`)}</Tag></span></div><Button variant="ghost" size="icon" className="size-10 shrink-0 rounded-xl text-muted-foreground" aria-label={t("dropPaper", { name: nameOf(paper) })} title={t("dropPaper", { name: nameOf(paper) })} disabled={busy} onClick={() => { if (!paper.sentAt || window.confirm(t("dropSure", { name: nameOf(paper) }))) void run({ act: "drop_paper", paperId: paper.id }) }} data-testid={`paper-drop-${paper.kind}`}><Trash2 className="size-4" /></Button></div>
            <p className="text-sm text-muted-foreground">{[paper.sentAt && t(paper.bySupplier ? "sentAt" : "addedAt", { when: moment(paper.sentAt) }), paper.validUntil && t(paper.state === "expired" ? "endedOn" : "validTo", { day: day(paper.validUntil) })].filter(Boolean).join(" · ")}</p>
            {paper.refusedReason && <p className="text-sm [overflow-wrap:anywhere]">«{paper.refusedReason}»</p>}
            {paper.files.slice(0, 1).map((file) => <a key={file.id} href={`/api/v1/procurement/files/${file.id}`} className="flex min-h-11 items-center gap-2 rounded-xl border px-3 text-sm font-semibold hover:bg-muted/60" data-testid={`paper-file-${paper.kind}`}><FileText className="size-4 shrink-0" aria-hidden /><span className="truncate">{file.name}</span></a>)}
            {paper.state === "fresh" && (refusing ? <form className="grid gap-2" onSubmit={(event) => { event.preventDefault(); if (back!.why.trim()) void run({ act: "refuse_paper", paperId: paper.id, reason: back!.why.trim() }, t("done.refused")).then((out) => { if (out) setBack(null) }) }}><Input autoFocus className="h-11 rounded-xl" maxLength={500} placeholder={t("whyBack")} aria-label={t("whyBack")} value={back!.why} onChange={(event) => setBack({ id: paper.id, why: event.target.value })} data-testid="paper-why" /><span className="flex gap-2"><Button type="submit" className="min-h-11 flex-1 rounded-xl" disabled={busy || !back!.why.trim()} data-testid="paper-refuse-yes">{t("sendBack")}</Button><Button type="button" variant="ghost" className="min-h-11 rounded-xl" onClick={() => setBack(null)}>{t("no")}</Button></span></form>
              : <span className="flex gap-2"><Button className="min-h-11 flex-1 rounded-xl" disabled={busy} onClick={() => void run({ act: "accept_paper", paperId: paper.id }, t("done.accepted"))} data-testid={`paper-accept-${paper.kind}`}><Check className="mr-1.5 size-4" />{t("accept")}</Button><Button variant="outline" className="min-h-11 rounded-xl" disabled={busy} onClick={() => setBack({ id: paper.id, why: "" })} data-testid={`paper-refuse-${paper.kind}`}><X className="mr-1.5 size-4" />{t("refuse")}</Button></span>)}
          </li>
        ) })}</ul>
      )}
      {asked.length > 0 && card.papersLink && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t pt-4" data-testid="papers-link"><span className="min-w-0 flex-1 basis-64 text-sm text-muted-foreground">{card.papersOpenedAt ? t("openedAt", { when: moment(card.papersOpenedAt) }) : card.papersEmailedAt ? t("mailedAt", { when: moment(card.papersEmailedAt) }) : t("linkText")}</span>
          <Button variant="outline" asChild className="h-11 rounded-xl"><a href={`https://wa.me/${waDigits(card.phone) ?? ""}?text=${encodeURIComponent(t("whatsapp", { link: card.papersLink }))}`} target="_blank" rel="noreferrer"><MessageCircle className="mr-2 size-4" />WhatsApp</a></Button><Button variant="outline" className="h-11 rounded-xl" onClick={() => void copy()}><Copy className="mr-2 size-4" />{t("copy")}</Button></div>
      )}
    </Block>
  )
}
