"use client"

/**
 * «Kimdən qiymət istəyək?» in the card of a purchase request: before anybody was asked — an invitation with the three steps of how
 * it goes; while an asking is open — a tile per supplier with what they did and the one thing to do about it; after it — a line.
 */
import { useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { CalendarClock, Check, ChevronDown, Copy, FileText, Loader2, Mail, MessageCircle, Paperclip, Send, Trash2, UserPlus, X } from "lucide-react"
import { toast } from "sonner"
import { Badge, Picture } from "@/components/erp/work-parts"
import { Block, localDay, useCardDays } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { formatDate } from "@/lib/format-date"
import type { InquiryCard, InviteState } from "@/lib/procurement/inquiry/rules"
import { cn } from "@/lib/utils"
import { daysTo } from "./model"

export interface InquiryData { inquiries: InquiryCard[]; files: { id: string; name: string; size: number }[] }
type Invite = InquiryCard["invites"][number]

const LOOK: Record<InviteState, string> = {
  answered: "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-300",
  declined: "bg-muted text-muted-foreground",
  opened: "bg-sky-100 text-sky-900 dark:bg-sky-500/20 dark:text-sky-200",
  sent: "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300",
  mail_failed: "bg-red-100 text-red-900 dark:bg-red-500/20 dark:text-red-300",
  by_hand: "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300",
}
const REFUSED = ["TOO_SOON", "EMAIL", "EMAIL_FAILED", "NO_EMAIL", "ANSWERED", "INQUIRY_ENDED", "DUE_PASSED", "DUE_FAR", "ANOTHER_OPEN", "FILE_SIZE", "FILE_TYPE", "TOO_MANY", "SLOW"]
const localDue = (moment: string) => new Date(moment).toLocaleDateString("en-CA")
/** What a phone number is to WhatsApp: digits with the code of the country; «050 …» is Azerbaijan's own. */
export const waDigits = (phone: string | null): string | null => {
  const digits = (phone ?? "").replace(/\D/g, "").replace(/^00/, "").replace(/^0(?=(10|50|51|55|60|70|77|99)\d{7}$)/, "994")
  return digits.length >= 8 && digits.length <= 15 && !digits.startsWith("0") ? digits : null
}

export function RequestInquiry({ data, requestId, canAsk, askHere, seesPrices, onAsk, onChanged }: {
  data: InquiryData; requestId: string; canAsk: boolean; /** The band does not offer it now. */ askHere: boolean; seesPrices: boolean; onAsk: () => void; onChanged: () => void
}) {
  const t = useTranslations("procurement.inquiry")
  const locale = useLocale()
  const { day, moment } = useCardDays()
  const [busy, setBusy] = useState<string | null>(null)
  const [mail, setMail] = useState<{ id: string; value: string } | null>(null)
  const [moving, setMoving] = useState<string | null>(null)
  const [past, setPast] = useState(false)
  const picker = useRef<HTMLInputElement>(null)

  const [last, ...older] = data.inquiries
  const open = last?.state === "open" ? last : null

  const change = async (key: string, url: string, init: RequestInit, done?: string) => {
    setBusy(key)
    try {
      const res = await fetch(url, init)
      const out = (await res.json().catch(() => ({}))) as { code?: string }
      if (!res.ok) { toast.error(t(`refused.${res.status === 403 ? "right" : out.code && REFUSED.includes(out.code) ? out.code : "other"}` as never)); return false }
      if (done) toast.success(done)
      return true
    } catch {
      toast.error(t("refused.other"))
      return false
    } finally {
      setBusy(null)
      onChanged()
    }
  }
  const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  const patch = (id: string, body: unknown, done: string) => change(`inquiry-${id}`, `/api/v1/procurement/inquiries/${id}`, json("PATCH", body), done)
  const remind = async (inquiry: InquiryCard, invite: Invite, email?: string) => {
    if (await change(invite.id, `/api/v1/procurement/inquiries/${inquiry.id}/invites/${invite.id}`, json("POST", email === undefined ? {} : { email }), t(email === undefined ? "reminded" : "mailed"))) setMail(null)
  }
  const copy = async (link: string) => {
    try { await navigator.clipboard.writeText(link); toast.success(t("copied")) } catch { window.prompt(t("copyByHand"), link) }
  }
  const attach = (file: File | undefined) => {
    if (!file) return
    const form = new FormData()
    form.append("file", file)
    void change("file", `/api/v1/procurement/requests/${requestId}/files`, { method: "POST", body: form })
  }
  const words = (inquiry: InquiryCard, link: string) => t.raw("whatsappText") && t("whatsappText", { day: formatDate(new Date(`${localDue(inquiry.dueAt)}T12:00:00`), locale, { day: "numeric", month: "long" }), link })

  if (!last && !canAsk) return null
  if (!last) {
    return (
      <Block title={t("title")} testId="request-inquiry-first">
        <p className="-mt-1 mb-4 max-w-[64ch] text-muted-foreground">{t("firstText")}</p>
        <ol className="grid gap-2.5 @[640px]:grid-cols-3">
          {(["choose", "mail", "compare"] as const).map((step, index) => (
            <li key={step} className="flex items-center gap-3.5 rounded-2xl bg-muted/60 p-3.5"><Picture name={index === 0 ? "warehouse/party" : index === 1 ? "documents/mail" : "warehouse/price"} /><span className="min-w-0"><b className="block leading-snug">{t(`first.${step}`)}</b><span className="text-sm text-muted-foreground">{t(`first.${step}Text`)}</span></span></li>
          ))}
        </ol>
        {askHere && <Button className="mt-4 min-h-12 rounded-xl px-5 text-base max-[480px]:w-full" data-testid="inquiry-ask" onClick={onAsk}><Send className="mr-2 h-5 w-5" />{t("ask")}</Button>}
      </Block>
    )
  }

  const tile = (inquiry: InquiryCard, invite: Invite) => {
    const live = inquiry.state === "open" && canAsk && !["answered", "declined"].includes(invite.state)
    const digits = waDigits(invite.phone)
    const note = invite.state === "answered" ? [invite.contactName, moment(invite.answeredAt!)].filter(Boolean).join(", ")
      : invite.state === "declined" ? invite.declineReason ?? moment(invite.declinedAt!)
      : invite.state === "opened" ? t("openedAt", { when: moment(invite.openedAt!) })
      : invite.state === "sent" ? invite.email : invite.state === "mail_failed" ? t("mailFailedText", { email: invite.email ?? "" }) : t("byHandText")
    return (
      <li key={invite.id} data-testid={`invite-${invite.id}`} data-state={invite.state} className="grid content-start gap-3 rounded-2xl border p-3.5">
        <div className="flex items-start gap-3">
          <Badge name={invite.supplier.name} round />
          <div className="min-w-0 flex-1"><b className="block leading-snug [overflow-wrap:anywhere]">{invite.supplier.name}</b><span className={cn("mt-1 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold", LOOK[invite.state])}>{invite.state === "answered" && <Check className="h-3.5 w-3.5" aria-hidden />}{invite.state === "declined" && <X className="h-3.5 w-3.5" aria-hidden />}{t(`state.${invite.state}`)}</span></div>
        </div>
        {note && <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{note}</p>}
        {seesPrices && invite.files.map((file) => <a key={file.id} href={`/api/v1/procurement/files/${file.id}`} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold underline-offset-4 hover:underline"><Paperclip className="h-4 w-4 shrink-0" aria-hidden /><span className="truncate">{file.name}</span></a>)}
        {live && (mail?.id === invite.id ? (
          <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void remind(inquiry, invite, mail.value) }}>
            <Input type="email" autoFocus required className="h-11 min-w-0 flex-1 rounded-xl" aria-label={t("email")} placeholder="info@…" value={mail.value} onChange={(event) => setMail({ id: invite.id, value: event.target.value })} />
            <Button type="submit" className="h-11 rounded-xl" disabled={busy !== null} aria-label={t("sendMail")}><Send className="h-4 w-4" /></Button>
          </form>
        ) : (
          <div className="mt-auto grid grid-cols-2 gap-2 [&>*:last-child:nth-child(odd)]:col-span-2">
            {invite.state === "opened" || invite.state === "sent"
              ? <Button variant="outline" className="min-h-11 min-w-0 rounded-xl px-2" disabled={busy !== null} data-testid={`invite-remind-${invite.id}`} onClick={() => (invite.email ? void remind(inquiry, invite) : setMail({ id: invite.id, value: "" }))}>{busy === invite.id ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Mail className="mr-1.5 h-4 w-4" />}{t("remind")}</Button>
              : <Button variant="outline" className="min-h-11 min-w-0 rounded-xl px-2" disabled={busy !== null} data-testid={`invite-mail-${invite.id}`} onClick={() => setMail({ id: invite.id, value: invite.email ?? "" })}><Mail className="mr-1.5 h-4 w-4" />{t("mail")}</Button>}
            {invite.link && <Button variant="outline" asChild className="min-h-11 min-w-0 rounded-xl px-2"><a href={`https://wa.me/${digits ?? ""}?text=${encodeURIComponent(words(inquiry, invite.link))}`} target="_blank" rel="noreferrer" data-testid={`invite-whatsapp-${invite.id}`}><MessageCircle className="mr-1.5 h-4 w-4" />WhatsApp</a></Button>}
            {invite.link && <Button variant="ghost" className="min-h-11 min-w-0 rounded-xl px-2" onClick={() => void copy(invite.link!)}><Copy className="mr-1.5 h-4 w-4" />{t("copy")}</Button>}
          </div>
        ))}
      </li>
    )
  }

  const answered = last.invites.filter((invite) => invite.state === "answered").length, said = last.invites.filter((invite) => invite.state === "answered" || invite.state === "declined").length
  const due = localDue(last.dueAt), left = daysTo(due, localDay()) ?? 0
  return (
    <Block id="request-inquiry" className="scroll-mt-24" title={t("title")} testId="request-inquiry" side={<span className="text-sm font-semibold text-muted-foreground">{open ? t(left <= 0 ? "lastDay" : "until", { day: day(due), count: left }) : t(`over.${last.state === "cancelled" ? "cancelled" : "ended"}`)}</span>}>
      <div className="mb-4 grid gap-2" data-testid="inquiry-progress">
        <p className="text-lg font-bold">{t("answered", { count: answered, all: last.invites.length })}</p>
        <div className="flex h-2.5 gap-1" aria-hidden>{last.invites.map((_, index) => <span key={index} className={cn("flex-1 rounded-full", index < answered ? "bg-emerald-600" : index < said ? "bg-muted-foreground/40" : "bg-muted")} />)}</div>
      </div>
      <ul className="grid gap-3 @[620px]:grid-cols-2 @[980px]:grid-cols-3">{last.invites.map((invite) => tile(last, invite))}</ul>

      {(data.files.length > 0 || (open && canAsk)) && (
        <div className="mt-4 flex flex-wrap items-center gap-2" data-testid="inquiry-files">
          {data.files.map((file) => <span key={file.id} className="inline-flex min-h-11 max-w-full items-center rounded-xl border pl-3.5"><a href={`/api/v1/procurement/files/${file.id}`} className="inline-flex min-w-0 items-center gap-2 pr-3 text-sm font-semibold"><FileText className="h-4 w-4 shrink-0" aria-hidden /><span className="truncate">{file.name}</span></a>{canAsk && <button type="button" className="grid h-11 w-11 place-items-center rounded-r-xl hover:bg-muted" aria-label={t("removeFile", { name: file.name })} disabled={busy !== null} onClick={() => void change("file", `/api/v1/procurement/files/${file.id}`, { method: "DELETE" })}><Trash2 className="h-4 w-4" aria-hidden /></button>}</span>)}
          {open && canAsk && <><input ref={picker} type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx" data-testid="inquiry-file" onChange={(event) => { attach(event.target.files?.[0]); event.target.value = "" }} /><Button variant="ghost" className="min-h-11 rounded-xl" disabled={busy !== null} onClick={() => picker.current?.click()}><Paperclip className="mr-1.5 h-4 w-4" />{t("attach")}</Button></>}
        </div>
      )}

      {canAsk && (moving === last.id ? (
        <div className="mt-4 grid gap-2.5 rounded-2xl bg-muted/60 p-3.5" data-testid="inquiry-moving">
          <b>{t("moveTitle")}</b>
          <div className="flex flex-wrap items-center gap-2">
            {([1, 3, 7] as const).map((days) => <Button key={days} variant="outline" className="min-h-11 rounded-xl" disabled={busy !== null} onClick={async () => { if (await patch(last.id, { dueDay: localDay(days) }, t("moved"))) setMoving(null) }}>{t("inDays", { count: days })}</Button>)}
            <Input type="date" className="h-11 w-auto rounded-xl" min={localDay()} aria-label={t("otherDay")} onChange={async (event) => { if (event.target.value && await patch(last.id, { dueDay: event.target.value }, t("moved"))) setMoving(null) }} />
            <Button variant="ghost" className="min-h-11 rounded-xl" onClick={() => setMoving(null)}>{t("back")}</Button>
          </div>
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2">
          {open && <Button variant="outline" className="min-h-11 rounded-xl" data-testid="inquiry-more" onClick={onAsk}><UserPlus className="mr-1.5 h-4 w-4" />{t("more")}</Button>}
          {last.state !== "cancelled" && <Button variant="outline" className="min-h-11 rounded-xl" data-testid="inquiry-move" onClick={() => setMoving(last.id)}><CalendarClock className="mr-1.5 h-4 w-4" />{t(open ? "move" : "reopen")}</Button>}
          {open && answered > 0 && <Button variant="ghost" className="min-h-11 rounded-xl" disabled={busy !== null} data-testid="inquiry-enough" onClick={() => void patch(last.id, { status: "closed" }, t("closedDone"))}><Check className="mr-1.5 h-4 w-4" />{t("enough")}</Button>}
          {open && answered === 0 && <Button variant="ghost" className="min-h-11 rounded-xl text-muted-foreground" disabled={busy !== null} data-testid="inquiry-cancel" onClick={() => void patch(last.id, { status: "cancelled" }, t("cancelledDone"))}><X className="mr-1.5 h-4 w-4" />{t("cancel")}</Button>}
          {!open && <Button variant="outline" className="min-h-11 rounded-xl" data-testid="inquiry-again" onClick={onAsk}><Send className="mr-1.5 h-4 w-4" />{t("askAgain")}</Button>}
        </div>
      ))}
      {older.length > 0 && <>
        <Button variant="ghost" className="mt-2 min-h-11 rounded-xl text-muted-foreground" aria-expanded={past} onClick={() => setPast(!past)}><ChevronDown className={cn("mr-1.5 h-4 w-4 transition-transform motion-reduce:transition-none", past && "rotate-180")} />{t("older", { count: older.length })}</Button>
        {past && older.map((inquiry) => <div key={inquiry.id} className="mt-2"><p className="mb-2 text-sm font-semibold text-muted-foreground">{day(inquiry.createdAt)} · {t("answered", { count: inquiry.invites.filter((invite) => invite.state === "answered").length, all: inquiry.invites.length })}</p><ul className="grid gap-3 @[620px]:grid-cols-2 @[980px]:grid-cols-3">{inquiry.invites.map((invite) => tile(inquiry, invite))}</ul></div>)}
      </>}
    </Block>
  )
}
